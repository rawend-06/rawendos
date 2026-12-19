import { z } from 'zod';
import {
  addDays,
  addMonths,
  daysInMonth,
  deviceTitle,
  energySettingsSchema,
  networkSettingsSchema,
  nowInZone,
  startOfWeek,
  type DeviceList,
  type EnergyMeter,
  type EnergyPeriod,
  type EnergyReport,
  type MeterInput,
  type MetricsSnapshot,
  type NetworkOverview,
  type NetworkSettings,
  type PingPoint,
  type SpeedTestState,
} from '@rawendos/shared';
import { conflict, HttpError } from '../lib/http';
import type { AgentClient } from '../metrics/agent-client';
import type { MetricsHub } from '../metrics/hub';
import type { NotificationInput, NotificationService } from '../notifications/service';
import { guessKind, type NetworkStore } from './store';

const MINUTE = 60_000;
const SCAN_EVERY = 10 * MINUTE;
/** Na een onderbreking tellen we hooguit zoveel tijd mee voor het stroomverbruik. */
const MAX_GAP = 3 * MINUTE;
/** Zoveel metingen na elkaar zonder antwoord = internet weg. */
const OFFLINE_AFTER = 3;

const countersSchema = z.record(z.string(), z.object({ rx: z.number(), tx: z.number() }));

const message = (e: unknown) => (e instanceof Error ? e.message : 'Onbekende fout.');

/**
 * Houdt het thuisnetwerk bij: verkeer per dag, ping elke minuut, een scan van toestellen
 * elke 10 minuten en het stroomverbruik per uur. Alles komt van de agent.
 */
export class NetworkService {
  private timer: NodeJS.Timeout | null = null;
  private offHub: (() => unknown) | null = null;
  private busy = false;
  private stopped = false;
  private lastPrune = 0;

  private counters: z.infer<typeof countersSchema>;
  private pending = { rx: 0, tx: 0 };

  private pingFails = 0;

  private scanning = false;
  private scanError: string | null = null;
  private speed = { running: false, error: null as string | null };

  private readings = new Map<number, { watts: number | null; error: string | null; t: number }>();

  constructor(
    readonly store: NetworkStore,
    private readonly agentClient: AgentClient | null,
    private readonly hub: MetricsHub | null,
    private readonly notifications: NotificationService,
    private readonly timeZone: string,
  ) {
    this.counters = store.setting('traffic.counters', countersSchema) ?? {};
  }

  get agent(): AgentClient {
    if (!this.agentClient) throw new HttpError(503, 'agent_missing', 'Er is geen agent ingesteld voor deze server.');
    return this.agentClient;
  }

  private get demo() {
    return this.hub?.current().status.source === 'demo';
  }
  private message(kind: string, level: NotificationInput['level'], title: string, body: string): NotificationInput {
    return { kind: this.demo ? `demo.${kind}` : kind, level, title: this.demo ? `${title} (demo)` : title, body };
  }
  private notify(...args: Parameters<NetworkService['message']>) {
    this.notifications.notifyAdmins(this.message(...args));
  }
  private local = (now: number) => nowInZone(this.timeZone, new Date(now));

  start() {
    if (!this.agentClient || !this.hub) return;
    this.offHub = this.hub.subscribe((e) => {
      if (e.type === 'snapshot') this.countTraffic(e.data);
    });
    this.timer = setInterval(() => void this.tick(), MINUTE);
    setTimeout(() => void this.tick(), 4000).unref();
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.offHub?.();
    this.flushTraffic(Date.now());
  }

  /** Eén ronde per minuut. Een fout in het ene deel houdt het andere niet tegen. */
  async tick(now = Date.now()) {
    if (this.busy || this.stopped) return;
    this.busy = true;
    try {
      this.flushTraffic(now);
      await Promise.allSettled([this.samplePing(now), this.sampleEnergy(now)]);
      if (this.stopped) return;
      if (now - (this.lastScan ?? 0) >= SCAN_EVERY) await this.scan(now).catch(() => {});
      if (now - this.lastPrune > 6 * 60 * MINUTE && !this.stopped) {
        this.lastPrune = now;
        this.store.prune(now);
      }
    } finally {
      this.busy = false;
    }
  }

