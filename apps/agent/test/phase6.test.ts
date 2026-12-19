import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import { appCatalog, checkAppValues, cleanFileName, defaultPrintOptions, pageRangeSchema, readOnlyProblem, sheetCount, splitSql, toCsv } from '@rawendos/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppStore } from '../src/apps/service';
import { parseEnv, renderEnv, templates } from '../src/apps/templates';
import { DemoDatabases } from '../src/databases/demo';
import { engineOfImage, parseCsv, parseTsv, PG_NULL } from '../src/databases/parse';
import { isSqlite, sqliteQuery } from '../src/databases/sqlite';
import type { HostingConfig } from '../src/hosting/config';
import { DemoRuntime } from '../src/hosting/demo';
import { HostingService } from '../src/hosting/service';
import { DemoPrinter } from '../src/printer/demo';
import { hostOfUri, lpArgs, parseActiveJobs, parseAttributes, parseCompleted, parseOptions, parseQueues, parseQueueState, parseReasons, parseRequestId, parseSupplies } from '../src/printer/parse';
import { countPdfPages, textPdf } from '../src/printer/pdf';

let root: string;
let hosting: HostingService;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'rawendos-fase6-'));
  const config: HostingConfig = {
    sitesDir: join(root, 'sites'), homeDir: join(root, 'home'), dataDir: join(root, 'data'), caddyDir: join(root, 'caddy'), caddyInline: null, caddySitesRoot: '/srv/sites',
    upstreamHost: '172.17.0.1', caddyContainer: 'caddy', caddyfile: '/etc/caddy/Caddyfile', uid: null, gid: null, maxUpload: 1024 * 1024, keepBackups: 2,
  };
  hosting = new HostingService(config, new DemoRuntime());
  await hosting.init();
});
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

