import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { MetricsSnapshot } from '@rawendos/shared';
import { buildApp } from '../src/app';
import { periodRange, sameMoment } from '../src/network/service';

let agent: Server;
let calls: { method: string; path: string; search: string; body: string }[];
let hosts: { ip: string; mac: string; hostname: string | null; vendor: string | null }[];
let built: Awaited<ReturnType<typeof buildApp>>;
let app: FastifyInstance;
let admin: string;
const PASSWORD = 'een-sterk-wachtwoord';
const NOW = Date.parse('2026-12-16T12:30:00Z'); // woensdag 13:30 in Brussel

const firewall = {
  source: 'linux',
  available: true,
  reason: null,
  enabled: true,
  defaultIn: 'deny',
  defaultOut: 'allow',
  sshPorts: [22],
  rules: [
    { id: 'ssh', action: 'allow', direction: 'in', port: '22', proto: 'tcp', to: '22/tcp', from: 'any', comment: '', ipv6: true },
    { id: 'game', action: 'allow', direction: 'in', port: '25565', proto: 'tcp', to: '25565/tcp', from: 'any', comment: '', ipv6: true },
  ],
};

const cookieOf = (raw: unknown) => String(Array.isArray(raw) ? raw[0] : raw).split(';')[0]!;

beforeEach(async () => {
  calls = [];
  hosts = [
    { ip: '192.168.0.1', mac: '00:11:22:00:00:01', hostname: 'modem', vendor: null },
    { ip: '192.168.0.10', mac: '00:11:22:00:00:10', hostname: 'server', vendor: null },
  ];
  agent = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x');
      calls.push({ method: req.method!, path: url.pathname, search: url.search, body });
      const answers: Record<string, unknown> = {
        '/v1/network/info': { source: 'linux', publicIp: '1.2.3.4', localIp: '192.168.0.10', gateway: '192.168.0.1', iface: 'eth0', mac: null, linkSpeed: 1000, dns: [] },
        '/v1/network/scan': { source: 'linux', subnet: '192.168.0.0/24', hosts },
        '/v1/network/speedtest': { down: 400, up: 40, ping: 12 },
        '/v1/firewall': firewall,
        '/v1/energy/meter': { watts: 60 },
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(answers[url.pathname] ?? { ok: true }));
    });
  });
  await new Promise<void>((r) => agent.listen(0, '127.0.0.1', r));
  built = await buildApp({ env: 'test', dataDir: ':memory:', webDist: null, cookieSecure: false, agentUrl: `http://127.0.0.1:${(agent.address() as AddressInfo).port}`, agentToken: 't' });
  app = built.app;
  const res = await app.inject({ method: 'POST', url: '/api/auth/setup', remoteAddress: '192.168.1.20', payload: { username: 'beheer', displayName: 'Beheer', password: PASSWORD } });
  admin = cookieOf(res.headers['set-cookie']);
});

afterEach(async () => {
  await app.close();
  await new Promise((r) => agent.close(r));
});

const api = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown, cookie = admin) => app.inject({ method, url, payload: payload as never, headers: { cookie } });
const confirm = () => api('POST', '/api/auth/confirm', { password: PASSWORD });
const snapshot = (rx: number, tx: number, source: 'linux' | 'demo' = 'linux') =>
  ({ source, network: { interfaces: [{ name: 'eth0', rxTotal: rx, txTotal: tx }, { name: 'docker0', rxTotal: rx * 9, txTotal: tx * 9, virtual: true }] } }) as unknown as MetricsSnapshot;

describe('toegang', () => {
  it('is alleen voor de beheerder', async () => {
    await api('POST', '/api/users', { username: 'gast', displayName: 'Gast', password: PASSWORD, role: 'user' });
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'gast', password: PASSWORD } });
    const guest = cookieOf(login.headers['set-cookie']);
    for (const url of ['/api/network', '/api/devices', '/api/firewall', '/api/energy']) {
      expect((await api('GET', url, undefined, guest)).statusCode).toBe(403);
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
    }
  });
});

