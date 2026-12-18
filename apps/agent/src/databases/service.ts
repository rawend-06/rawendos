import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { newDbSchema, type ContainerInfo, type CreatedDb, type DbBackup, type DbEngine, type DbServer, type DbServerList, type DbTable, type Job, type NewDbInput, type QueryInput, type QueryResult } from '@rawendos/shared';
import { FileStream } from '../admin/files';
import { exists, HostingError, inside } from '../hosting/files';
import type { Jobs } from '../hosting/jobs';
import type { Runtime } from '../hosting/runtime';
import { DockerDatabases } from './docker';
import { engineOfImage } from './parse';
import { findSqlite, isSqlite, sqliteBackup, sqliteQuery, sqliteTables } from './sqlite';

export interface DatabasesDeps {
  runtime: Runtime;
  jobs: Jobs;
  dataDir: string;
  /** Mappen waarin naar SQLite-bestanden gezocht wordt. */
  roots: () => string[];
}

const BACKUP_ID = /^[a-zA-Z0-9_.-]{1,200}\.gz$/;
const short = (name: string) => name.split(/[\\/]/).pop()!.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
const passwordOf = () => randomBytes(24).toString('base64').replace(/[^A-Za-z0-9]/g, '').padEnd(24, 'x').slice(0, 24);

/** Databases op de server. De demo gebruikt SQLite-bestanden die zich voordoen als een echte server. */
export class Databases {
  protected readonly docker = new DockerDatabases();
  private sqliteCache: { at: number; list: { name: string; size: number | null }[] } = { at: 0, list: [] };

  constructor(protected readonly deps: DatabasesDeps) {}

  private get backupDir() {
    return join(this.deps.dataDir, 'db-backups');
  }

  private async sqliteFiles() {
    if (Date.now() - this.sqliteCache.at > 60_000) this.sqliteCache = { at: Date.now(), list: await findSqlite(this.deps.roots()) };
    return this.sqliteCache.list;
  }

  protected async container(id: string): Promise<ContainerInfo> {
    const c = (await this.deps.runtime.containers()).find((x) => x.name === id && engineOfImage(x.image));
    if (!c) throw new HostingError('Deze databaseserver bestaat niet.', 404, 'not_found');
    if (c.state !== 'running') throw new HostingError('Deze databaseserver staat uit. Start de container eerst.', 409, 'stopped');
    return c;
  }

  /** Alleen bestanden uit de eigen lijst, zodat een pad nooit zomaar geopend wordt. */
  private async sqlitePath(path: string) {
    if (!(await this.sqliteFiles()).some((f) => f.name === path) || !(await isSqlite(path))) throw new HostingError('Dit SQLite-bestand is niet gevonden.', 404, 'not_found');
    return path;
  }

  protected serverDatabases(c: ContainerInfo) {
    return this.docker.databases(c);
  }

  async list(): Promise<DbServerList> {
    const containers = await this.deps.runtime.containers().catch(() => []);
    const servers: DbServer[] = await Promise.all(
      containers
        .filter((c) => engineOfImage(c.image))
        .map(async (c) => {
          const engine = engineOfImage(c.image)!;
          const running = c.state === 'running';
          const base: DbServer = { id: c.name, engine, label: c.image, running, databases: [], error: running ? null : 'De container staat uit.' };
          if (!running) return base;
          return this.serverDatabases(c).then(
            (databases) => ({ ...base, databases }),
            (e: Error) => ({ ...base, error: e.message }),
          );
        }),
    );
    const files = await this.sqliteFiles();
    if (files.length) servers.push({ id: 'sqlite', engine: 'sqlite', label: 'Losse bestanden', running: true, databases: files, error: null });
    return { source: this.deps.runtime.source, servers };
  }

  async tables(server: string, db: string): Promise<DbTable[]> {
    return server === 'sqlite' ? sqliteTables(await this.sqlitePath(db)) : this.docker.tables(await this.container(server), db);
  }

