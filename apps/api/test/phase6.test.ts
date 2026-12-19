import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { defaultPrintOptions, type PrinterStatus } from '@rawendos/shared';
import { buildApp } from '../src/app';
import { NotificationService } from '../src/notifications/service';
import { PrinterService } from '../src/printer/service';
import { parseRange } from '../src/share/routes';

let agent: Server;
let calls: { method: string; path: string; body: string }[];
let spool: string;
let built: Awaited<ReturnType<typeof buildApp>>;
let app: FastifyInstance;
let dir: string;
let admin: string;
let guest: string;
const PASSWORD = 'een-sterk-wachtwoord';
const FILE_ID = '11111111-1111-4111-8111-111111111111';

const status: PrinterStatus = {
  source: 'linux', available: true, reason: null, configured: true, queue: 'Brother', model: 'Brother', host: '192.168.0.50', state: 'idle', alerts: [], supplies: [], paper: 'ok', pageCount: 1,
  options: { papers: ['A4'], trays: [], duplex: true, color: false },
};
const cookieOf = (raw: unknown) => String(Array.isArray(raw) ? raw[0] : raw).split(';')[0]!;

beforeEach(async () => {
  calls = [];
  spool = 'queued';
  dir = await mkdtemp(join(tmpdir(), 'rawendos-delen-'));
  agent = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      const path = new URL(req.url!, 'http://x').pathname;
      calls.push({ method: req.method!, path, body });
      const answers: Record<string, unknown> = {
        'GET /v1/printer': status,
        'POST /v1/printer/files': { id: FILE_ID, name: 'nota.pdf', kind: 'pdf', pages: 3, size: 4 },
        [`POST /v1/printer/files/${FILE_ID}/print`]: { spoolId: 'Brother-1' },
        'POST /v1/printer/testpage': { spoolId: 'Brother-2' },
        'POST /v1/printer/jobs': [{ spoolId: 'Brother-1', state: spool }],
        'GET /v1/databases': { source: 'linux', servers: [{ id: 'postgres', engine: 'postgres', label: 'postgres:16', running: true, databases: [{ name: 'winkel', size: 1 }], error: null }] },
        'POST /v1/databases/query': { columns: ['a'], rows: [['1']], truncated: false, ms: 1, message: null },
        'GET /v1/apps': { source: 'linux', host: null, apps: [{ id: 'jellyfin', domain: 'film.voorbeeld.be', busy: false }] },
        'PUT /v1/apps/jellyfin': { id: FILE_ID, kind: 'install', site: 'app-jellyfin', state: 'done', startedAt: 1, endedAt: 2, lines: [], total: 0 },
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(answers[`${req.method} ${path}`] ?? { ok: true }));
    });
  });
  await new Promise<void>((r) => agent.listen(0, '127.0.0.1', r));
  built = await buildApp({ env: 'test', dataDir: ':memory:', webDist: null, cookieSecure: false, agentUrl: `http://127.0.0.1:${(agent.address() as AddressInfo).port}`, agentToken: 't', shareDir: dir, shareMaxFile: 100, shareQuota: 150 });
  app = built.app;
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', remoteAddress: '192.168.1.20', payload: { username: 'beheer', displayName: 'Beheer', password: PASSWORD } });
  admin = cookieOf(setup.headers['set-cookie']);
  await api('POST', '/api/users', { username: 'gast', displayName: 'Gast', password: PASSWORD, role: 'user' });
  guest = cookieOf((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'gast', password: PASSWORD } })).headers['set-cookie']);
});

afterEach(async () => {
  await app.close();
  await new Promise((r) => agent.close(r));
  await rm(dir, { recursive: true, force: true });
});

const api = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown, cookie = admin) => app.inject({ method, url, payload: payload as never, headers: { cookie } });
const confirm = () => api('POST', '/api/auth/confirm', { password: PASSWORD });
const upload = (name: string, content: string, cookie = admin, url = '/api/shares') =>
  app.inject({ method: 'POST', url: `${url}?name=${encodeURIComponent(name)}`, payload: Buffer.from(content), headers: { cookie, 'content-type': 'application/octet-stream' } });