  // ---------------------------------------------------------------- verkeer

  /** De tellers van de netwerkkaart lopen door, ook als RawendOS even uit stond. */
  countTraffic(s: MetricsSnapshot) {
    for (const i of s.network.interfaces) {
      if (i.virtual) continue;
      const last = this.counters[i.name];
      const delta = (value: number, before: number) => (value >= before ? value - before : s.source === 'demo' ? 0 : value);
      if (last) {
        this.pending.rx += delta(i.rxTotal, last.rx);
        this.pending.tx += delta(i.txTotal, last.tx);
      }
      this.counters[i.name] = { rx: i.rxTotal, tx: i.txTotal };
    }
  }

  flushTraffic(now: number) {
    if (!Object.keys(this.counters).length) return;
    this.store.addTraffic(this.local(now).slice(0, 10), this.pending.rx, this.pending.tx);
    this.store.saveSetting('traffic.counters', this.counters);
    this.pending = { rx: 0, tx: 0 };
  }

  // ---------------------------------------------------------------- ping

  private async samplePing(now: number) {
    const result = await this.agent.networkPing();
    if (!this.stopped) this.recordPing({ t: now, ...result });
  }

  recordPing(p: PingPoint) {
    this.store.addPing(p);
    if (p.internet === null) {
      this.pingFails++;
      if (this.pingFails >= OFFLINE_AFTER) {
        const where = p.gateway === null ? 'Ook je modem antwoordt niet: kijk de kabel of de modem na.' : 'Je modem antwoordt wel, dus het ligt waarschijnlijk aan je provider.';
        this.notifications.problem('network.offline', this.message('network.offline', 'danger', 'Geen internet', where), p.t);
      }
      return;
    }
    const since = this.notifications.resolve('network.offline', 0, p.t);
    if (since !== null) {
      const minutes = Math.max(1, Math.round((p.t - since) / MINUTE) + OFFLINE_AFTER - 1);
      this.notify('network.online', 'success', 'Internet is terug', `Het was ongeveer ${minutes} ${minutes === 1 ? 'minuut' : 'minuten'} weg.`);
    }
    this.pingFails = 0;
  }

  // ---------------------------------------------------------------- overzicht

  settings(): NetworkSettings {
    return this.store.setting('network', networkSettingsSchema) ?? networkSettingsSchema.parse({});
  }

  async overview(now = Date.now()): Promise<NetworkOverview> {
    const info = await this.agent.networkInfo();
    this.flushTraffic(now);
    const today = this.local(now).slice(0, 10);
    const from = addDays(today, -29);
    const monthStart = `${today.slice(0, 7)}-01`;
    const rows = this.store.traffic(from < monthStart ? from : monthStart, today);
    const byDay = new Map(rows.map((r) => [r.day, r]));
    const days = Array.from({ length: 30 }, (_, i) => {
      const day = addDays(from, i);
      return byDay.get(day) ?? { day, rx: 0, tx: 0 };
    });
    const month = rows.filter((r) => r.day >= monthStart).reduce((a, r) => ({ rx: a.rx + r.rx, tx: a.tx + r.tx }), { rx: 0, tx: 0 });
    const last = this.store.lastPing();
    const ping = last && now - last.t < 5 * MINUTE ? last : null;
    return { info, settings: this.settings(), ping, lossHour: this.store.loss(now - 60 * MINUTE), online: ping ? ping.internet !== null : null, today: days.at(-1)!, month, days };
  }

  // ---------------------------------------------------------------- snelheidstest

  speedState(): SpeedTestState {
    return { ...this.speed, tests: this.store.speedTests() };
  }