describe('netwerk', () => {
  it('telt verkeer per dag, zonder virtuele kaarten, ook na een herstart van de server', async () => {
    const net = built.network;
    net.countTraffic(snapshot(1000, 100));
    net.countTraffic(snapshot(5000, 300));
    net.countTraffic(snapshot(700, 50)); // teller begon opnieuw
    const o = await net.overview(NOW);
    expect(o.today).toEqual({ day: '2026-12-16', rx: 4700, tx: 250 });
    expect(o.month).toEqual({ rx: 4700, tx: 250 });
    expect(o.days).toHaveLength(30);
    net.countTraffic(snapshot(10, 1, 'demo'));
    expect((await net.overview(NOW)).today.rx).toBe(4700);
  });

  it('meldt één keer dat internet weg is en dat het terug is', async () => {
    const at = (i: number, internet: number | null) => built.network.recordPing({ t: NOW + i * 60_000, gateway: 1, internet, loss: internet === null ? 100 : 0 });
    at(0, 10);
    for (let i = 1; i <= 5; i++) at(i, null);
    at(6, 11);
    at(7, 11);
    const titles = (await api('GET', '/api/notifications')).json().items.map((n: { title: string }) => n.title);
    expect(titles).toEqual(['Internet is terug', 'Geen internet']);
  });

  it('doet een snelheidstest op de achtergrond en bewaart je abonnement', async () => {
    expect((await api('POST', '/api/network/speedtest')).json().running).toBe(true);
    await expect.poll(async () => (await api('GET', '/api/network/speedtest')).json().tests.length).toBe(1);
    expect((await api('PUT', '/api/network/settings', { provider: 'Telenet', down: 500, up: 40, domains: ['voorbeeld.be'] })).statusCode).toBe(200);
    expect((await api('PUT', '/api/network/settings', { down: -5 })).statusCode).toBe(400);
    const o = (await api('GET', '/api/network')).json();
    expect(o.settings).toMatchObject({ provider: 'Telenet', down: 500 });
    expect((await api('GET', '/api/network/domains')).json()).toEqual([{ domain: 'voorbeeld.be', site: null }]);
    expect((await api('GET', '/api/network/domains/check?domain=169.254.169.254')).statusCode).toBe(404);
  });
});

describe('toestellen', () => {
  it('meldt alleen toestellen die na de eerste scan bijkomen', async () => {
    const first = (await api('POST', '/api/devices/scan')).json();
    expect(first.devices).toHaveLength(2);
    expect(first.devices.map((d: { kind: string }) => d.kind)).toEqual(['router', 'server']);
    expect((await api('GET', '/api/notifications')).json().items).toHaveLength(0);

    hosts = [hosts[1]!, { ip: '192.168.0.33', mac: 'da:a1:19:00:00:33', hostname: 'iPhone', vendor: null }];
    await new Promise((r) => setTimeout(r, 5));
    const second = (await api('POST', '/api/devices/scan')).json();
    const phone = second.devices.find((d: { mac: string }) => d.mac === 'da:a1:19:00:00:33');
    expect(phone).toMatchObject({ isNew: true, kind: 'phone', online: true, randomMac: true });
    expect(second.devices.find((d: { hostname: string }) => d.hostname === 'modem').online).toBe(false);
    expect((await api('GET', '/api/notifications')).json().items[0].title).toBe('Nieuw toestel in je netwerk: iPhone');
    expect((await api('POST', '/api/devices/seen')).json().devices.some((d: { isNew: boolean }) => d.isNew)).toBe(false);
  });

  it('voegt toe, hernoemt, zoekt en zet aan', async () => {
    const mac = '00:1a:2b:3c:4d:5e';
    expect((await api('POST', '/api/devices', { mac: '00-1A-2B-3C-4D-5E', name: 'Gamepc' })).json()).toMatchObject({ mac, wol: true, online: false });
    expect((await api('POST', '/api/devices', { mac, name: 'Dubbel' })).statusCode).toBe(409);
    expect((await api('PATCH', `/api/devices/${mac}`, { name: 'Bureau' })).json().name).toBe('Bureau');
    expect((await api('GET', '/api/search?q=burea')).json()[0]).toMatchObject({ kind: 'device', title: 'Bureau' });
    expect((await api('POST', `/api/devices/${mac}/wake`)).statusCode).toBe(200);
    expect(calls.find((c) => c.path === '/v1/network/wake')!.body).toContain(mac);
    expect((await api('POST', '/api/devices/00:00:00:aa:aa:aa/wake')).statusCode).toBe(404);
    expect((await api('DELETE', `/api/devices/${mac}`)).statusCode).toBe(200);
  });
});