const open = (url: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, headers });

describe('klembord', () => {
  it('bewaart, wist één en wist alles, per gebruiker', async () => {
    const a = (await api('POST', '/api/clips', { text: 'een' })).json();
    await api('POST', '/api/clips', { text: 'twee' });
    await api('DELETE', `/api/clips/${a.id}`, undefined, guest);
    expect((await api('GET', '/api/clips')).json()).toHaveLength(2);
    await api('DELETE', `/api/clips/${a.id}`);
    expect((await api('GET', '/api/clips')).json().map((c: { text: string }) => c.text)).toEqual(['twee']);
    await api('DELETE', '/api/clips');
    expect((await api('GET', '/api/clips')).json()).toEqual([]);
  });
});

describe('bestanden delen', () => {
  it('deelt met een link, telt bezoeken en stopt of vernieuwt de link', async () => {
    const f = (await upload('../vakantie.txt', 'hallo')).json();
    expect(f).toMatchObject({ name: 'vakantie.txt', type: 'text/plain; charset=utf-8', size: 5, views: 0, stopped: false });
    const link = `/api/public/share/${f.token}`;
    expect((await open(link)).json()).toMatchObject({ name: 'vakantie.txt', sharedBy: 'Beheer' });
    await api('GET', link); // eigen bezoek telt niet
    const down = await open(`${link}/file`);
    expect(down.body).toBe('hallo');
    expect(down.headers['content-disposition']).toContain('attachment');
    expect((await api('GET', '/api/shares')).json().files[0]).toMatchObject({ views: 1, downloads: 1 });

    await api('PATCH', `/api/shares/${f.id}`, { stopped: true });
    expect((await open(link)).statusCode).toBe(404);
    expect((await open(`${link}/file`)).statusCode).toBe(404);
    expect((await api('PATCH', `/api/shares/${f.id}`, { expires: '1d' })).json().stopped).toBe(false);
    expect((await open(link)).statusCode).toBe(200);

    const renewed = (await api('POST', `/api/shares/${f.id}/renew`)).json();
    expect(renewed).toMatchObject({ views: 0, downloads: 0 });
    expect((await open(link)).statusCode).toBe(404);
    expect((await open(`/api/public/share/${renewed.token}`)).statusCode).toBe(200);

    built.sqlite.prepare('UPDATE shares SET expires_at = 1').run();
    expect((await open(`/api/public/share/${renewed.token}`)).statusCode).toBe(404);
  });

  it('hernoemt met behoud van de extensie en wist ook de inhoud', async () => {
    const f = (await upload('a.pdf', '%PDF')).json();
    expect((await api('PATCH', `/api/shares/${f.id}`, { name: 'factuur' })).json().name).toBe('factuur.pdf');
    for (const [m, u] of [['GET', `/api/shares/${f.id}/file`], ['PATCH', `/api/shares/${f.id}`], ['DELETE', `/api/shares/${f.id}`]] as const) expect((await api(m, u, m === 'PATCH' ? {} : undefined, guest)).statusCode).toBe(404);
    expect(await readdir(dir)).toEqual([f.id]);
    await api('DELETE', `/api/shares/${f.id}`);
    expect(await readdir(dir)).toEqual([]);
  });

  it('toont gevaarlijke soorten nooit in de browser', async () => {
    const f = (await upload('x.html', '<script>1</script>')).json();
    const res = await open(`/api/public/share/${f.token}/file?inline=1`);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['content-disposition']).toContain('attachment');
    expect(res.headers['content-security-policy']).toContain('sandbox');
  });

  it('bewaakt de grootte en de totale ruimte', async () => {
    expect((await upload('groot.txt', 'x'.repeat(101))).statusCode).toBe(413);
    expect((await upload('a.txt', 'x'.repeat(90))).statusCode).toBe(200);
    const full = await upload('b.txt', 'x'.repeat(90));
    expect([full.statusCode, full.json().message]).toEqual([413, expect.stringContaining('ruimte')]);
    expect((await upload('leeg.txt', '')).statusCode).toBe(400);
    expect(await readdir(dir)).toHaveLength(1);
  });

  it('geeft stukken van een bestand (video op iPhone)', async () => {
    const f = (await upload('film.mp4', '0123456789')).json();
    const res = await open(`/api/public/share/${f.token}/file?inline=1`, { range: 'bytes=2-4' });
    expect([res.statusCode, res.body, res.headers['content-range']]).toEqual([206, '234', 'bytes 2-4/10']);
    expect((await open(`/api/public/share/${f.token}/file`, { range: 'bytes=20-' })).statusCode).toBe(416);
    expect(parseRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
    expect(parseRange('bytes=-', 10)).toBeNull();
  });

  it('ruimt enkel oude wezen op', async () => {
    const f = (await upload('a.txt', 'x')).json();
    const orphan = '22222222-2222-4222-8222-222222222222';
    const busy = '33333333-3333-4333-8333-333333333333.bezig';
    for (const n of [orphan, busy]) await writeFile(join(dir, n), 'x');
    await utimes(join(dir, orphan), 1, 1);
    await built.shares.sweep();
    expect((await readdir(dir)).sort()).toEqual([f.id, busy].sort());
  });
});

