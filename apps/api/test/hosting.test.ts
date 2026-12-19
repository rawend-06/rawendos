import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { SiteStore } from '../src/hosting/store';
import { UptimeMonitor } from '../src/hosting/monitor';

/** Nagemaakte agent: onthoudt wat de API vraagt en antwoordt zoals de echte. */
let agent: Server;
let calls: { method: string; path: string; body: string }[];
let app: FastifyInstance;
let built: Awaited<ReturnType<typeof buildApp>>;
let admin: string;
/** Antwoord van de agent op een route; null = gewoon gelukt. */
let routeAnswer: { status: number; data: unknown } | null;

const job = (site: string) => ({ id: '3f1c2a8e-1111-4c4c-9999-123456789abc', kind: 'deploy', site, state: 'running', startedAt: Date.now(), endedAt: null, lines: [], total: 0 });

beforeEach(async () => {
  calls = [];
  routeAnswer = null;
  agent = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString('latin1')));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x');
      calls.push({ method: req.method!, path: url.pathname, body });
      const send = (status: number, data: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(data));
      };
      if (req.headers.authorization !== 'Bearer test-token') return send(401, { error: 'unauthorized' });
      const m = /^\/v1\/sites\/([^/]+)(\/.*)?$/.exec(url.pathname);
      if (m && req.method === 'GET' && !m[2]) return send(404, { error: 'not_found', message: 'nog geen bestanden' });
      if (m?.[2] === '/route') return send(routeAnswer?.status ?? 200, routeAnswer?.data ?? { lines: [], port: null, external: false });
      if (m?.[2] === '/link') return send(200, { name: m[1], path: '/home/jan/app', kind: 'compose', framework: null, containers: [], size: 1, linked: true });
      if (m?.[2] === '/deploy') return send(200, job(m[1]!));
      if (m && req.method === 'DELETE') return send(200, { ...job(m[1]!), kind: 'delete' });
      if (url.pathname === '/v1/containers') return send(200, { source: 'demo', containers: [] });
      if (url.pathname.startsWith('/v1/jobs/')) return send(200, { ...job('x'), state: 'done' });
      send(404, { error: 'not_found', message: 'Niet gevonden.' });
    });
  });
  await new Promise<void>((r) => agent.listen(0, '127.0.0.1', r));
  const port = (agent.address() as AddressInfo).port;

  built = await buildApp({ env: 'test', dataDir: ':memory:', webDist: null, cookieSecure: false, agentUrl: `http://127.0.0.1:${port}`, agentToken: 'test-token' });
  app = built.app;
  const res = await app.inject({ method: 'POST', url: '/api/auth/setup', remoteAddress: '192.168.1.20', payload: { username: 'beheer', displayName: 'Beheer', password: 'een-sterk-wachtwoord' } });
  const raw = res.headers['set-cookie'];
  admin = String(Array.isArray(raw) ? raw[0] : raw).split(';')[0]!;
});

afterEach(async () => {
  await app.close();
  await new Promise((r) => agent.close(r));
});

const api = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url, payload: payload as never, headers: { cookie: admin, ...headers } });

