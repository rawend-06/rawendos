import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';

/** Nagemaakte agent voor bestanden, terminal en onderhoud. */
let agent: Server;
let calls: { method: string; path: string; search: string; body: string }[];
let app: FastifyInstance;
let admin: string;
const PASSWORD = 'een-sterk-wachtwoord';

beforeEach(async () => {
  calls = [];
  agent = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x');
      calls.push({ method: req.method!, path: url.pathname, search: url.search, body });
      const send = (status: number, data: unknown, type = 'application/json') => {
        res.writeHead(status, { 'Content-Type': type });
        res.end(typeof data === 'string' ? data : JSON.stringify(data));
      };
      if (url.pathname === '/v1/files/download') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Content-Disposition': "attachment; filename*=UTF-8''x.svg" });
        return res.end('<svg onload="alert(1)"/>');
      }
      if (url.pathname === '/v1/terminal' && req.method === 'POST') return send(200, { id: '3f1c2a8e-1111-4c4c-9999-123456789abc', title: 'Server' });
      if (url.pathname === '/v1/files/list') return send(200, { path: url.searchParams.get('path'), entries: [] });
      if (url.pathname.startsWith('/v1/maintenance/')) return send(200, { id: 'job' });
      send(200, { ok: true });
    });
  });
  await new Promise<void>((r) => agent.listen(0, '127.0.0.1', r));
  const built = await buildApp({ env: 'test', dataDir: ':memory:', webDist: null, cookieSecure: false, agentUrl: `http://127.0.0.1:${(agent.address() as AddressInfo).port}`, agentToken: 't' });
  app = built.app;
  const res = await app.inject({ method: 'POST', url: '/api/auth/setup', remoteAddress: '192.168.1.20', payload: { username: 'beheer', displayName: 'Beheer', password: PASSWORD } });
  const raw = res.headers['set-cookie'];
  admin = String(Array.isArray(raw) ? raw[0] : raw).split(';')[0]!;
});

afterEach(async () => {
  await app.close();
  await new Promise((r) => agent.close(r));
});

const api = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, cookie = admin) => app.inject({ method, url, payload: payload as never, headers: { cookie } });

describe('bevestigen wie je bent', () => {
  it('terminal openen vraagt eerst je wachtwoord', async () => {
    const before = await api('POST', '/api/terminal/sessions', { target: { kind: 'host' } });
    expect(before.statusCode).toBe(403);
    expect(before.json().error).toBe('confirm_required');

    expect((await api('POST', '/api/auth/confirm', { password: 'fout-wachtwoord' })).statusCode).toBe(400);
    const ok = await api('POST', '/api/auth/confirm', { password: PASSWORD });
    expect(ok.json().confirmedUntil).toBeGreaterThan(Date.now());

    const after = await api('POST', '/api/terminal/sessions', { target: { kind: 'host' } });
    expect(after.statusCode).toBe(200);
    expect(calls.some((c) => c.path === '/v1/terminal' && c.method === 'POST')).toBe(true);
  });

  it('herstarten en prullenbak leegmaken vragen ook een bevestiging, opruimen niet', async () => {
    expect((await api('POST', '/api/system/maintenance/reboot')).json().error).toBe('confirm_required');
    expect((await api('DELETE', '/api/trash')).json().error).toBe('confirm_required');
    expect((await api('POST', '/api/system/maintenance/cleanup')).statusCode).toBe(200);
  });

  it('weigert een onbekende containernaam', async () => {
    await api('POST', '/api/auth/confirm', { password: PASSWORD });
    expect((await api('POST', '/api/terminal/sessions', { target: { kind: 'container', container: 'a; rm -rf /' } })).statusCode).toBe(400);
  });
});

describe('bestanden', () => {
  it('geeft paden door en weigert foute namen', async () => {
    expect((await api('GET', '/api/files/list?path=/home/jan')).statusCode).toBe(200);
    expect(calls.at(-1)!.search).toContain('path=%2Fhome%2Fjan');
    expect((await api('GET', '/api/files/list?path=relatief')).statusCode).toBe(400);
    expect((await api('POST', '/api/files/create', { dir: '/home', name: 'a/b', kind: 'file' })).statusCode).toBe(400);
  });

  it('toont een svg nooit in de pagina zelf', async () => {
    const res = await api('GET', '/api/files/download?path=/home/x.svg&inline=1');
    expect(res.headers['content-disposition']).toMatch(/^attachment/);
    expect(res.headers['content-security-policy']).toContain('sandbox');
  });
});

describe('voorkeuren', () => {
  it('bewaart snelle commando\'s en controleert ze', async () => {
    const value = [{ id: 'a', label: 'Schijven', command: 'df -h' }];
    expect((await api('PUT', '/api/prefs/terminal.commands', { value })).statusCode).toBe(200);
    expect((await api('GET', '/api/prefs/terminal.commands')).json()).toEqual({ value });
    expect((await api('PUT', '/api/prefs/terminal.fontSize', { value: 99 })).statusCode).toBe(400);
    expect((await api('GET', '/api/prefs/onbekend')).statusCode).toBe(400);
  });

  it('gewone gebruikers kunnen niet bij bestanden of terminal', async () => {
    await api('POST', '/api/users', { username: 'gast', displayName: 'Gast', password: PASSWORD, role: 'user' });
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '192.168.1.20', payload: { username: 'gast', password: PASSWORD } });
    const raw = login.headers['set-cookie'];
    const user = String(Array.isArray(raw) ? raw[0] : raw).split(';')[0]!;
    for (const url of ['/api/files/roots', '/api/terminal/sessions', '/api/trash', '/api/system/maintenance/health', '/api/prefs/terminal.commands']) {
      expect((await api('GET', url, undefined, user)).statusCode).toBe(403);
    }
  });
});