describe('iPhone-opdracht', () => {
  const form = (parts: { name: string; filename?: string; value: string }[]) => {
    const b = 'XyZ';
    return {
      type: `multipart/form-data; boundary=${b}`,
      body: parts.map((p) => `--${b}\r\nContent-Disposition: form-data; name="${p.name}"${p.filename ? `; filename="${p.filename}"\r\nContent-Type: image/jpeg` : ''}\r\n\r\n${p.value}\r\n`).join('') + `--${b}--\r\n`,
    };
  };
  const drop = (key: string, f: ReturnType<typeof form>) => app.inject({ method: 'POST', url: '/api/public/drop', headers: { authorization: `Bearer ${key}`, 'content-type': f.type, host: 'rawendos.example' }, payload: f.body });

  it('neemt foto’s en tekst aan met een deelsleutel, en niets zonder', async () => {
    const { key, id } = (await api('POST', '/api/share-keys', { name: 'iPhone' }, guest)).json();
    const photos = form([{ name: 'bestand', filename: 'IMG_1.jpg', value: 'aaa' }, { name: 'bestand', filename: 'IMG_2.jpg', value: 'bbb' }]);
    const res = await drop(key, photos);
    expect(res.statusCode).toBe(201);
    expect(res.json().url.split('\n')).toEqual([expect.stringMatching(/^http:\/\/rawendos\.example\/d\/[\w-]{20,}$/), expect.any(String)]);
    expect((await api('GET', '/api/shares', undefined, guest)).json().files).toHaveLength(2);
    expect((await api('GET', '/api/shares')).json().files).toHaveLength(0);

    expect((await drop(key, form([{ name: 'tekst', value: 'hallo van iPhone' }]))).json().ok).toBe(true);
    expect((await api('GET', '/api/clips', undefined, guest)).json()[0].text).toBe('hallo van iPhone');

    const keys = (await api('GET', '/api/share-keys', undefined, guest)).json();
    expect(keys[0].lastUsedAt).toBeTypeOf('number');
    expect(JSON.stringify(keys)).not.toContain(key);
    // De sleutel kan enkel toevoegen.
    expect((await app.inject({ method: 'GET', url: '/api/shares', headers: { authorization: `Bearer ${key}` } })).statusCode).toBe(401);

    expect((await drop('rwd_verkeerdeverkeerdeverkeerde', photos)).statusCode).toBe(401);
    await api('DELETE', `/api/share-keys/${id}`, undefined, guest);
    expect((await drop(key, photos)).statusCode).toBe(401);
  });
});