describe('websites', () => {
  it('maakt een site, koppelt een domein en weigert dubbele domeinen', async () => {
    const created = await api('POST', '/api/sites', { name: 'Portfolio', domain: 'portfolio.duckdns.org' });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ name: 'portfolio', domain: 'portfolio.duckdns.org', status: 'unknown' });

    expect((await api('POST', '/api/sites', { name: 'portfolio' })).statusCode).toBe(409);
    expect((await api('POST', '/api/sites', { name: 'ander', domain: 'portfolio.duckdns.org' })).statusCode).toBe(409);
    expect((await api('POST', '/api/sites', { name: '../etc' })).statusCode).toBe(400);
    expect((await api('POST', '/api/sites', { name: 'x', domain: 'geen domein' })).statusCode).toBe(400);
  });

  it('zet onderhoud aan via de agent en bewaart het', async () => {
    await api('POST', '/api/sites', { name: 'blog', domain: 'blog.duckdns.org' });
    const res = await api('PATCH', '/api/sites/blog', { maintenance: true });
    expect(res.json()).toMatchObject({ maintenance: true, status: 'maintenance' });
    const route = calls.findLast((c) => c.path === '/v1/sites/blog/route');
    expect(JSON.parse(route!.body)).toMatchObject({ domain: 'blog.duckdns.org', mode: 'maintenance' });
  });

  it('koppelt het domein van een nieuwe site meteen, en maakt niets aan als dat mislukt', async () => {
    await api('POST', '/api/sites', { name: 'nieuw', domain: 'nieuw.duckdns.org' });
    expect(JSON.parse(calls.find((c) => c.path === '/v1/sites/nieuw/route')!.body)).toMatchObject({ domain: 'nieuw.duckdns.org', mode: 'serve' });

    routeAnswer = { status: 409, data: { error: 'caddy_blind', message: 'Caddy kan je websites niet zien.' } };
    const failed = await api('POST', '/api/sites', { name: 'mislukt', domain: 'mislukt.duckdns.org' });
    expect([failed.statusCode, failed.json().message]).toEqual([409, 'Caddy kan je websites niet zien.']);
    expect((await api('GET', '/api/sites')).json().map((s: { name: string }) => s.name)).toEqual(['nieuw']);
  });

  it('zegt bij koppelen waarom een domein niet lukte, en bewaart een gevonden poort', async () => {
    routeAnswer = { status: 400, data: { error: 'port_required', message: 'Kies een poort.' } };
    const linked = await api('POST', '/api/sites/link', { name: 'app', path: '/home/jan/app', domain: 'app.duckdns.org' });
    expect(linked.statusCode).toBe(201);
    expect(linked.json()).toMatchObject({ name: 'app', domain: null, notice: { level: 'error', text: expect.stringContaining('Kies een poort.') } });

    routeAnswer = { status: 200, data: { lines: [], port: 8090, external: false } };
    expect((await api('PATCH', '/api/sites/app', { domain: 'app.duckdns.org' })).json()).toMatchObject({ domain: 'app.duckdns.org', port: 8090 });
    routeAnswer = { status: 200, data: { lines: [], port: null, external: true } };
    expect((await api('PATCH', '/api/sites/app', { domain: 'eigen.duckdns.org' })).json()).toMatchObject({ port: 8090, notice: { level: 'info' } });
  });

  it('stuurt een upload door naar de agent', async () => {
    await api('POST', '/api/sites', { name: 'blog' });
    const zip = Buffer.from('PK\u0003\u0004 nep-zip', 'latin1');
    const res = await api('POST', '/api/sites/blog/deploy', zip, { 'content-type': 'application/zip' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ site: 'blog', state: 'running' });
    expect(calls.find((c) => c.path === '/v1/sites/blog/deploy')!.body).toContain('nep-zip');
  });

  it('verwijdert een site', async () => {
    await api('POST', '/api/sites', { name: 'oud' });
    expect((await api('DELETE', '/api/sites/oud?purge=1')).statusCode).toBe(200);
    expect((await api('GET', '/api/sites')).json()).toEqual([]);
  });
});

describe('alleen voor de beheerder', () => {
  it('weigert gewone gebruikers', async () => {
    const created = await api('POST', '/api/users', { username: 'gast', displayName: 'Gast', password: 'een-sterk-wachtwoord', role: 'user' });
    expect(created.statusCode).toBeLessThan(300);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '192.168.1.20', payload: { username: 'gast', password: 'een-sterk-wachtwoord' } });
    const raw = login.headers['set-cookie'];
    const user = String(Array.isArray(raw) ? raw[0] : raw).split(';')[0]!;
    for (const url of ['/api/sites', '/api/containers', '/api/projects']) {
      expect((await app.inject({ url, headers: { cookie: user } })).statusCode).toBe(403);
    }
  });
});

describe('bereikbaarheid', () => {
  it('meldt offline na 2 mislukte metingen en weer online na herstel', async () => {
    const store = new SiteStore(built.sqlite);
    const site = store.create({ name: 'shop', domain: 'shop.duckdns.org', port: null });
    let up = true;
    const monitor = new UptimeMonitor(store, built.notifications, () => ({ probe: async () => ({ ok: up, ms: up ? 50 : null }), demo: false }));
    const t0 = Date.now() - 10 * 60_000;
    await monitor.tick(t0);
    up = false;
    await monitor.tick(t0 + 60_000);
    await monitor.tick(t0 + 120_000);
    up = true;
    await monitor.tick(t0 + 180_000);

    const titles = built.sqlite.prepare('SELECT title FROM notifications ORDER BY id').all() as { title: string }[];
    expect(titles.map((t) => t.title)).toEqual(['shop is offline', 'shop is weer online']);
    expect(store.summary(site.id).h24).toBe(50);
    const { outages } = store.uptime(site.id, '24h');
    expect(outages).toEqual([{ from: t0 + 60_000, to: t0 + 180_000 }]);
  });
});
