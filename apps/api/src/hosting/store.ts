import type Database from 'better-sqlite3';
import type { Framework, Outage, SiteCheck, SiteKind, SiteUptime, UptimeSummary } from '@rawendos/shared';

export interface SiteRow {
  id: number;
  name: string;
  kind: SiteKind;
  framework: Framework | null;
  domain: string | null;
  port: number | null;
  maintenance: boolean;
  stopped: boolean;
  protected: string[];
  createdAt: number;
  lastDeployAt: number | null;
}

interface RawRow {
  id: number;
  name: string;
  kind: SiteKind;
  framework: Framework | null;
  domain: string | null;
  port: number | null;
  maintenance: number;
  stopped: number;
  protected: string;
  created_at: number;
  last_deploy_at: number | null;
}

const toRow = (r: RawRow): SiteRow => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  framework: r.framework,
  domain: r.domain,
  port: r.port,
  maintenance: !!r.maintenance,
  stopped: !!r.stopped,
  protected: JSON.parse(r.protected) as string[],
  createdAt: r.created_at,
  lastDeployAt: r.last_deploy_at,
});

export const ranges = { '24h': { span: 24 * 3600_000, bucket: 3600_000 }, '7d': { span: 7 * 86_400_000, bucket: 6 * 3600_000 }, '30d': { span: 30 * 86_400_000, bucket: 86_400_000 } } as const;
export type UptimeRange = keyof typeof ranges;

/** Sites en hun metingen in de database van het paneel. */
export class SiteStore {
  constructor(private readonly sqlite: Database.Database) {}

  list(): SiteRow[] {
    return (this.sqlite.prepare('SELECT * FROM sites ORDER BY name').all() as RawRow[]).map(toRow);
  }

  get(name: string): SiteRow | null {
    const row = this.sqlite.prepare('SELECT * FROM sites WHERE name = ?').get(name) as RawRow | undefined;
    return row ? toRow(row) : null;
  }

  byDomain(domain: string): SiteRow | null {
    const row = this.sqlite.prepare('SELECT * FROM sites WHERE domain = ?').get(domain) as RawRow | undefined;
    return row ? toRow(row) : null;
  }

  create(input: { name: string; domain: string | null; port: number | null; kind?: SiteKind; framework?: Framework | null }): SiteRow {
    const row = this.sqlite
      .prepare('INSERT INTO sites (name, domain, port, kind, framework, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *')
      .get(input.name, input.domain, input.port, input.kind ?? 'static', input.framework ?? null, Date.now()) as RawRow;
    return toRow(row);
  }

  update(name: string, patch: Partial<Omit<SiteRow, 'id' | 'name' | 'createdAt'>>) {
    const columns: Record<string, unknown> = {};
    if (patch.kind !== undefined) columns.kind = patch.kind;
    if (patch.framework !== undefined) columns.framework = patch.framework;
    if (patch.domain !== undefined) columns.domain = patch.domain;
    if (patch.port !== undefined) columns.port = patch.port;
    if (patch.maintenance !== undefined) columns.maintenance = patch.maintenance ? 1 : 0;
    if (patch.stopped !== undefined) columns.stopped = patch.stopped ? 1 : 0;
    if (patch.protected !== undefined) columns.protected = JSON.stringify(patch.protected);
    if (patch.lastDeployAt !== undefined) columns.last_deploy_at = patch.lastDeployAt;
    const keys = Object.keys(columns);
    if (!keys.length) return this.get(name);
    this.sqlite.prepare(`UPDATE sites SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE name = @name`).run({ ...columns, name });
    return this.get(name);
  }

  remove(name: string) {
    this.sqlite.prepare('DELETE FROM sites WHERE name = ?').run(name);
  }

  // ---------------------------------------------------------------- metingen

  addCheck(siteId: number, check: SiteCheck) {
    this.sqlite.prepare('INSERT OR REPLACE INTO site_checks (site_id, t, ok, ms) VALUES (?, ?, ?, ?)').run(siteId, check.t, check.ok ? 1 : 0, check.ms);
  }

  lastCheck(siteId: number): SiteCheck | null {
    const r = this.sqlite.prepare('SELECT t, ok, ms FROM site_checks WHERE site_id = ? ORDER BY t DESC LIMIT 1').get(siteId) as { t: number; ok: number; ms: number | null } | undefined;
    return r ? { t: r.t, ok: !!r.ok, ms: r.ms } : null;
  }

  /** Metingen van 30 dagen bewaren. */
  prune(now = Date.now()) {
    this.sqlite.prepare('DELETE FROM site_checks WHERE t < ?').run(now - 31 * 86_400_000);
  }

  summary(siteId: number, now = Date.now()): UptimeSummary {
    const pct = (span: number) => {
      const r = this.sqlite.prepare('SELECT COUNT(*) AS n, SUM(ok) AS up FROM site_checks WHERE site_id = ? AND t > ?').get(siteId, now - span) as { n: number; up: number | null };
      return r.n ? Math.round(((r.up ?? 0) / r.n) * 10_000) / 100 : null;
    };
    return { h24: pct(ranges['24h'].span), d7: pct(ranges['7d'].span), d30: pct(ranges['30d'].span) };
  }

  uptime(siteId: number, range: UptimeRange, now = Date.now()): SiteUptime {
    const { span, bucket } = ranges[range];
    const start = Math.floor((now - span) / bucket) * bucket + bucket;
    const rows = this.sqlite
      .prepare('SELECT t, ok FROM site_checks WHERE site_id = ? AND t >= ? ORDER BY t')
      .all(siteId, start) as { t: number; ok: number }[];

    const counts = new Map<number, { n: number; up: number }>();
    for (const r of rows) {
      const key = Math.floor(r.t / bucket) * bucket;
      const c = counts.get(key) ?? { n: 0, up: 0 };
      c.n++;
      c.up += r.ok;
      counts.set(key, c);
    }
    const buckets: SiteUptime['buckets'] = [];
    for (let t = start; t <= now; t += bucket) {
      const c = counts.get(t);
      buckets.push({ t, ok: c ? Math.round((c.up / c.n) * 10_000) / 100 : null });
    }

    // Storingen: aaneengesloten mislukte metingen.
    const outages: Outage[] = [];
    let open: Outage | null = null;
    for (const r of rows) {
      if (!r.ok && !open) open = { from: r.t, to: null };
      else if (r.ok && open) {
        open.to = r.t;
        outages.push(open);
        open = null;
      }
    }
    if (open) outages.push(open);
    return { buckets, outages: outages.reverse().slice(0, 50) };
  }
}