describe('printer', () => {
  it('laat iedereen afdrukken, maar alleen de beheerder instellen', async () => {
    expect((await api('GET', '/api/printer', undefined, guest)).statusCode).toBe(200);
    for (const [m, u] of [['GET', '/api/printer/known'], ['PUT', '/api/printer'], ['POST', '/api/printer/test'], ['POST', '/api/printer/restart']] as const) expect((await api(m, u, m === 'GET' ? undefined : {}, guest)).statusCode, u).toBe(403);
    expect((await api('POST', '/api/printer/restart')).json().error).toBe('confirm_required');
    await confirm();
    expect((await api('POST', '/api/printer/restart')).statusCode).toBe(200);
  });

  it('houdt wachtrij en geschiedenis bij', async () => {
    const f = (await upload('nota.pdf', '%PDF', guest, '/api/printer/files')).json();
    expect((await api('POST', '/api/printer/jobs', { fileId: f.id, options: defaultPrintOptions })).statusCode).toBe(404); // niet je eigen bestand
    expect((await api('POST', '/api/printer/jobs', { fileId: f.id, options: { copies: 1000 } }, guest)).statusCode).toBe(400);
    const job = (await api('POST', '/api/printer/jobs', { fileId: f.id, options: { copies: 2, pages: '1-2' } }, guest)).json();
    expect(job).toMatchObject({ name: 'nota.pdf', state: 'queued', pages: 3, canReprint: false, user: null });
    expect((await api('GET', '/api/printer/jobs')).json()[0]).toMatchObject({ id: job.id, user: 'Gast' });

    spool = 'failed';
    await built.printer.refreshJobs();
    expect((await api('GET', '/api/printer/jobs', undefined, guest)).json()[0]).toMatchObject({ state: 'failed', canReprint: true });
    expect((await api('GET', '/api/notifications', undefined, guest)).json().items[0].title).toBe('Afdrukken van nota.pdf mislukt');
    expect((await api('POST', `/api/printer/jobs/${job.id}/reprint`)).statusCode).toBe(404);
    const again = (await api('POST', `/api/printer/jobs/${job.id}/reprint`, undefined, guest)).json();
    expect(again.options.copies).toBe(2);
    expect((await api('DELETE', `/api/printer/jobs/${again.id}`)).json().state).toBe('canceled'); // beheerder mag alles annuleren
    expect((await api('DELETE', `/api/printer/jobs/${again.id}`)).statusCode).toBe(409);

    await api('DELETE', '/api/printer/jobs', undefined, guest);
    expect((await api('GET', '/api/printer/jobs', undefined, guest)).json()).toEqual([]);
    await built.printer.cleanup(Date.now() + 10 * 86_400_000);
    expect(calls.some((c) => c.method === 'DELETE' && c.path === `/v1/printer/files/${FILE_ID}`)).toBe(true);
  });

  it('drukt een gedeeld bestand af', async () => {
    const s = (await upload('a.pdf', '%PDF', guest)).json();
    expect((await api('POST', `/api/printer/files/from-share/${s.id}`)).statusCode).toBe(404);
    expect((await api('POST', `/api/printer/files/from-share/${s.id}`, undefined, guest)).json().id).toBe(FILE_ID);
    expect(calls.find((c) => c.path === '/v1/printer/files')?.body).toBe('%PDF');
  });

  it('laat iedereen scannen, altijd met de eigen bladen', async () => {
    const guestId = (built.sqlite.prepare("SELECT id FROM users WHERE username = 'gast'").get() as { id: number }).id;
    expect((await app.inject({ method: 'GET', url: '/api/printer/scan' })).statusCode).toBe(401);
    expect((await api('POST', '/api/printer/scan', { source: 'lade' }, guest)).statusCode).toBe(400);
    expect((await api('POST', '/api/printer/scan', {}, guest)).statusCode).toBe(200);
    expect(JSON.parse(calls.at(-1)!.body)).toEqual({ source: 'glass', color: true, dpi: 300 });
    await api('POST', '/api/printer/scan/stop', undefined, guest);
    await api('DELETE', `/api/printer/scan/pages/${FILE_ID}`, undefined, guest);
    expect((await api('GET', '/api/printer/scan/pages/..%2Finfo.json', undefined, guest)).statusCode).toBe(400);
    const page = await api('GET', `/api/printer/scan/pages/${FILE_ID}`, undefined, guest);
    expect(page.headers).toMatchObject({ 'content-type': 'image/jpeg', 'x-content-type-options': 'nosniff' });
    expect(page.headers['content-security-policy']).toContain('sandbox');

    expect((await api('GET', '/api/printer/scan/pdf', undefined, guest)).statusCode).toBe(400);
    const pdf = await api('GET', '/api/printer/scan/pdf?name=..%2FKeuring%20auto.pdf', undefined, guest);
    expect(pdf.headers['content-disposition']).toContain("''Keuring%20auto.pdf");
    const shared = (await api('POST', '/api/printer/scan/share', { name: 'Keuring' }, guest)).json();
    expect(shared).toMatchObject({ name: 'Keuring.pdf', type: 'application/pdf' });
    expect((await api('GET', '/api/shares', undefined, guest)).json().files).toHaveLength(1);
    expect((await api('GET', '/api/shares')).json().files).toHaveLength(0);
    expect((await api('POST', '/api/printer/scan/print', { name: 'Keuring' }, guest)).json().id).toBe(FILE_ID);
    // Het nummer komt altijd van wie aangemeld is.
    const scans = calls.filter((c) => c.path.startsWith('/v1/scans/'));
    expect(scans.length).toBeGreaterThan(5);
    expect(scans.every((c) => c.path.split('/')[3] === String(guestId))).toBe(true);
  });

  it('meldt problemen één keer aan de beheerder', async () => {
    const bad: PrinterStatus = { ...status, alerts: [{ level: 'error', text: 'Het papier is op.' }], supplies: [{ name: 'Drum', kind: 'drum', color: null, level: 5 }] };
    built.printer.checkStatus(bad);
    built.printer.checkStatus(bad);
    const titles = (await api('GET', '/api/notifications')).json().items.map((n: { title: string }) => n.title);
    expect(titles.sort()).toEqual(['Printer: Drum is bijna op', 'Printer: Het papier is op']);
    expect((await api('GET', '/api/notifications', undefined, guest)).json().items).toEqual([]);
  });

  it('meldt lege toner maar één keer, tot er een nieuwe in zit', async () => {
    const t0 = Date.now();
    const DAY = 86_400_000;
    const toner = (level: number | null, text?: string, state: PrinterStatus['state'] = 'idle'): PrinterStatus => ({
      ...status,
      state,
      alerts: text ? [{ level: 'warning', text }] : [],
      supplies: [{ name: 'Zwarte toner', kind: 'toner', color: null, level }],
    });
    const count = () => (built.sqlite.prepare("SELECT COUNT(*) AS n FROM notifications WHERE title LIKE '%toner%'").get() as { n: number }).n;
    const check = (s: PrinterStatus, days: number) => {
      built.printer.checkStatus(s, t0 + days * DAY);
      built.notifications.markAllRead(1);
    };

    check(toner(9), 0);
    check(toner(8, 'De toner is bijna op.'), 1); // zelfde probleem, andere woorden
    check(toner(null), 2); // slaapt: geen stand
    check(toner(8), 2.1);
    check(toner(0, 'De printer antwoordt niet. Staat hij aan?', 'offline'), 3);
    check(toner(0, 'De toner is op.'), 4);
    check(toner(12), 5); // even geschud
    check(toner(7), 6);
    expect(count()).toBe(1);

    // RawendOS herstart: alles uit het geheugen is weg.
    new PrinterService(built.sqlite, null, new NotificationService(built.sqlite, () => [1])).checkStatus(toner(6), t0 + 7 * DAY);
    expect(count()).toBe(1);

    check(toner(100), 8);
    check(toner(9), 200);
    expect(count()).toBe(2);
  });

  it('meldt papier dat opraakt één keer, en opnieuw als het later weer op is', () => {
    const t0 = Date.now();
    const paper = (hours: number, text?: string) => built.printer.checkStatus({ ...status, alerts: text ? [{ level: 'warning', text }] : [] }, t0 + hours * 3600_000);
    const count = () => (built.sqlite.prepare("SELECT COUNT(*) AS n FROM notifications WHERE title LIKE '%papier%'").get() as { n: number }).n;
    paper(0, 'Het papier is bijna op.');
    paper(1, 'Het papier is op.');
    expect(count()).toBe(1);
    paper(3);
    paper(100, 'Het papier is op.');
    expect(count()).toBe(2);
  });

  it('zeurt niet elke dag over een printer die uit staat', () => {
    const t0 = Date.now();
    const off: PrinterStatus = { ...status, state: 'offline', alerts: [{ level: 'error', text: 'De printer antwoordt niet. Staat hij aan?' }] };
    for (let day = 0; day < 5; day++) {
      built.printer.checkStatus(off, t0 + day * 86_400_000);
      built.printer.checkStatus(status, t0 + (day + 0.5) * 86_400_000);
      built.notifications.markAllRead(1);
    }
    expect((built.sqlite.prepare("SELECT COUNT(*) AS n FROM notifications WHERE title LIKE '%antwoordt niet%'").get() as { n: number }).n).toBe(1);
  });
});

