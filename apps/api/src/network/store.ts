import type Database from 'better-sqlite3';
import type { CreateDeviceInput, Device, DeviceKind, EnergyMeter, MeterInput, MeterKind, MetricsSource, PingPoint, ScannedHost, SpeedResult, SpeedTest, TrafficDay, UpdateDeviceInput } from '@rawendos/shared';
import type { z } from 'zod';
import { conflict, notFound } from '../lib/http';

const DAY = 86_400_000;

interface DeviceRow {
  mac: string;
  ip: string | null;
  hostname: string | null;
  vendor: string | null;
  name: string | null;
  kind: DeviceKind;
  wol: number;
  is_new: number;
  first_seen: number;
  last_seen: number | null;
}

interface MeterRow {
  id: number;
  name: string;
  kind: MeterKind;
  host: string | null;
  watts: number | null;
  max_watts: number | null;
  hours_per_day: number | null;
  active: number;
}

/** Gsm's en laptops gebruiken vaak een zelfverzonnen MAC-adres: dan staat de tweede bit aan. */
export const isRandomMac = (mac: string) => (parseInt(mac.slice(0, 2), 16) & 2) !== 0;

/** Een gok naar het soort toestel; je kan het zelf aanpassen. */
export function guessKind(h: Pick<ScannedHost, 'ip' | 'hostname' | 'vendor'>, own: { gateway: string | null; localIp: string | null }): DeviceKind {
  if (h.ip === own.gateway) return 'router';
  if (h.ip === own.localIp) return 'server';
  const text = `${h.hostname ?? ''} ${h.vendor ?? ''}`.toLowerCase();
  const rules: [RegExp, DeviceKind][] = [
    [/ipad|tablet/, 'tablet'],
    [/iphone|android|galaxy|pixel|oneplus|xiaomi|huawei/, 'phone'],
    [/laptop|macbook|notebook|thinkpad/, 'laptop'],
    [/printer|brother|epson|canon|^brw|hp[0-9a-f]{6}/, 'printer'],
    [/\btv\b|chromecast|roku|bravia|webos/, 'tv'],
    [/playstation|xbox|nintendo|\bps[45]\b/, 'console'],
    [/sonos|echo|homepod|speaker/, 'speaker'],
    [/camera|\bcam\b|hikvision|reolink/, 'camera'],
    [/shelly|tasmota|espressif|tuya|philips hue|signify|smart/, 'smart'],
    [/desktop|pc\b|computer/, 'computer'],
  ];
  return rules.find(([re]) => re.test(text))?.[1] ?? 'other';
}

/** Opslag van alles in fase 5 (netwerk, toestellen en energie). */
export class NetworkStore {
  constructor(private readonly sqlite: Database.Database) {}

  // ---------------------------------------------------------------- instellingen

  setting<S extends z.ZodType>(key: string, schema: S): z.output<S> | null {
    const row = this.sqlite.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined;
    if (!row) return null;
    const parsed = schema.safeParse(JSON.parse(row.value));
    return parsed.success ? parsed.data : null;
  }
  saveSetting(key: string, value: unknown) {
    this.sqlite.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
  }

  // ---------------------------------------------------------------- verkeer, ping, snelheid

  addTraffic(day: string, rx: number, tx: number) {
    this.sqlite.prepare('INSERT INTO traffic_days (day, rx, tx) VALUES (?, ?, ?) ON CONFLICT (day) DO UPDATE SET rx = rx + excluded.rx, tx = tx + excluded.tx').run(day, Math.round(rx), Math.round(tx));
  }
  traffic(from: string, to: string) {
    return this.sqlite.prepare('SELECT day, rx, tx FROM traffic_days WHERE day BETWEEN ? AND ? ORDER BY day').all(from, to) as TrafficDay[];
  }