  async query(q: QueryInput): Promise<QueryResult> {
    const opts = { write: q.write, limit: q.limit };
    return q.server === 'sqlite' ? sqliteQuery(await this.sqlitePath(q.database), q.sql, opts) : this.docker.query(await this.container(q.server), q.database, q.sql, opts);
  }

  async create(raw: NewDbInput): Promise<CreatedDb> {
    const input = newDbSchema.parse(raw);
    const c = await this.container(input.server);
    const password = passwordOf();
    await this.createOn(c, input.name, password);
    const inner = engineOfImage(c.image) === 'postgres' ? 5432 : 3306;
    const port = c.ports.map((p) => /(\d+)->(\d+)/.exec(p)).find((m) => Number(m?.[2]) === inner)?.[1];
    return { name: input.name, user: input.name, password, port: Number(port ?? inner) };
  }

  protected createOn(c: ContainerInfo, name: string, password: string) {
    return this.docker.create(c, name, password);
  }

  // ---------------------------------------------------------------- backups

  async backups(): Promise<DbBackup[]> {
    const names = await readdir(this.backupDir).catch(() => [] as string[]);
    const list = await Promise.all(
      names
        .filter((n) => BACKUP_ID.test(n))
        .map(async (id) => {
          const info = await readFile(join(this.backupDir, `${id}.json`), 'utf8').then((t) => JSON.parse(t) as Pick<DbBackup, 'server' | 'database' | 'createdAt'>).catch(() => null);
          return info ? { id, ...info, size: (await stat(join(this.backupDir, id))).size } : null;
        }),
    );
    return list.filter((b): b is DbBackup => !!b).sort((a, b) => b.createdAt - a.createdAt);
  }

  async backup(server: string, db: string): Promise<Job> {
    const container = server === 'sqlite' ? null : await this.container(server);
    const path = container ? null : await this.sqlitePath(db);
    const engine: DbEngine = container ? engineOfImage(container.image)! : 'sqlite';
    return this.deps.jobs.start('backup', `database ${short(db)}`, async (log) => {
      await mkdir(this.backupDir, { recursive: true, mode: 0o700 });
      const now = new Date();
      const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
      const id = `${short(server)}_${short(db)}_${stamp}.${engine === 'sqlite' ? 'db' : 'sql'}.gz`;
      const temp = join(this.backupDir, `${id}.bezig`);
      log(`Backup maken van ${basename(db)}…`, 'step');
      try {
        if (path) await this.copySqlite(path, temp);
        else await this.dump(container!, db, temp);
        await writeFile(join(this.backupDir, `${id}.json`), JSON.stringify({ server, database: db, createdAt: now.getTime() }));
        await rename(temp, join(this.backupDir, id));
      } finally {
        await rm(temp, { force: true });
      }
      log(`Bewaard als ${id} (${((await stat(join(this.backupDir, id))).size / 1024).toFixed(0)} KB).`);
    });
  }

  protected dump(c: ContainerInfo, db: string, target: string): Promise<void> {
    return this.docker.dump(c, db, target);
  }

  protected async copySqlite(path: string, target: string) {
    const copy = `${target}.kopie`;
    await rm(copy, { force: true });
    try {
      await sqliteBackup(path, copy);
      await pipeline(createReadStream(copy), createGzip(), createWriteStream(target));
    } finally {
      await rm(copy, { force: true });
    }
  }

  private async backupPath(id: string) {
    if (!BACKUP_ID.test(id)) throw new HostingError('Onbekende backup.', 400, 'bad_id');
    const path = inside(this.backupDir, id);
    if (!(await exists(path))) throw new HostingError('Deze backup bestaat niet meer.', 404, 'not_found');
    return path;
  }

  async download(id: string) {
    const path = await this.backupPath(id);
    return new FileStream(createReadStream(path), (await stat(path)).size, id, 'application/gzip');
  }

  async removeBackup(id: string) {
    const path = await this.backupPath(id);
    await rm(path);
    await rm(`${path}.json`, { force: true });
  }
}