async function waitJob(id: string) {
  for (let i = 0; i < 300; i++) {
    const job = hosting.jobs.get(id)!;
    if (job.state !== 'running') return job;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('taak liep niet af');
}

describe('printer: uitvoer van CUPS', () => {
  it('leest wachtrijen en adressen', () => {
    expect(parseQueues('device for Brother: ipp://192.168.0.50/ipp/print\ndevice for PDF: cups-pdf:/\n', 'system default destination: Brother')).toEqual([
      { queue: 'Brother', uri: 'ipp://192.168.0.50/ipp/print', isDefault: true },
      { queue: 'PDF', uri: 'cups-pdf:/', isDefault: false },
    ]);
    expect(hostOfUri('ipp://BRW123.local:631/ipp/print')).toBe('brw123.local');
    expect(hostOfUri('dnssd://Brother._ipp._tcp.local/')).toBeNull();
    expect(hostOfUri('usb://Brother/HL')).toBeNull();
  });

  it('leest de staat en de opdrachten', () => {
    expect(parseQueueState('printer Brother is idle.  enabled since Mon').state).toBe('idle');
    expect(parseQueueState('printer Brother now printing Brother-12.  enabled since Mon')).toEqual({ state: 'printing', job: 'Brother-12' });
    expect(parseQueueState('printer Brother disabled since Mon -\n\tPaused').state).toBe('stopped');
    expect(parseActiveJobs('Brother-12   jan   1024   Mon\nBrother-13   jan   1024   Mon\n')).toEqual(['Brother-12', 'Brother-13']);
    expect([...parseCompleted('Brother-1 r 1 Mon\n\tAlerts: job-completed-successfully\nBrother-2 r 1 Mon\n\tAlerts: job-canceled-by-user\nBrother-3 r 1 Mon\n\tAlerts: aborted-by-system\n').values()]).toEqual(['done', 'canceled', 'failed']);
    expect(parseRequestId('request id is Mijn-Printer-7 (1 file(s))')).toBe('Mijn-Printer-7');
  });

  it('leest toner, drum en meldingen', () => {
    const attrs = parseAttributes(
      '        marker-colors (1setOf nameWithoutLanguage) = #000000,none\n        marker-levels (1setOf integer) = 45,-3\n        marker-names (1setOf nameWithoutLanguage) = Black Toner Cartridge,Drum Unit\n        marker-types (1setOf keyword) = toner-cartridge,opc\n',
    );
    expect(parseSupplies(attrs)).toEqual([
      { name: 'Toner zwart', kind: 'toner', color: '#1f2937', level: 45 },
      { name: 'Drum', kind: 'drum', color: null, level: null },
    ]);
    expect(parseReasons('none')).toEqual([]);
    expect(parseReasons('media-empty-error,toner-low-warning,toner-low').map((a) => a.level)).toEqual(['error', 'warning']);
  });

  it('leest de mogelijkheden van de printer', () => {
    const o = parseOptions('PageSize/Media Size: *A4 A5 Custom.WIDTHxHEIGHT\nInputSlot/Media Source: *Auto Tray1 Manual\nDuplex/Duplex: *None DuplexNoTumble DuplexTumble\nColorModel/Output Mode: *Gray RGB\n');
    expect(o).toEqual({ papers: ['A4', 'A5'], trays: [{ id: 'Auto', label: 'Automatisch' }, { id: 'Tray1', label: 'Lade 1' }, { id: 'Manual', label: 'Handmatige invoer' }], duplex: true, color: true });
  });

  it('bouwt veilige argumenten voor lp', () => {
    const args = lpArgs('Brother', '/tmp/x.pdf', 'fact"uur; rm -rf', { ...defaultPrintOptions, copies: 2, pages: '1-3', sides: 'long', perSheet: 2, color: false });
    expect(args.slice(0, 6)).toEqual(['-d', 'Brother', '-n', '2', '-t', 'factuur rm -rf']);
    expect(args).toEqual(expect.arrayContaining(['1-3', 'sides=two-sided-long-edge', 'number-up=2', 'print-color-mode=monochrome']));
    expect(args.slice(-2)).toEqual(['--', '/tmp/x.pdf']);
  });

  it('controleert paginareeksen en telt vellen', () => {
    expect(pageRangeSchema.parse('1 - 3, 5')).toBe('1-3,5');
    for (const bad of ['0', '5-2', 'a', '1;2']) expect(pageRangeSchema.safeParse(bad).success).toBe(false);
    expect(sheetCount(10, { pages: '1-5', perSheet: 2, sides: 'long', copies: 3 })).toBe(6);
  });
});

describe('printer: bestanden', () => {
  it('maakt een geldige pdf met meerdere bladzijden', () => {
    const pdf = textPdf('Titel (é)', Array.from({ length: 100 }, (_, i) => `Regel ${i} \\ €`));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(countPdfPages(pdf)).toBe(3);
    const text = pdf.toString('latin1');
    const xref = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(xref, xref + 4)).toBe('xref');
    expect(text).toContain('\\\\ \\200');
  });

  it('bewaart, zet om, drukt af en annuleert', async () => {
    const p = new DemoPrinter(join(root, 'data'));
    const f = await p.files.add('../nota.txt', Readable.from(['hallo\nwereld']));
    expect(f).toMatchObject({ name: 'nota.txt', kind: 'pdf', pages: 1 });
    const { spoolId } = await p.print(f.id, f.name, defaultPrintOptions);
    expect((await p.jobs([spoolId]))[0]!.state).toBe('queued');
    await p.cancel(spoolId);
    expect((await p.jobs([spoolId]))[0]!.state).toBe('canceled');
    await expect(p.cancel(spoolId)).rejects.toThrow('al klaar');
    await p.files.remove(f.id);
    await expect(p.files.stream(f.id)).rejects.toThrow('niet meer');
  });

  it('weigert verkeerde soorten en vreemde id’s', async () => {
    const { files } = new DemoPrinter(join(root, 'data'));
    await expect(files.add('virus.exe', Readable.from(['x']))).rejects.toThrow('.exe');
    await expect(files.add('nep.pdf', Readable.from(['<html>']))).rejects.toThrow('geen geldig');
    await expect(files.remove('../../x')).rejects.toThrow('Onbekend');
  });
});

describe('sql in de leesstand', () => {
  it('splitst zonder te struikelen over tekst en commentaar', () => {
    expect(splitSql("select ';' as a; -- x; y\nselect 2 /* ; */")).toEqual(["select ';' as a", 'select 2']);
    expect(splitSql("select 'it''s; ok'")).toHaveLength(1);
  });

  it.each(['SELECT * FROM a', "select ';'", 'WITH x AS (SELECT 1) SELECT * FROM x;', 'EXPLAIN SELECT 1', 'PRAGMA table_info(klanten)', '-- uitleg\nselect 1'])('laat %s toe', (sql) => expect(readOnlyProblem(sql)).toBeNull());

  it.each(['DELETE FROM a', 'SELECT 1; DROP TABLE a', 'update a set b=1', 'PRAGMA journal_mode=WAL', "SELECT 1 INTO OUTFILE '/x'", '/*!50000 DROP TABLE a */', '\\! ls', "select '\\'; drop table a; -- '", ''])('weigert %s', (sql) => expect(readOnlyProblem(sql)).not.toBeNull());
});