  addPing(p: PingPoint) {
    this.sqlite.prepare('INSERT OR REPLACE INTO ping_samples (t, gateway, internet, loss) VALUES (?, ?, ?, ?)').run(p.t, p.gateway, p.internet, p.loss);
  }
  pings(since: number, bucket: number) {
    return this.sqlite
      .prepare('SELECT (t / ?) * ? AS t, AVG(gateway) AS gateway, AVG(internet) AS internet, AVG(loss) AS loss FROM ping_samples WHERE t >= ? GROUP BY 1 ORDER BY 1')
      .all(bucket, bucket, since) as PingPoint[];
  }
  lastPing() {
    return (this.sqlite.prepare('SELECT t, gateway, internet, loss FROM ping_samples ORDER BY t DESC LIMIT 1').get() as PingPoint | undefined) ?? null;
  }
  loss(since: number) {
    return (this.sqlite.prepare('SELECT AVG(loss) AS v FROM ping_samples WHERE t >= ?').get(since) as { v: number | null }).v;
  }

  addSpeedTest(t: number, r: SpeedResult, source: MetricsSource) {
    this.sqlite.prepare('INSERT INTO speedtests (t, down, up, ping, source) VALUES (?, ?, ?, ?, ?)').run(t, r.down, r.up, r.ping, source);
  }
  speedTests(limit = 60) {
    return this.sqlite.prepare('SELECT id, t, down, up, ping, source FROM speedtests ORDER BY t DESC, id DESC LIMIT ?').all(limit) as SpeedTest[];
  }

  prune(now: number) {
    this.sqlite.prepare('DELETE FROM ping_samples WHERE t < ?').run(now - 8 * DAY);
    this.sqlite.prepare('DELETE FROM speedtests WHERE id NOT IN (SELECT id FROM speedtests ORDER BY t DESC LIMIT 500)').run();
  }

  // ---------------------------------------------------------------- toestellen

  devices(lastScan: number | null): Device[] {
    return (this.sqlite.prepare('SELECT * FROM devices').all() as DeviceRow[]).map((r) => this.toDevice(r, lastScan));
  }
  device(mac: string, lastScan: number | null = null): Device {
    const row = this.sqlite.prepare('SELECT * FROM devices WHERE mac = ?').get(mac) as DeviceRow | undefined;
    if (!row) throw notFound('Dit toestel bestaat niet (meer).');
    return this.toDevice(row, lastScan);
  }
  private toDevice(r: DeviceRow, lastScan: number | null): Device {
    return {
      mac: r.mac,
      ip: r.ip,
      hostname: r.hostname,
      vendor: r.vendor,
      name: r.name,
      kind: r.kind,
      wol: !!r.wol,
      isNew: !!r.is_new,
      online: r.last_seen !== null && r.last_seen === lastScan,
      randomMac: isRandomMac(r.mac),
      firstSeen: r.first_seen,
      lastSeen: r.last_seen,
    };
  }