describe('databases en apps', () => {
  it('zijn alleen voor de beheerder', async () => {
    for (const u of ['/api/databases', '/api/databases/backups', '/api/apps', '/api/apps/jellyfin/values']) expect((await api('GET', u, undefined, guest)).statusCode, u).toBe(403);
  });

  it('vraagt een wachtwoord om te wijzigen en exporteert alleen lezend', async () => {
    const q = { server: 'postgres', database: 'winkel', sql: 'SELECT 1' };
    expect((await api('POST', '/api/databases/query', q)).json().rows).toEqual([['1']]);
    expect((await api('POST', '/api/databases/query', { ...q, write: true })).json().error).toBe('confirm_required');
    const csv = await api('POST', '/api/databases/export', { ...q, write: true });
    expect(csv.body).toBe('\ufeffa\r\n1\r\n');
    expect(JSON.parse(calls.at(-1)!.body).write).toBe(false);
    await confirm();
    expect((await api('POST', '/api/databases/query', { ...q, write: true })).statusCode).toBe(200);
  });

  it('vindt gedeelde bestanden en databases bij het zoeken', async () => {
    await upload('winkellijst.txt', 'x');
    const kinds = async (cookie: string) => (await api('GET', '/api/search?q=winkel', undefined, cookie)).json().map((h: { kind: string }) => h.kind);
    expect(await kinds(admin)).toEqual(['share', 'database']);
    expect(await kinds(guest)).toEqual([]);
  });

  it('bewaakt domeinen tussen apps en websites', async () => {
    await api('GET', '/api/apps');
    const site = await api('POST', '/api/sites', { name: 'blog', domain: 'film.voorbeeld.be' });
    expect([site.statusCode, site.json().message]).toEqual([409, expect.stringContaining('Jellyfin')]);
    await api('POST', '/api/sites', { name: 'blog', domain: 'blog.voorbeeld.be' });
    const install = (domain: string | null) => api('PUT', '/api/apps/jellyfin', { port: 8096, domain });
    expect((await install('blog.voorbeeld.be')).statusCode).toBe(409);
    expect((await install('film.voorbeeld.be')).json().error).toBe('confirm_required');
    await confirm();
    expect((await install('film.voorbeeld.be')).statusCode).toBe(200);
    expect((await api('PUT', '/api/apps/postgresql', { port: 5432, values: { PASSWORD: "a'b" } })).statusCode).toBe(400);
    expect((await api('POST', '/api/sites', { name: 'app-jellyfin' })).statusCode).toBe(400);
  });
});
