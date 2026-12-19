import type Database from 'better-sqlite3';
import type { AgentStatus, HistoryPoint, HistoryRange, MetricsSnapshot } from '@rawendos/shared';
import type { NotificationService } from '../notifications/service';
import type { AgentClient } from './agent-client';

const POLL_INTERVAL = 2000;
const RAW_WINDOW = 5 * 60 * 1000;
const KEEP_HISTORY = 8 * 24 * 3600 * 1000;
const MINUTE = 60_000;

export type HubEvent = { type: 'snapshot'; data: MetricsSnapshot } | { type: 'status'; data: AgentStatus };

export function toPoint(s: MetricsSnapshot): HistoryPoint {
  return {
    t: s.time,
    cpu: s.cpu.usage,
    mem: s.memory.total ? (s.memory.used / s.memory.total) * 100 : 0,
    temp: s.cpuTemp,
    rx: s.network.rxPerSec,
    tx: s.network.txPerSec,
    read: s.disk.readPerSec,
    write: s.disk.writePerSec,
  };
}

function average(points: HistoryPoint[], t: number): HistoryPoint {
  const avg = (pick: (p: HistoryPoint) => number) => points.reduce((s, p) => s + pick(p), 0) / points.length;
  const temps = points.map((p) => p.temp).filter((v): v is number => v !== null);
  return {
    t,
    cpu: avg((p) => p.cpu),
    mem: avg((p) => p.mem),
    temp: temps.length ? temps.reduce((a, b) => a + b, 0) / temps.length : null,
    rx: avg((p) => p.rx),
    tx: avg((p) => p.tx),
    read: avg((p) => p.read),
    write: avg((p) => p.write),
  };
}

/**
 * Haalt elke 2 seconden een meting op bij de agent, stuurt die live door,
 * bewaart de geschiedenis (per minuut, 8 dagen) en maakt meldingen bij problemen.
 */
export class MetricsHub {
  private timer: NodeJS.Timeout | null = null;
  private listeners = new Set<(e: HubEvent) => void>();
  private latest: MetricsSnapshot | null = null;
  private raw: HistoryPoint[] = [];
  private minuteBucket: { minute: number; points: HistoryPoint[] } | null = null;
  private lastSuccess = 0;
  private lastPrune = 0;
  private status: AgentStatus = { online: false, source: null, error: 'Nog geen verbinding met de agent.' };
  readonly alerts: AlertEngine;

  constructor(
    private readonly agent: AgentClient,
    private readonly sqlite: Database.Database,
    private readonly notifications: NotificationService,
  ) {
    this.alerts = new AlertEngine(notifications);
  }

  start() {
    void this.poll();
    this.timer = setInterval(() => void this.poll(), POLL_INTERVAL);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.flushMinute();
  }

