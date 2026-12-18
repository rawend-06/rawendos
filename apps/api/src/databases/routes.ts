import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { dbNameSchema, dbServerIdSchema, EXPORT_ROWS, newDbSchema, querySchema, toCsv, type DbServerList } from '@rawendos/shared';
import type { ConfirmStore } from '../auth/confirm';
import { HttpError, parse } from '../lib/http';
import type { AgentClient } from '../metrics/agent-client';

const target = z.object({ server: dbServerIdSchema, database: dbNameSchema });
const backupId = z.object({ id: z.string().regex(/^[\w.-]{1,200}\.gz$/, 'Onbekende backup.') });

/** Namen van databases voor Ctrl+K. Zoeken wacht hier nooit lang op. */
export class DatabaseIndex {
  private list: DbServerList | null = null;
  private at = 0;
  private loading: Promise<unknown> | null = null;

  constructor(private readonly agent: AgentClient | null) {}

  remember(list: DbServerList) {
    this.list = list;
    this.at = Date.now();
  }

  async search(q: string) {
    if (this.agent && Date.now() - this.at > 60_000) {
      this.loading ??= this.agent
        .databases()
        .then((l) => this.remember(l), () => (this.at = Date.now()))
        .finally(() => (this.loading = null));
      if (!this.list) await Promise.race([this.loading, new Promise((r) => setTimeout(r, 1500).unref())]);
    }
    const needle = q.toLowerCase();
    return (this.list?.servers ?? [])
      .flatMap((s) => s.databases.map((d) => ({ server: s.id, label: s.engine === 'sqlite' ? 'SQLite' : s.id, name: d.name, short: d.name.split(/[\\/]/).pop()! })))
      .filter((d) => d.short.toLowerCase().includes(needle))
      .slice(0, 5);
  }
}

/** Databases: alleen voor de beheerder (zie ADMIN_PREFIXES). Wijzigen vraagt eerst je wachtwoord. */
export function databaseRoutes(app: FastifyInstance, deps: { agent: AgentClient | null; confirm: ConfirmStore; index: DatabaseIndex }) {
  const { confirm, index } = deps;
  const agent = () => {
    if (!deps.agent) throw new HttpError(503, 'agent_missing', 'Er is geen agent ingesteld voor deze server.');
    return deps.agent;
  };

  app.get('/api/databases', async () => {
    const list = await agent().databases();
    index.remember(list);
    return list;
  });

  app.post('/api/databases', async (req) => {
    const input = parse(newDbSchema, req.body);
    confirm.require(req);
    return agent().createDatabase(input);
  });

  app.get('/api/databases/tables', (req) => {
    const { server, database } = parse(target, req.query);
    return agent().tables(server, database);
  });

  app.post('/api/databases/query', (req) => {
    const q = parse(querySchema, req.body);
    if (q.write) confirm.require(req);
    return agent().query(q);
  });

  /** Export kan alleen lezen. */
  app.post('/api/databases/export', async (req, reply) => {
    const q = parse(querySchema, { ...(req.body as object), write: false, limit: EXPORT_ROWS });
    const { columns, rows, truncated } = await agent().query(q);
    return reply.header('Content-Type', 'text/csv; charset=utf-8').header('X-Truncated', truncated ? '1' : '0').header('Cache-Control', 'no-store').send(toCsv(columns, rows));
  });

  // ---------------------------------------------------------------- backups

  app.get('/api/databases/backups', () => agent().dbBackups());
  app.post('/api/databases/backups', (req) => {
    const { server, database } = parse(target, req.body);
    return agent().createDbBackup(server, database);
  });

  app.get('/api/databases/backups/:id', async (req, reply) => {
    const { id } = parse(backupId, req.params);
    const res = await agent().dbBackup(id);
    const length = res.headers.get('content-length');
    if (length) reply.header('Content-Length', length);
    return reply.header('Content-Type', 'application/gzip').header('Content-Disposition', `attachment; filename="${id}"`).header('Cache-Control', 'no-store').send(Readable.fromWeb(res.body as never));
  });

  app.delete('/api/databases/backups/:id', (req) => {
    const { id } = parse(backupId, req.params);
    confirm.require(req);
    return agent().removeDbBackup(id);
  });
}