describe('databases', () => {
  it('leest de uitvoer van psql en mysql', () => {
    expect(parseCsv(`a,b\n1,"x, ""y""\nz"\n2,${PG_NULL}\n`, 10)).toEqual({ columns: ['a', 'b'], rows: [['1', 'x, "y"\nz'], ['2', null]], truncated: false });
    expect(parseCsv('a\n1\n2\n3\n', 2)).toEqual({ columns: ['a'], rows: [['1'], ['2']], truncated: true });
    expect(parseCsv('a\n1\n2\n', 2).truncated).toBe(false);
    expect(parseTsv('a\tb\nx\\ty\tNULL\n', 5)).toEqual({ columns: ['a', 'b'], rows: [['x\ty', null]], truncated: false });
    expect([engineOfImage('postgres:16'), engineOfImage('lscr.io/linuxserver/mariadb:latest'), engineOfImage('jellyfin/jellyfin')]).toEqual(['postgres', 'mysql', null]);
  });

  it('voert query’s uit, weigert wijzigen en maakt een backup', async () => {
    const db = new DemoDatabases({ runtime: hosting.runtime, jobs: hosting.jobs, dataDir: join(root, 'data'), roots: () => [join(root, 'home')] });
    const { servers } = await db.list();
    expect(servers.map((s) => [s.id, s.databases.map((d) => d.name)])).toEqual([['postgres', ['winkel']]]);
    expect((await db.tables('postgres', 'winkel')).find((t) => t.name === 'bestellingen')?.rows).toBe(800);

    const q = { server: 'postgres', database: 'winkel', write: false, limit: 500 };
    const all = await db.query({ ...q, sql: 'SELECT * FROM bestellingen' });
    expect([all.rows.length, all.truncated, all.columns[0]]).toEqual([500, true, 'id']);
    await expect(db.query({ ...q, sql: 'DELETE FROM klanten' })).rejects.toThrow('Wijzigen toestaan');
    // Ook als de eerste controle iets zou missen, blokkeert de database zelf.
    await expect(db.query({ ...q, sql: 'WITH x AS (SELECT 1) DELETE FROM klanten' })).rejects.toThrow(/readonly/i);
    expect((await db.query({ ...q, sql: "UPDATE klanten SET stad = 'Gent'", write: true })).message).toContain('4 rijen');
    await expect(db.query({ ...q, database: '../../x', sql: 'SELECT 1' })).rejects.toThrow('bestaat niet');

    const made = await db.create({ server: 'postgres', name: 'nieuw' });
    expect(made).toMatchObject({ user: 'nieuw', port: 5432 });
    expect(made.password).toMatch(/^[A-Za-z0-9]{24}$/);
    await expect(db.create({ server: 'postgres', name: 'nieuw' })).rejects.toThrow('al een database');

    const job = await waitJob((await db.backup('postgres', 'winkel')).id);
    expect(job.state).toBe('done');
    const [backup] = await db.backups();
    expect(backup).toMatchObject({ server: 'postgres', database: 'winkel' });
    const content = gunzipSync(await readFile(join(root, 'data', 'db-backups', backup!.id)));
    expect(content.subarray(0, 15).toString()).toBe('SQLite format 3');
    await db.removeBackup(backup!.id);
    expect(await db.backups()).toEqual([]);
    await expect(db.download('../sites.json')).rejects.toThrow('Onbekende');
  });

  it('opent enkel SQLite-bestanden uit de eigen lijst', async () => {
    const { mkdir, writeFile } = await import('node:fs/promises');
    const home = join(root, 'home');
    await mkdir(home, { recursive: true });
    await sqliteQuery(join(home, 'a.db'), 'CREATE TABLE t (x)', { write: true, limit: 1 });
    await writeFile(join(home, 'nep.db'), 'geen database');
    expect(await isSqlite(join(home, 'nep.db'))).toBe(false);
    const db = new DemoDatabases({ runtime: hosting.runtime, jobs: hosting.jobs, dataDir: join(root, 'data'), roots: () => [home] });
    expect((await db.list()).servers.find((s) => s.id === 'sqlite')?.databases.map((d) => d.name)).toEqual([join(home, 'a.db')]);
    expect((await db.tables('sqlite', join(home, 'a.db')))[0]).toMatchObject({ name: 't', rows: 0 });
    await expect(db.tables('sqlite', join(home, 'nep.db'))).rejects.toThrow('niet gevonden');
  });

  it('maakt csv zonder formules', () => {
    expect(toCsv(['a', 'b'], [['=1+1', '-5'], ['x;y', null]])).toBe("\ufeffa;b\r\n'=1+1;-5\r\n\"x;y\";\r\n");
  });
});