  startSpeedTest(): SpeedTestState {
    const agent = this.agent;
    if (this.speed.running) throw conflict('Er loopt al een snelheidstest.');
    this.speed = { running: true, error: null };
    const source = this.demo ? 'demo' : 'linux';
    void agent
      .speedtest()
      .then((r) => {
        if (!this.stopped) this.store.addSpeedTest(Date.now(), r, source);
        this.speed = { running: false, error: null };
      })
      .catch((e: unknown) => (this.speed = { running: false, error: message(e) }));
    return this.speedState();
  }

  // ---------------------------------------------------------------- toestellen

  private scanMeta() {
    return this.store.setting('devices.scan', z.object({ t: z.number(), subnet: z.string(), source: z.enum(['linux', 'demo']) }));
  }
  get lastScan() {
    return this.scanMeta()?.t ?? null;
  }

  deviceList(): DeviceList {
    const meta = this.scanMeta();
    return { source: meta?.source ?? null, scanning: this.scanning, lastScan: meta?.t ?? null, error: this.scanError, subnet: meta?.subnet ?? null, devices: this.store.devices(meta?.t ?? null) };
  }

  async scan(now = Date.now()) {
    const agent = this.agent;
    if (this.scanning) return;
    this.scanning = true;
    try {
      const [result, info] = await Promise.all([agent.networkScan(), agent.networkInfo()]);
      if (this.stopped) return;
      // Bij de allereerste scan is alles nieuw: dan geen stroom meldingen.
      const first = this.lastScan === null;
      const fresh = this.store.saveScan(result.hosts, now, (h) => guessKind(h, info), !first);
      this.store.saveSetting('devices.scan', { t: now, subnet: result.subnet, source: result.source });
      this.scanError = null;
      for (const d of fresh) {
        const detail = [d.ip, d.vendor, d.mac].filter(Boolean).join(' · ');
        this.notify('network.device', 'warning', `Nieuw toestel in je netwerk: ${deviceTitle(d)}`, d.randomMac ? `${detail}. Het gebruikt een wisselend adres; dat doen vooral gsm's.` : detail);
      }
    } catch (error) {
      this.scanError = message(error);
      throw error;
    } finally {
      this.scanning = false;
    }
  }

  async wake(mac: string) {
    const device = this.store.device(mac);
    await this.agent.wake(device.mac);
    // Daarna zelf nakijken of het toestel opstart.
    for (const wait of this.demo ? [4000] : [45_000, 120_000]) setTimeout(() => !this.stopped && void this.scan().catch(() => {}), wait).unref();
  }

  // ---------------------------------------------------------------- energie

  price() {
    return (this.store.setting('energy', energySettingsSchema) ?? { price: 0.35 }).price;
  }

  private async watts(m: MeterInput): Promise<number> {
    if (m.kind === 'fixed') return (m.watts! * m.hoursPerDay!) / 24;
    if (m.kind === 'estimate') {
      const current = this.hub?.current();
      if (!current?.status.online || !current.snapshot) throw new Error('De server geeft nu geen belasting door.');
      return m.watts! + ((m.maxWatts! - m.watts!) * Math.min(100, Math.max(0, current.snapshot.cpu.usage))) / 100;
    }
    return (await this.agent.readMeter(m.kind, m.host!)).watts;
  }

  /** Eén keer meten, zonder te bewaren (voor de knop "Testen"). */
  testMeter = (m: MeterInput) => this.watts(m);

  async sampleEnergy(now: number) {
    await Promise.all(
      this.store.meters().map(async (m) => {
        if (!m.active) return this.readings.delete(m.id);
        const last = this.readings.get(m.id);
        try {
          const watts = await this.watts(m);
          if (this.stopped) return;
          const ms = last && last.watts !== null ? Math.min(MAX_GAP, now - last.t) : MINUTE;
          // De meter kan ondertussen verwijderd zijn.
          if (ms > 0 && this.store.meters().some((x) => x.id === m.id)) this.store.addEnergy(m.id, this.local(now).slice(0, 13), (watts * ms) / 3_600_000, ms / 1000);
          this.readings.set(m.id, { watts, error: null, t: now });
        } catch (error) {
          this.readings.set(m.id, { watts: null, error: message(error), t: now });
        }
      }),
    );
  }

