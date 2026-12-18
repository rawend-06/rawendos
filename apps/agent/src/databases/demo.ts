import { mkdir, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { ContainerInfo, DbInfo, DbTable, QueryInput, QueryResult } from '@rawendos/shared';
import { exists, HostingError } from '../hosting/files';
import { Databases } from './service';
import { sqliteQuery, sqliteTables } from './sqlite';

const NAME = /^[a-z][a-z0-9_]{0,30}$/;

const SEED = `
CREATE TABLE klanten (id INTEGER PRIMARY KEY, naam TEXT NOT NULL, stad TEXT, sinds TEXT);
INSERT INTO klanten (naam, stad, sinds) VALUES ('Emma Peeters','Gent','2025-02-11'),('Noah Janssens','Antwerpen','2025-05-30'),('Olivia Maes','Leuven',NULL),('Liam Jacobs','Brugge','2026-01-08');
CREATE TABLE bestellingen (id INTEGER PRIMARY KEY, klant_id INTEGER REFERENCES klanten(id), product TEXT, bedrag REAL, datum TEXT);
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 800)
INSERT INTO bestellingen (klant_id, product, bedrag, datum) SELECT 1 + i % 4, CASE i % 3 WHEN 0 THEN 'Koffie' WHEN 1 THEN 'Thee' ELSE 'Taart' END, round(2.5 + (i * 37 % 400) / 10.0, 2), date('2026-01-01', '+' || (i % 340) || ' days') FROM n;
CREATE VIEW omzet_per_klant AS SELECT k.naam, count(*) AS aantal, round(sum(b.bedrag), 2) AS totaal FROM klanten k JOIN bestellingen b ON b.klant_id = k.id GROUP BY k.id;
`;

/** NAGEBOOTSTE databaseservers: elke "database" is een SQLite-bestand in .demo. Query's worden wel echt uitgevoerd. */
export class DemoDatabases extends Databases {
  private dir(c: ContainerInfo) {
    return join(this.deps.dataDir, 'demo-databases', c.name);
  }

  private async file(server: string, db: string) {
    const path = join(this.dir(await this.container(server)), `${db}.sqlite`);
    if (!NAME.test(db) || !(await exists(path))) throw new HostingError('Deze database bestaat niet.', 404, 'not_found');
    return path;
  }

  protected override async serverDatabases(c: ContainerInfo): Promise<DbInfo[]> {
    const dir = this.dir(c);
    await mkdir(dir, { recursive: true });
    if (!(await exists(join(dir, 'winkel.sqlite')))) await sqliteQuery(join(dir, 'winkel.sqlite'), SEED, { write: true, limit: 1 });
    const names = (await readdir(dir)).filter((f) => f.endsWith('.sqlite')).sort();
    return Promise.all(names.map(async (f) => ({ name: f.replace('.sqlite', ''), size: (await stat(join(dir, f))).size })));
  }

  override async tables(server: string, db: string): Promise<DbTable[]> {
    return server === 'sqlite' ? super.tables(server, db) : sqliteTables(await this.file(server, db));
  }

  override async query(q: QueryInput): Promise<QueryResult> {
    return q.server === 'sqlite' ? super.query(q) : sqliteQuery(await this.file(q.server, q.database), q.sql, { write: q.write, limit: q.limit });
  }

  protected override async createOn(c: ContainerInfo, name: string) {
    const path = join(this.dir(c), `${name}.sqlite`);
    if (await exists(path)) throw new HostingError('Er bestaat al een database met deze naam.', 409, 'exists');
    await sqliteQuery(path, 'PRAGMA user_version = 1; CREATE TABLE voorbeeld (id INTEGER PRIMARY KEY, tekst TEXT);', { write: true, limit: 1 });
  }

  protected override async dump(c: ContainerInfo, db: string, target: string) {
    await this.copySqlite(await this.file(c.name, db), target);
  }
}