describe('firewall', () => {
  const rule = { action: 'allow', port: '8080', proto: 'tcp', from: 'any' };

  it('vraagt je wachtwoord voor elke wijziging', async () => {
    for (const [m, u, b] of [['PUT', '/api/firewall', { enabled: false }], ['POST', '/api/firewall/rules', rule], ['DELETE', '/api/firewall/rules?id=game', undefined]] as const) {
      expect((await api(m, u, b)).json().error).toBe('confirm_required');
    }
    await confirm();
    expect((await api('POST', '/api/firewall/rules', rule)).statusCode).toBe(200);
    expect((await api('POST', '/api/firewall/rules', { ...rule, from: 'x; reboot' })).statusCode).toBe(400);
  });

  it('waarschuwt voor je jezelf buitensluit', async () => {
    await confirm();
    expect((await api('DELETE', '/api/firewall/rules?id=ssh')).json().error).toBe('lockout');
    expect((await api('DELETE', '/api/firewall/rules?id=game')).statusCode).toBe(200);
    expect((await api('POST', '/api/firewall/rules', { ...rule, action: 'deny', port: '400:500' })).json().error).toBe('lockout');
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
    expect((await api('DELETE', '/api/firewall/rules?id=ssh&force=1')).statusCode).toBe(200);
  });
});

describe('energie', () => {
  it('meet per minuut en rekent kost en vergelijking uit', async () => {
    const start = (await api('GET', '/api/energy')).json();
    expect(start.meters[0]).toMatchObject({ kind: 'estimate', active: true });
    await api('DELETE', `/api/energy/meters/${start.meters[0].id}`);

    const meter = { name: 'Tv', kind: 'shelly', host: '192.168.0.40' };
    expect((await api('POST', '/api/energy/meters', { ...meter, host: '8.8.8.8' })).statusCode).toBe(400);
    expect((await api('POST', '/api/energy/meters/test', meter)).json()).toEqual({ watts: 60 });
    const id = built.network.store.saveMeter(null, { name: 'Tv', kind: 'shelly', host: '192.168.0.40', watts: null, maxWatts: null, hoursPerDay: null, active: true });
    await built.network.sampleEnergy(NOW);
    await built.network.sampleEnergy(NOW + 60_000);
    await built.network.sampleEnergy(NOW + 60 * 60_000); // lang gat: hooguit 3 minuten
    built.network.store.addEnergy(id, '2026-12-15T09', 500, 3600);
    built.network.store.addEnergy(id, '2026-12-15T20', 500, 3600);

    const day = built.network.energy('day', undefined, NOW + 60 * 60_000);
    expect(day.buckets[13]!.kwh).toBeCloseTo(0.002);
    expect(day.buckets[14]!.kwh).toBeCloseTo(0.003);
    expect(day.total).toBeCloseTo(0.005);
    expect(day.previous).toBeCloseTo(0.5); // gisteren, maar niet wat na 14 uur viel
    expect(day.nowWatts).toBe(60);
    expect(built.network.energy('week', undefined, NOW).total).toBeCloseTo(1.005);
    expect(built.network.energy('year', undefined, NOW).buckets[11]!.kwh).toBeCloseTo(1.005);
  });

  it('kent periodes en hetzelfde moment in de vorige', () => {
    expect(periodRange('week', '2026-12-16')).toMatchObject({ from: '2026-12-14', to: '2026-12-20' });
    expect(periodRange('month', '2028-02-10').keys).toHaveLength(29);
    const feb = periodRange('month', '2026-02-28');
    expect(sameMoment('month', '2026-03-31T10', feb) <= '2026-03-01').toBe(true);
    expect(sameMoment('week', '2026-12-16T10', periodRange('week', '2026-12-09'))).toBe('2026-12-09T10');
  });
});
