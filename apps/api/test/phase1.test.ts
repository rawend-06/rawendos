import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { MetricsSnapshot } from '@rawendos/shared';
import { buildApp } from '../src/app';
import { AlertEngine, MetricsHub } from '../src/metrics/hub';
import type { AgentClient } from '../src/metrics/agent-client';
import { NotificationService } from '../src/notifications/service';

let app: FastifyInstance;
let built: Awaited<ReturnType<typeof buildApp>>;
let cookie: string;

beforeEach(async () => {
  built = await buildApp({ env: 'test', dataDir: ':memory:', webDist: null, cookieSecure: false });
  app = built.app;
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    remoteAddress: '192.168.1.20',
    payload: { username: 'jan', displayName: 'Jan', password: 'een-sterk-wachtwoord' },
  });
  const raw = res.headers['set-cookie'];
  cookie = String(Array.isArray(raw) ? raw[0] : raw).split(';')[0]!;
});
afterEach(async () => {
  await app.close();
});

function snapshot(over: Partial<MetricsSnapshot> & { cpuUsage?: number; temp?: number | null; time?: number } = {}): MetricsSnapshot {
  return {
    source: 'linux',
    time: over.time ?? Date.now(),
    uptime: 1000,
    cpu: { usage: over.cpuUsage ?? 10, cores: [10, 10], load: [0.1, 0.1, 0.1] },
    memory: { total: 100, used: 40, available: 60, swapTotal: 0, swapUsed: 0 },
    cpuTemp: over.temp === undefined ? 45 : over.temp,
    temperatures: [],
    network: { rxPerSec: 1000, txPerSec: 500, interfaces: [] },
    disk: { readPerSec: 0, writePerSec: 0 },
    filesystems: over.filesystems ?? [{ mount: '/', device: '/dev/sda1', type: 'ext4', size: 100, used: 50, free: 50 }],
  };
}

