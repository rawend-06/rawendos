import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { readOnlyProblem, returnsRows, splitSql, type DbInfo, type DbTable, type QueryResult } from '@rawendos/shared';
import { HostingError } from '../hosting/files';

/**
 * SQLite via de ingebouwde module van Node. Elke query draait in een aparte thread,
 * zodat een trage query de agent nooit blokkeert en na een tijd afgebroken kan worden.
 */
const WORKER = `
const { parentPort, workerData: w } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const text = (v) => v === null || v === undefined ? null : v instanceof Uint8Array ? '(' + v.length + ' bytes)' : String(v);
try {
  const db = new DatabaseSync(w.path, { readOnly: !w.write });
  if (w.vacuumInto) {
    db.prepare('VACUUM INTO ?').run(w.vacuumInto);
    parentPort.postMessage({ ok: true, columns: [], rows: [], truncated: false, message: null });
  } else if (w.rows) {
    const st = db.prepare(w.sql);
    if (st.setReadBigInts) st.setReadBigInts(true);
    if (st.setReturnArrays) st.setReturnArrays(true);
    let columns = st.columns ? st.columns().map((c) => c.name) : null;
    const rows = [];
    let truncated = false;
    for (const row of st.iterate()) {
      if (rows.length >= w.limit) { truncated = true; break; }
      if (!columns) columns = Object.keys(row);
      rows.push((Array.isArray(row) ? row : Object.values(row)).map(text));
    }
    parentPort.postMessage({ ok: true, columns: columns || [], rows, truncated, message: null });
  } else {
    db.exec(w.sql);
    const n = db.prepare('SELECT changes() AS n').get().n;
    parentPort.postMessage({ ok: true, columns: [], rows: [], truncated: false, message: 'Uitgevoerd (' + n + (n === 1 ? ' rij' : ' rijen') + ' gewijzigd door de laatste opdracht).' });
  }
  db.close();
} catch (e) {
  parentPort.postMessage({ ok: false, error: e.message });
}`;

type Answer = { ok: true } & Omit<QueryResult, 'ms'> | { ok: false; error: string };

function work(data: Record<string, unknown>, timeout: number): Promise<Omit<QueryResult, 'ms'>> {
  return new Promise((done, fail) => {
    const worker = new Worker(WORKER, { eval: true, workerData: data, resourceLimits: { maxOldGenerationSizeMb: 512 }, stderr: true });
    const timer = setTimeout(() => {
      void worker.terminate();
      fail(new HostingError('De query duurde te lang en is gestopt.', 408, 'timeout'));
    }, timeout);
    worker.once('message', (m: Answer) => {
      clearTimeout(timer);
      if (!m.ok) return fail(new HostingError(m.error, 400, 'sql_error'));
      const { ok: _ok, ...result } = m;
      done(result);
    });
    worker.once('error', (e: Error) => {
      clearTimeout(timer);
      fail(new HostingError(e.message, 500, 'sql_error'));
    });
  });
}

export async function sqliteQuery(path: string, sql: string, opts: { write: boolean; limit: number }): Promise<QueryResult> {
  if (!opts.write) {
    const problem = readOnlyProblem(sql);
    if (problem) throw new HostingError(problem, 400, 'read_only');
  }
  const started = performance.now();
  const result = await work({ path, sql, write: opts.write, limit: opts.limit, rows: returnsRows(sql) && splitSql(sql).length === 1 }, 30_000);
  return { ...result, ms: Math.round(performance.now() - started) };
}

export async function sqliteTables(path: string): Promise<DbTable[]> {
  const { rows } = await sqliteQuery(path, "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name", { write: false, limit: 500 });
  if (!rows.length) return [];
  const tables = rows.map(([name, type]) => ({ schema: null, name: name!, kind: type as 'table' | 'view', rows: null as number | null, size: null }));
  const real = tables.filter((t) => t.kind === 'table').slice(0, 60);
  // Grote bestanden niet helemaal laten tellen.
  if (real.length && (await stat(path)).size < 200 * 1024 * 1024) {
    const counts = await sqliteQuery(path, `SELECT ${real.map((t) => `(SELECT count(*) FROM "${t.name.replaceAll('"', '""')}")`).join(', ')}`, { write: false, limit: 1 }).catch(() => null);
    real.forEach((t, i) => (t.rows = counts ? Number(counts.rows[0]?.[i]) : null));
  }
  return tables;
}

export const sqliteBackup = (path: string, target: string) => work({ path, write: false, vacuumInto: target }, 10 * 60_000);

const SKIP = new Set(['node_modules', 'proc', 'sys', 'dev', 'cache']);
const MAGIC = 'SQLite format 3\0';

/** Zoekt SQLite-bestanden in de mappen die je ook bij Bestanden ziet (hooguit 5 niveaus diep). */
export async function findSqlite(roots: string[], max = 60): Promise<DbInfo[]> {
  const out: DbInfo[] = [];
  let visited = 0;
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (out.length >= max || ++visited > 4000) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.name.startsWith('.') || SKIP.has(e.name)) continue;
      const path = join(dir, e.name);
      if (e.isDirectory() && depth < 5) await walk(path, depth + 1);
      else if (e.isFile() && /\.(db|db3|sqlite|sqlite3)$/i.test(e.name) && out.length < max && (await isSqlite(path))) out.push({ name: path, size: (await stat(path)).size });
    }
  };
  for (const root of roots) await walk(root, 0);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function isSqlite(path: string) {
  const handle = await open(path).catch(() => null);
  if (!handle) return false;
  try {
    const b = Buffer.alloc(16);
    await handle.read(b, 0, 16, 0);
    return b.toString('latin1') === MAGIC;
  } finally {
    await handle.close();
  }
}