describe('apps-winkel', () => {
  it('heeft voor elke app een sjabloon dat alleen bekende waarden gebruikt', () => {
    const known = ['PORT', 'TZ', 'HOME_DIR', 'SITES_DIR', 'APP_DIR', 'PUID', 'PGID', 'BIND', 'URL', 'TRUSTED', 'DB_PASSWORD'];
    for (const app of appCatalog) {
      const { compose } = templates[app.id];
      const used = [...compose.matchAll(/\$\{([A-Z_]+)\}/g)].map((m) => m[1]!);
      expect(used.filter((u) => !known.includes(u) && !app.fields.some((f) => f.key === u)), app.id).toEqual([]);
      expect(compose, app.id).toContain(app.image);
    }
    expect(appCatalog).toHaveLength(12);
  });

  it('controleert waarden en schrijft een veilig .env-bestand', () => {
    const mc = appCatalog.find((a) => a.id === 'minecraft')!;
    expect(checkAppValues(mc, {})).toHaveProperty('error');
    expect(checkAppValues(mc, { EULA: 'true', EXTRA: 'x' })).toEqual({ values: { MEMORY: '2G', DIFFICULTY: 'normal', EULA: 'true' } });
    const pg = appCatalog.find((a) => a.id === 'postgresql')!;
    for (const bad of ['kort', "met'quote12", 'met$dollar12', 'met spatie 12', 'a\nB=1234567']) expect(checkAppValues(pg, { PASSWORD: bad }), bad).toHaveProperty('error');
    expect(parseEnv(renderEnv({ PASSWORD: 'Goed#Wacht=woord1' }))).toEqual({ PASSWORD: 'Goed#Wacht=woord1' });
    expect(() => renderEnv({ A: "x'" })).toThrow();
  });

  it('installeert, herkent, stopt en verwijdert', async () => {
    const store = new AppStore(hosting);
    const before = (await store.list()).apps;
    expect(before.find((a) => a.id === 'jellyfin')?.state).toBe('external');
    expect(before.find((a) => a.id === 'syncthing')?.state).toBe('none');

    await expect(store.install('mariadb', { port: 8096, domain: null, values: { PASSWORD: 'Test-wachtwoord1' } })).rejects.toThrow('jellyfin');
    const job = await waitJob((await store.install('mariadb', { port: 3307, domain: 'db.voorbeeld.be', values: { PASSWORD: 'Test-wachtwoord1' } })).id);
    expect(job.state, job.lines.at(-1)?.text).toBe('done');
    const env = await readFile(join(root, 'home', 'apps', 'app-mariadb', '.env'), 'utf8');
    expect(env).toContain("BIND='127.0.0.1'");
    expect((await store.list()).apps.find((a) => a.id === 'mariadb')).toMatchObject({ state: 'running', port: 3307, domain: 'db.voorbeeld.be' });
    expect((await hosting.runtime.containers()).find((c) => c.project === 'app-mariadb')).toMatchObject({ image: 'mariadb:11', ports: ['3307->3306/tcp'] });
    expect(await readFile(join(root, 'caddy', 'site-app-mariadb.caddy'), 'utf8')).toContain('reverse_proxy 172.17.0.1:3307');
    expect(await store.secrets('mariadb')).toEqual([{ label: 'Wachtwoord voor "root"', value: 'Test-wachtwoord1' }]);
    expect(await store.values('mariadb')).toEqual({ LAN: 'false' });

    await waitJob((await store.action('mariadb', 'stop')).id);
    expect((await store.list()).apps.find((a) => a.id === 'mariadb')?.state).toBe('stopped');
    await waitJob((await store.action('mariadb', 'update')).id);
    expect((await store.list()).apps.find((a) => a.id === 'mariadb')?.state).toBe('running');

    await waitJob((await store.remove('mariadb', false)).id);
    expect((await store.list()).apps.find((a) => a.id === 'mariadb')).toMatchObject({ state: 'none', hasData: true });
    await waitJob((await store.remove('mariadb', true)).id);
    expect((await store.list()).apps.find((a) => a.id === 'mariadb')).toMatchObject({ state: 'none', hasData: false });
    await expect(store.install('bestaat-niet', { port: 1, domain: null, values: {} })).rejects.toThrow('bestaat niet');
  }, 20_000);

  it('houdt het databasewachtwoord van Nextcloud gelijk bij opnieuw instellen', async () => {
    const store = new AppStore(hosting);
    const file = join(root, 'home', 'apps', 'app-nextcloud', '.env');
    const input = { port: 8082, domain: null, values: { ADMIN_PASSWORD: 'Test-wachtwoord1' } };
    await waitJob((await store.install('nextcloud', input)).id);
    const first = parseEnv(await readFile(file, 'utf8')).DB_PASSWORD;
    await waitJob((await store.remove('nextcloud', false)).id);
    await waitJob((await store.install('nextcloud', input)).id);
    expect(parseEnv(await readFile(file, 'utf8')).DB_PASSWORD).toBe(first);
  }, 20_000);
});

it('maakt bestandsnamen schoon', () => {
  expect(cleanFileName('C:\\map\\..\\foto<1>.jpg')).toBe('foto1.jpg');
  expect(cleanFileName('../../.env')).toBe('env');
  expect(cleanFileName(`${'a'.repeat(300)}.pdf`)).toHaveLength(180);
  expect(cleanFileName('factuur\u202efdp.exe')).toBe('factuurfdp.exe');
});