  subscribe(listener: (e: HubEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  current() {
    return { status: this.status, snapshot: this.latest };
  }

  private emit(e: HubEvent) {
    for (const l of this.listeners) l(e);
  }

  private setStatus(next: AgentStatus) {
    const changed = next.online !== this.status.online || next.source !== this.status.source || next.error !== this.status.error;
    this.status = next;
    if (changed) this.emit({ type: 'status', data: next });
  }

  private async poll() {
    try {
      const snapshot = await this.agent.snapshot();
      if (this.latest && snapshot.time === this.latest.time) return;
      this.lastSuccess = Date.now();
      this.setStatus({ online: true, source: snapshot.source, error: null });
      this.ingest(snapshot);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'De agent antwoordt niet.';
      // Eén gemiste meting is geen storing; na 10 seconden wel.
      if (Date.now() - this.lastSuccess > 10_000) this.setStatus({ online: false, source: this.status.source, error: message });
      this.alerts.agentOffline(this.lastSuccess);
    }
  }

  /** Verwerkt een meting (ook rechtstreeks bruikbaar in tests). */
  ingest(snapshot: MetricsSnapshot) {
    this.latest = snapshot;
    const point = toPoint(snapshot);
    this.raw.push(point);
    while (this.raw.length && this.raw[0]!.t < point.t - RAW_WINDOW) this.raw.shift();

    const minute = Math.floor(point.t / MINUTE) * MINUTE;
    if (this.minuteBucket && this.minuteBucket.minute !== minute) this.flushMinute();
    this.minuteBucket ??= { minute, points: [] };
    this.minuteBucket.points.push(point);

    this.alerts.check(snapshot);
    this.checkRestart(snapshot);
    this.emit({ type: 'snapshot', data: snapshot });
  }

  /** Wanneer de server opstartte, of null zolang we dat nog niet gelezen hebben. */
  private boot: number | null = null;

  /**
   * Is de server herstart? RawendOS herstart dan zelf mee, dus bewaren we het opstartmoment in de
   * database en vergelijken we het bij de eerste meting.
   */
  private checkRestart(s: MetricsSnapshot) {
    if (s.source !== 'linux') return;
    const boot = s.time - s.uptime * 1000;
    this.boot ??= Number((this.sqlite.prepare("SELECT value FROM settings WHERE key = 'server.boot'").get() as { value: string } | undefined)?.value ?? 0);
    // Kleine verschillen komen van de klok die bijgesteld wordt.
    if (Math.abs(boot - this.boot) < 2 * MINUTE) return;
    const restarted = this.boot > 0 && boot > this.boot && s.uptime < 3600;
    this.boot = boot;
    this.sqlite.prepare("INSERT INTO settings (key, value) VALUES ('server.boot', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(Math.round(boot)));
    if (restarted) this.notifications.notifyAdmins({ kind: 'server.restart', level: 'success', title: 'Server is herstart', body: 'De herstart is gelukt en RawendOS draait weer.' });
  }

  private flushMinute() {
    const bucket = this.minuteBucket;
    this.minuteBucket = null;
    if (!bucket?.points.length) return;
    const p = average(bucket.points, bucket.minute);
    this.sqlite
      .prepare('INSERT OR REPLACE INTO metrics_minute (t, cpu, mem, temp, rx, tx, read, write) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(p.t, p.cpu, p.mem, p.temp, p.rx, p.tx, p.read, p.write);
    if (Date.now() - this.lastPrune > 3600_000) {
      this.lastPrune = Date.now();
      this.sqlite.prepare('DELETE FROM metrics_minute WHERE t < ?').run(Date.now() - KEEP_HISTORY);
    }
  }

  history(range: HistoryRange): HistoryPoint[] {
    if (range === '5m') return [...this.raw];
    const now = Date.now();
    const [span, bucket] = range === '1h' ? [3600_000, MINUTE] : range === '24h' ? [24 * 3600_000, 10 * MINUTE] : [7 * 24 * 3600_000, 60 * MINUTE];
    const rows = this.sqlite
      .prepare(
        `SELECT (t / ?) * ? AS t, AVG(cpu) AS cpu, AVG(mem) AS mem, AVG(temp) AS temp,
                AVG(rx) AS rx, AVG(tx) AS tx, AVG(read) AS read, AVG(write) AS write
         FROM metrics_minute WHERE t >= ? GROUP BY 1 ORDER BY 1`,
      )
      .all(bucket, bucket, now - span) as HistoryPoint[];
    // De lopende minuut staat nog niet in de database.
    if (this.minuteBucket?.points.length) {
      const live = average(this.minuteBucket.points, Math.floor(this.minuteBucket.minute / bucket) * bucket);
      const last = rows[rows.length - 1];
      if (!last || last.t !== live.t) rows.push(live);
    }
    return rows;
  }
}

// ---------------------------------------------------------------- meldingen bij problemen

interface Rule {
  /** Seconden dat de toestand moet aanhouden voor er een melding komt. */
  after: number;
  since: number | null;
  active: boolean;
}

/**
 * Bewaakt drempels met vertraging en "hysterese": een melding komt pas als een
 * probleem even aanhoudt, en pas opnieuw nadat het duidelijk voorbij is.
 */
export class AlertEngine {
  private rules = new Map<string, Rule>();
  private offlineNotified = false;

  constructor(private readonly notifications: NotificationService) {}

  private rule(key: string, after: number) {
    let r = this.rules.get(key);
    if (!r) this.rules.set(key, (r = { after, since: null, active: false }));
    return r;
  }

  /** `bad` = drempel overschreden, `good` = duidelijk weer in orde. */
  private evaluate(key: string, after: number, bad: boolean, good: boolean, now: number, fire: () => void) {
    const r = this.rule(key, after);
    if (bad) {
      r.since ??= now;
      if (!r.active && now - r.since >= r.after * 1000) {
        r.active = true;
        fire();
      }
    } else {
      r.since = null;
      if (good) r.active = false;
    }
  }

  check(s: MetricsSnapshot) {
    const now = s.time;
    const demo = s.source === 'demo';
    const notify = (kind: string, level: 'warning' | 'danger', title: string, body: string) =>
      this.notifications.notifyAdmins({ kind: demo ? `demo.${kind}` : kind, level, title: demo ? `${title} (demo)` : title, body: demo ? `${body} Dit zijn nagebootste gegevens.` : body });

    this.evaluate('cpu', 300, s.cpu.usage >= 90, s.cpu.usage < 75, now, () =>
      notify('server.cpu', 'warning', 'Processor zwaar belast', `Al 5 minuten boven 90% (nu ${Math.round(s.cpu.usage)}%).`),
    );

    const memPct = s.memory.total ? (s.memory.used / s.memory.total) * 100 : 0;
    this.evaluate('mem', 300, memPct >= 90, memPct < 80, now, () =>
      notify('server.memory', 'warning', 'Werkgeheugen bijna vol', `Al 5 minuten boven 90% (nu ${Math.round(memPct)}%).`),
    );

    if (s.cpuTemp !== null) {
      const t = s.cpuTemp;
      this.evaluate('temp', 60, t >= 85, t < 75, now, () => notify('server.temperature', 'danger', 'Server wordt erg warm', `Processor op ${Math.round(t)} °C, al een minuut.`));
    }

    for (const fs of s.filesystems) {
      const pct = (fs.used / fs.size) * 100;
      this.evaluate(`disk:${fs.mount}`, 0, pct >= 90, pct < 85, now, () =>
        notify('server.disk', 'warning', `Schijf ${fs.mount} bijna vol`, `${Math.round(pct)}% gebruikt.`),
      );
    }

    if (this.offlineNotified) {
      this.offlineNotified = false;
      this.notifications.notifyAdmins({ kind: 'agent.online', level: 'success', title: 'Server weer bereikbaar', body: 'De agent stuurt opnieuw gegevens.' });
    }
  }

  agentOffline(lastSuccess: number) {
    if (this.offlineNotified || lastSuccess === 0) return;
    if (Date.now() - lastSuccess >= 60_000) {
      this.offlineNotified = true;
      this.notifications.notifyAdmins({ kind: 'agent.offline', level: 'danger', title: 'Server onbereikbaar', body: 'De agent antwoordt al een minuut niet.' });
    }
  }
}