  /** Verwerkt een scan en geeft de toestellen terug die nog nooit gezien waren. */
  saveScan(hosts: ScannedHost[], t: number, kindOf: (h: ScannedHost) => DeviceKind, markNew: boolean): Device[] {
    return this.sqlite.transaction(() => {
      const fresh: Device[] = [];
      // Een adres hoort bij één toestel: geeft de modem het aan een ander, dan vervalt het oude.
      const freeIp = this.sqlite.prepare('UPDATE devices SET ip = NULL WHERE ip = ? AND mac <> ?');
      for (const h of hosts) {
        freeIp.run(h.ip, h.mac);
        const known = this.sqlite
          .prepare('UPDATE devices SET ip = ?, hostname = COALESCE(?, hostname), vendor = COALESCE(?, vendor), last_seen = ? WHERE mac = ?')
          .run(h.ip, h.hostname, h.vendor, t, h.mac).changes;
        if (known) continue;
        this.sqlite
          .prepare('INSERT INTO devices (mac, ip, hostname, vendor, kind, is_new, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(h.mac, h.ip, h.hostname, h.vendor, kindOf(h), markNew ? 1 : 0, t, t);
        if (markNew) fresh.push(this.device(h.mac, t));
      }
      return fresh;
    })();
  }

  createDevice(d: Required<CreateDeviceInput>, t: number) {
    if (this.sqlite.prepare('SELECT 1 FROM devices WHERE mac = ?').get(d.mac)) throw conflict('Er bestaat al een toestel met dit MAC-adres.');
    this.sqlite.prepare('INSERT INTO devices (mac, name, kind, wol, first_seen) VALUES (?, ?, ?, ?, ?)').run(d.mac, d.name, d.kind, d.wol ? 1 : 0, t);
  }
  updateDevice(mac: string, p: UpdateDeviceInput) {
    const d = this.device(mac);
    this.sqlite
      .prepare('UPDATE devices SET name = ?, kind = ?, wol = ?, is_new = ? WHERE mac = ?')
      .run(p.name === undefined ? d.name : p.name || null, p.kind ?? d.kind, (p.wol ?? d.wol) ? 1 : 0, (p.isNew ?? d.isNew) ? 1 : 0, mac);
  }
  seenAll() {
    this.sqlite.prepare('UPDATE devices SET is_new = 0').run();
  }
  removeDevice(mac: string) {
    if (!this.sqlite.prepare('DELETE FROM devices WHERE mac = ?').run(mac).changes) throw notFound('Dit toestel bestaat niet (meer).');
  }

  // ---------------------------------------------------------------- energie

  meters(): (MeterInput & { id: number })[] {
    return (this.sqlite.prepare('SELECT * FROM energy_meters ORDER BY id').all() as MeterRow[]).map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      host: r.host,
      watts: r.watts,
      maxWatts: r.max_watts,
      hoursPerDay: r.hours_per_day,
      active: !!r.active,
    }));
  }
  saveMeter(id: number | null, m: MeterInput): number {
    const values = [m.name, m.kind, m.host, m.watts, m.maxWatts, m.hoursPerDay, m.active ? 1 : 0];
    if (id === null) {
      return Number(this.sqlite.prepare('INSERT INTO energy_meters (name, kind, host, watts, max_watts, hours_per_day, active) VALUES (?, ?, ?, ?, ?, ?, ?)').run(...values).lastInsertRowid);
    }
    const done = this.sqlite.prepare('UPDATE energy_meters SET name = ?, kind = ?, host = ?, watts = ?, max_watts = ?, hours_per_day = ?, active = ? WHERE id = ?').run(...values, id);
    if (!done.changes) throw notFound('Deze meter bestaat niet (meer).');
    return id;
  }
  removeMeter(id: number) {
    if (!this.sqlite.prepare('DELETE FROM energy_meters WHERE id = ?').run(id).changes) throw notFound('Deze meter bestaat niet (meer).');
  }

  /** `hour` is lokale tijd: JJJJ-MM-DDTUU. */
  addEnergy(meterId: EnergyMeter['id'], hour: string, wh: number, seconds: number) {
    this.sqlite
      .prepare('INSERT INTO energy_hours (meter_id, hour, wh, seconds) VALUES (?, ?, ?, ?) ON CONFLICT (meter_id, hour) DO UPDATE SET wh = wh + excluded.wh, seconds = seconds + excluded.seconds')
      .run(meterId, hour, wh, seconds);
  }
  /** kWh per groep; `length` = aantal tekens van het uur (7 = maand, 10 = dag, 13 = uur). Tot en zonder `to`. */
  energyBy(length: 7 | 10 | 13, from: string, to: string) {
    return this.sqlite.prepare('SELECT substr(hour, 1, ?) AS key, SUM(wh) / 1000 AS kwh FROM energy_hours WHERE hour >= ? AND hour < ? GROUP BY 1').all(length, from, to) as { key: string; kwh: number }[];
  }
  energyPerMeter(from: string, to: string) {
    return this.sqlite.prepare('SELECT meter_id AS id, SUM(wh) / 1000 AS kwh, SUM(seconds) AS seconds FROM energy_hours WHERE hour >= ? AND hour < ? GROUP BY 1').all(from, to) as { id: number; kwh: number; seconds: number }[];
  }
}