describe('zonder agent', () => {
  it('meldt eerlijk dat er geen agent is', async () => {
    const res = await app.inject({ url: '/api/metrics/current', headers: { cookie } });
    expect(res.json()).toMatchObject({ status: { online: false }, snapshot: null });
    expect((await app.inject({ url: '/api/system', headers: { cookie } })).statusCode).toBe(503);
  });

  it('vraagt een login voor de live-gegevens', async () => {
    expect((await app.inject({ url: '/api/metrics/current' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/stream' })).statusCode).toBe(401);
  });

  it('weigert een onbekend bereik', async () => {
    expect((await app.inject({ url: '/api/metrics/history?range=3j', headers: { cookie } })).statusCode).toBe(400);
  });
});

describe('geschiedenis', () => {
  it('bewaart ruwe punten voor 5 minuten en minuten in de database', () => {
    const hub = new MetricsHub({} as AgentClient, built.sqlite, built.notifications);
    const start = Math.floor(Date.now() / 60_000) * 60_000 - 3 * 60_000;
    for (let i = 0; i < 90; i++) hub.ingest(snapshot({ time: start + i * 2000, cpuUsage: i < 30 ? 20 : 60 }));

    expect(hub.history('5m')).toHaveLength(90);
    const hour = hub.history('1h');
    // 3 minuten: twee afgerond in de database, de lopende minuut erbij.
    expect(hour).toHaveLength(3);
    expect(hour[0]!.cpu).toBe(20);
    expect(hour[1]!.cpu).toBe(60);
    expect(hour[0]!.mem).toBe(40);
  });
});

describe('meldingen bij problemen', () => {
  /** Zelfde database, maar niets meer in het geheugen. */
  const restarted = () => new NotificationService(built.sqlite, () => [1]);

  it('meldt een volle schijf één keer en pas opnieuw na herstel', () => {
    const engine = new AlertEngine(built.notifications);
    const full = [{ mount: '/', device: 'x', type: 'ext4', size: 100, used: 95, free: 5 }];
    engine.check(snapshot({ filesystems: full }));
    engine.check(snapshot({ filesystems: full }));
    expect(built.notifications.list(1).items).toHaveLength(1);
    engine.check(snapshot({ filesystems: [{ ...full[0]!, used: 88 }] })); // nog niet duidelijk hersteld
    engine.check(snapshot({ filesystems: full }));
    expect(built.notifications.list(1).items).toHaveLength(1);
    built.notifications.markAllRead(1);
    // Even opgeruimd en meteen weer vol: zelfde probleem.
    engine.check(snapshot({ filesystems: [{ ...full[0]!, used: 50 }] }));
    engine.check(snapshot({ filesystems: full }));
    expect(built.notifications.list(1).items).toHaveLength(1);
    const later = Date.now() + 2 * 3600_000;
    engine.check(snapshot({ time: later, filesystems: [{ ...full[0]!, used: 50 }] }));
    engine.check(snapshot({ time: later + 1000, filesystems: full }));
    expect(built.notifications.list(1).items).toHaveLength(2);
  });

  it('herhaalt een melding niet na een herstart, ook niet als je ze al gelezen hebt', () => {
    const full = [{ mount: '/', device: 'x', type: 'ext4', size: 100, used: 95, free: 5 }];
    new AlertEngine(built.notifications).check(snapshot({ filesystems: full }));
    built.notifications.markAllRead(1);
    new AlertEngine(restarted()).check(snapshot({ filesystems: full }));
    expect(built.notifications.list(1).items).toHaveLength(1);
  });

  it('meldt een drukke processor pas na 5 minuten', () => {
    const engine = new AlertEngine(built.notifications);
    const t0 = Date.now();
    engine.check(snapshot({ time: t0, cpuUsage: 95 }));
    engine.check(snapshot({ time: t0 + 240_000, cpuUsage: 95 }));
    expect(built.notifications.list(1).items).toHaveLength(0);
    engine.check(snapshot({ time: t0 + 300_000, cpuUsage: 95 }));
    expect(built.notifications.list(1).items[0]).toMatchObject({ kind: 'server.cpu', level: 'warning' });
  });

  it('markeert meldingen uit demo-gegevens als demo', () => {
    const engine = new AlertEngine(built.notifications);
    engine.check({ ...snapshot({ filesystems: [{ mount: '/', device: 'x', type: 'ext4', size: 100, used: 99, free: 1 }] }), source: 'demo' });
    expect(built.notifications.list(1).items[0]!.title).toMatch(/\(demo\)$/);
  });
});

describe('meldingen-API', () => {
  const notes = () => built.notifications as NotificationService;

  it('leest, markeert en wist meldingen', async () => {
    const a = notes().create(1, { kind: 'test', level: 'info', title: 'Eerste' })!;
    notes().create(1, { kind: 'test', level: 'info', title: 'Tweede' });
    let list = (await app.inject({ url: '/api/notifications', headers: { cookie } })).json();
    expect(list.unread).toBe(2);
    expect(list.items[0].title).toBe('Tweede');

    await app.inject({ method: 'POST', url: `/api/notifications/${a.id}/read`, headers: { cookie } });
    list = (await app.inject({ url: '/api/notifications', headers: { cookie } })).json();
    expect(list.unread).toBe(1);

    await app.inject({ method: 'POST', url: '/api/notifications/read-all', headers: { cookie } });
    expect((await app.inject({ url: '/api/notifications', headers: { cookie } })).json().unread).toBe(0);

    expect((await app.inject({ method: 'DELETE', url: `/api/notifications/${a.id}`, headers: { cookie } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url: `/api/notifications/${a.id}`, headers: { cookie } })).statusCode).toBe(404);
    await app.inject({ method: 'DELETE', url: '/api/notifications', headers: { cookie } });
    expect((await app.inject({ url: '/api/notifications', headers: { cookie } })).json().items).toHaveLength(0);
  });
});

describe('indeling van widgets', () => {
  it('bewaart de indeling per gebruiker', async () => {
    expect((await app.inject({ url: '/api/layout/dashboard', headers: { cookie } })).json()).toEqual({ layout: null });
    const layout = { widgets: [{ id: 'server', visible: true, size: 'wide' }, { id: 'disks', visible: false, size: 'normal' }] };
    const put = await app.inject({ method: 'PUT', url: '/api/layout/dashboard', headers: { cookie }, payload: layout });
    expect(put.statusCode).toBe(200);
    expect((await app.inject({ url: '/api/layout/dashboard', headers: { cookie } })).json()).toEqual({ layout });
  });

  it('weigert ongeldige indelingen en onbekende pagina\'s', async () => {
    const bad = await app.inject({ method: 'PUT', url: '/api/layout/dashboard', headers: { cookie }, payload: { widgets: [{ id: 'x', visible: 'ja' }] } });
    expect(bad.statusCode).toBe(400);
    expect((await app.inject({ url: '/api/layout/geheim', headers: { cookie } })).statusCode).toBe(400);
  });
});