  meterChanged(id: number) {
    this.readings.delete(id);
    void this.sampleEnergy(Date.now()).catch(() => {});
  }

  meters(): EnergyMeter[] {
    return this.store.meters().map((m) => ({ ...m, now: this.readings.get(m.id)?.watts ?? null, error: this.readings.get(m.id)?.error ?? null }));
  }

  energy(period: EnergyPeriod, date: string | undefined, now = Date.now()): EnergyReport {
    const local = this.local(now);
    const today = local.slice(0, 10);
    const day = date && date < today ? date : today;
    const range = periodRange(period, day);
    const ongoing = today >= range.from && today <= range.to;
    const before = periodRange(period, addDays(range.from, -1));
    // Een lopende periode vergelijk je eerlijk: tot hetzelfde moment in de vorige.
    const until = ongoing ? sameMoment(period, local.slice(0, 13), before) : addDays(before.to, 1);
    const end = addDays(range.to, 1);

    const found = new Map(this.store.energyBy(period === 'day' ? 13 : period === 'year' ? 7 : 10, range.from, end).map((b) => [b.key, b.kwh]));
    const buckets = range.keys.map((key) => ({ key: period === 'day' ? key.slice(11) : key, kwh: found.get(key) ?? 0 }));
    const perMeter = new Map(this.store.energyPerMeter(range.from, end).map((m) => [m.id, m.kwh]));
    const meters = this.meters().map((m) => ({ ...m, kwh: perMeter.get(m.id) ?? 0 }));
    const active = meters.filter((m) => m.active && m.now !== null);
    const week = this.store.energyPerMeter(addDays(today, -6), addDays(today, 1)).filter((m) => m.seconds > 0 && meters.some((x) => x.id === m.id && x.active));
    const sum = (list: { kwh: number }[]) => list.reduce((a, b) => a + b.kwh, 0);
    return {
      period,
      from: range.from,
      to: range.to,
      price: this.price(),
      nowWatts: active.length ? active.reduce((a, m) => a + m.now!, 0) : null,
      buckets,
      total: sum(buckets),
      previous: sum(this.store.energyPerMeter(before.from, until)),
      meters: meters.sort((a, b) => b.kwh - a.kwh),
      averageWatts: week.length ? week.reduce((a, m) => a + (m.kwh * 1000 * 3600) / m.seconds, 0) : null,
    };
  }
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Eerste en laatste dag, en de sleutels (uren, dagen of maanden) van een periode. */
export function periodRange(period: EnergyPeriod, day: string): { from: string; to: string; keys: string[] } {
  const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => addDays(from, i));
  if (period === 'day') return { from: day, to: day, keys: Array.from({ length: 24 }, (_, h) => `${day}T${pad(h)}`) };
  if (period === 'week') {
    const from = startOfWeek(day);
    return { from, to: addDays(from, 6), keys: days(from, 7) };
  }
  if (period === 'month') {
    const from = `${day.slice(0, 7)}-01`;
    const n = daysInMonth(day.slice(0, 7));
    return { from, to: addDays(from, n - 1), keys: days(from, n) };
  }
  const year = day.slice(0, 4);
  return { from: `${year}-01-01`, to: `${year}-12-31`, keys: Array.from({ length: 12 }, (_, i) => `${year}-${pad(i + 1)}`) };
}

/** Hetzelfde moment in de vorige periode (JJJJ-MM-DDTUU); nooit voorbij het einde ervan. */
export function sameMoment(period: EnergyPeriod, hour: string, before: { from: string; to: string }): string {
  const day = hour.slice(0, 10);
  const moved = period === 'day' ? addDays(day, -1) : period === 'week' ? addDays(day, -7) : addMonths(day, period === 'month' ? -1 : -12);
  return moved > before.to ? addDays(before.to, 1) : moved + hour.slice(10);
}
