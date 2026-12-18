import { execFile, spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { createGzip } from 'node:zlib';
import { readOnlyProblem, returnsRows, type ContainerInfo, type DbInfo, type DbTable, type QueryResult } from '@rawendos/shared';
import { HostingError } from '../hosting/files';
import { engineOfImage, envOf, parseCsv, parseTsv, PG_NULL } from './parse';

const run = promisify(execFile);
const MAX_OUTPUT = 24 * 1024 * 1024;

interface Access {
  container: string;
  engine: 'postgres' | 'mysql';
  user: string;
  password: string;
  /** mariadb of mysql, naargelang het image. */
  client: string;
}

interface ExecResult {
  code: number | null;
  out: string;
  err: string;
  cut: boolean;
}

/** psql leest een naam met = of :// als een volledig adres; zulke namen laten we niet toe. */
function plainName(db: string) {
  if (/=|:\/\//.test(db)) throw new HostingError('Deze databasenaam wordt niet ondersteund.', 400, 'bad_name');
  return db;
}

/** Databases in Docker: we gebruiken de programma's in de container zelf (psql, mariadb), dus er hoeft niets open te staan. */
export class DockerDatabases {
  private async access(c: ContainerInfo): Promise<Access> {
    const engine = engineOfImage(c.image);
    if (!engine) throw new HostingError('Deze container is geen database.', 404, 'not_found');
    const { stdout } = await run('docker', ['inspect', '-f', '{{json .Config.Env}}', c.name], { timeout: 10_000 });
    const env = envOf(stdout);
    if (engine === 'postgres') return { container: c.name, engine, user: env.POSTGRES_USER || 'postgres', password: '', client: 'psql' };
    const root = env.MARIADB_ROOT_PASSWORD ?? env.MYSQL_ROOT_PASSWORD;
    const own = env.MARIADB_USER ?? env.MYSQL_USER;
    const maria = /mariadb/i.test(c.image);
    if (root === undefined && !own) throw new HostingError('Het wachtwoord van deze database is niet te vinden in de instellingen van de container.', 409, 'no_password');
    return { container: c.name, engine, user: root !== undefined ? 'root' : own!, password: root ?? env.MARIADB_PASSWORD ?? env.MYSQL_PASSWORD ?? '', client: maria ? 'mariadb' : 'mysql' };
  }

  /** Voert een programma uit in de container. Wachtwoorden gaan via de omgeving, nooit zichtbaar in de opdrachtregel. */
  private exec(a: Access, args: string[], opts: { stdin?: string; env?: Record<string, string>; timeout?: number } = {}): Promise<ExecResult> {
    const extra = { ...(a.engine === 'mysql' ? { MYSQL_PWD: a.password } : {}), ...opts.env };
    return new Promise((done, fail) => {
      const child = spawn('docker', ['exec', '-i', ...Object.keys(extra).flatMap((k) => ['-e', k]), a.container, ...args], { env: { ...process.env, ...extra } });
      const out: Buffer[] = [];
      let size = 0;
      let err = '';
      let cut = false;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, opts.timeout ?? 45_000);
      child.stdout.on('data', (d: Buffer) => {
        if (cut) return;
        size += d.length;
        out.push(d);
        if (size > MAX_OUTPUT) {
          cut = true;
          child.kill('SIGKILL');
        }
      });
      child.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-4000)));
      child.on('error', (e) => {
        clearTimeout(timer);
        fail(new HostingError(`Docker kon niet starten: ${e.message}`, 503, 'docker_offline'));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (timedOut) return fail(new HostingError('De query duurde te lang en is gestopt.', 408, 'timeout'));
        done({ code, out: Buffer.concat(out).toString('utf8'), err, cut });
      });
      child.stdin.on('error', () => {});
      child.stdin.end(opts.stdin ?? '');
    });
  }

  private fail(r: ExecResult): never {
    throw new HostingError(r.err.trim().split('\n').slice(0, 6).join('\n') || 'De database gaf een fout.', 400, 'sql_error');
  }

  private async psql(a: Access, rawDb: string, args: string[], opts: { stdin?: string; readOnly?: boolean } = {}) {
    const db = plainName(rawDb);
    // Eerst -X: geen eigen instellingen van psql laden. Een query stopt vanzelf na 30 seconden.
    const env = { PGOPTIONS: `-c statement_timeout=30000${opts.readOnly ? ' -c default_transaction_read_only=on' : ''}`, PGCLIENTENCODING: 'UTF8' };
    const r = await this.exec(a, ['psql', '-X', '-U', a.user, '-d', db, '-v', 'ON_ERROR_STOP=1', '--csv', '-P', `null=${PG_NULL}`, ...args], { env, stdin: opts.stdin });
    if (r.code !== 0 && !r.cut) this.fail(r);
    return r;
  }

  private async mysql(a: Access, db: string | null, sql: string, readOnly: boolean) {
    // binary-mode zet opdrachten als \! (een shell starten) uit.
    const args = [a.client, '-u', a.user, '--batch', '--binary-mode', '--default-character-set=utf8mb4', ...(readOnly ? ['--init-command=SET SESSION TRANSACTION READ ONLY'] : []), ...(db ? [`--database=${db}`] : [])];
    const r = await this.exec(a, args, { stdin: `SET SESSION ${a.client === 'mariadb' ? 'max_statement_time=30' : 'max_execution_time=30000'};\n${sql}` });
    if (r.code !== 0 && !r.cut) this.fail(r);
    return r;
  }

  async databases(c: ContainerInfo): Promise<DbInfo[]> {
    const a = await this.access(c);
    const size = (v: string | null | undefined) => (v === null || v === undefined || v === '' ? null : Number(v));
    if (a.engine === 'postgres') {
      const { out } = await this.psql(a, 'postgres', ['-c', 'SELECT datname, pg_database_size(datname) FROM pg_database WHERE NOT datistemplate AND datallowconn ORDER BY datname'], { readOnly: true });
      return parseCsv(out, 500).rows.map(([name, s]) => ({ name: name!, size: size(s) }));
    }
    const { out } = await this.mysql(a, null, "SELECT s.schema_name AS n, SUM(t.data_length + t.index_length) AS s FROM information_schema.schemata s LEFT JOIN information_schema.tables t ON t.table_schema = s.schema_name WHERE s.schema_name NOT IN ('information_schema','performance_schema','sys','mysql') GROUP BY s.schema_name ORDER BY n;", true);
    return parseTsv(out, 500).rows.map(([name, s]) => ({ name: name!, size: size(s) }));
  }

  async tables(c: ContainerInfo, db: string): Promise<DbTable[]> {
    const a = await this.access(c);
    const num = (v: string | null | undefined) => (v === null || v === undefined || Number(v) < 0 ? null : Number(v));
    if (a.engine === 'postgres') {
      const { out } = await this.psql(
        a,
        db,
        ['-c', "SELECT n.nspname, c.relname, c.relkind, CASE WHEN c.relkind IN ('r','p','m') THEN c.reltuples::bigint END, CASE WHEN c.relkind IN ('r','m') THEN pg_total_relation_size(c.oid) END FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r','p','v','m') AND n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema' ORDER BY n.nspname, c.relname"],
        { readOnly: true },
      );
      return parseCsv(out, 2000).rows.map(([schema, name, kind, rows, size]) => ({ schema: schema!, name: name!, kind: kind === 'v' || kind === 'm' ? 'view' : 'table', rows: num(rows), size: num(size) }));
    }
    const { out } = await this.mysql(a, db, 'SELECT table_name AS n, table_type AS t, table_rows AS r, data_length + index_length AS s FROM information_schema.tables WHERE table_schema = DATABASE() ORDER BY table_name;', true);
    return parseTsv(out, 2000).rows.map(([name, type, rows, size]) => ({ schema: null, name: name!, kind: type?.includes('VIEW') ? 'view' : 'table', rows: num(rows), size: num(size) }));
  }

  async query(c: ContainerInfo, db: string, sql: string, opts: { write: boolean; limit: number }): Promise<QueryResult> {
    if (!opts.write) {
      const problem = readOnlyProblem(sql);
      if (problem) throw new HostingError(problem, 400, 'read_only');
    }
    const a = await this.access(c);
    const rows = returnsRows(sql);
    const started = performance.now();
    let result: { columns: string[]; rows: (string | null)[][]; truncated: boolean };
    let out: string;
    let cut: boolean;
    if (a.engine === 'postgres') {
      // Met -c gaat alles rechtstreeks naar de server; \-opdrachten van psql werken er niet tussen gewone SQL.
      if (sql.trimStart().startsWith('\\')) throw new HostingError('Opdrachten van psql (\\…) werken hier niet. Gebruik gewone SQL.', 400, 'bad_sql');
      ({ out, cut } = await this.psql(a, db, ['-c', sql], { readOnly: !opts.write }));
      result = rows ? parseCsv(out, opts.limit) : { columns: [], rows: [], truncated: false };
    } else {
      ({ out, cut } = await this.mysql(a, db, sql, !opts.write));
      result = rows ? parseTsv(out, opts.limit) : { columns: [], rows: [], truncated: false };
    }
    return { ...result, truncated: result.truncated || cut, ms: Math.round(performance.now() - started), message: rows ? null : out.trim().slice(0, 4000) || 'Uitgevoerd.' };
  }

  /** Nieuwe database met een eigen gebruiker. Naam en wachtwoord zijn vooraf gecontroleerd (alleen letters, cijfers en _). */
  async create(c: ContainerInfo, name: string, password: string) {
    const a = await this.access(c);
    if (!/^[a-z][a-z0-9_]{0,30}$/.test(name) || !/^[A-Za-z0-9]{16,64}$/.test(password)) throw new HostingError('Ongeldige naam.', 400, 'bad_name');
    if ((await this.databases(c)).some((d) => d.name === name)) throw new HostingError('Er bestaat al een database met deze naam.', 409, 'exists');
    if (a.engine === 'postgres') {
      // Via stdin, zodat het wachtwoord niet in de lijst met processen staat.
      await this.psql(a, 'postgres', ['-q', '-f', '-'], { stdin: `CREATE ROLE "${name}" LOGIN PASSWORD '${password}';\nCREATE DATABASE "${name}" OWNER "${name}";\nREVOKE CONNECT ON DATABASE "${name}" FROM PUBLIC;\n` });
      return;
    }
    await this.mysql(a, null, `CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4;\nCREATE USER '${name}'@'%' IDENTIFIED BY '${password}';\nGRANT ALL PRIVILEGES ON \`${name}\`.* TO '${name}'@'%';\n`, false);
  }

  /** Volledige kopie (pg_dump of mysqldump), meteen samengeperst naar schijf. */
  async dump(c: ContainerInfo, db: string, target: string) {
    const a = await this.access(c);
    plainName(db);
    const args = a.engine === 'postgres' ? ['pg_dump', '-U', a.user, '--clean', '--if-exists', `--dbname=${db}`] : [a.client === 'mariadb' ? 'mariadb-dump' : 'mysqldump', '-u', a.user, '--single-transaction', '--routines', '--databases', db];
    const child = spawn('docker', ['exec', ...(a.engine === 'mysql' ? ['-e', 'MYSQL_PWD'] : []), a.container, ...args], { env: { ...process.env, ...(a.engine === 'mysql' ? { MYSQL_PWD: a.password } : {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-4000)));
    const closed = new Promise<number | null>((done, fail) => {
      child.on('error', fail);
      child.on('close', done);
    });
    const [, code] = await Promise.all([pipeline(child.stdout, createGzip(), createWriteStream(target)), closed]);
    if (code !== 0) throw new HostingError(err.trim().split('\n').pop() || 'De backup mislukte.', 500, 'backup_failed');
  }
}
