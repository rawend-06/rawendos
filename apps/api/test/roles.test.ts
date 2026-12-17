import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';

let app: FastifyInstance;
let built: Awaited<ReturnType<typeof buildApp>>;
let admin: string;

const cookieFrom = (res: { headers: Record<string, unknown> }) => {
  const raw = res.headers['set-cookie'];
  return String(Array.isArray(raw) ? raw[0] : raw).split(';')[0]!;
};

beforeEach(async () => {
  built = await buildApp({ env: 'test', dataDir: ':memory:', webDist: null, cookieSecure: false });
  app = built.app;
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    remoteAddress: '192.168.1.20',
    payload: { username: 'jan', displayName: 'Jan', password: 'een-sterk-wachtwoord' },
  });
  admin = cookieFrom(res);
});
afterEach(async () => {
  await app.close();
});

async function createUser(username = 'sara', role: 'admin' | 'user' = 'user') {
  return app.inject({
    method: 'POST',
    url: '/api/users',
    headers: { cookie: admin },
    payload: { username, displayName: username, password: 'nog-een-wachtwoord', role },
  });
}

async function loginAs(username: string, password = 'nog-een-wachtwoord') {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
  return cookieFrom(res);
}

describe('rollen', () => {
  it('maakt van het eerste account de beheerder', async () => {
    const status = await app.inject({ url: '/api/auth/status', headers: { cookie: admin } });
    expect(status.json().user.role).toBe('admin');
  });

  it('laat de beheerder gebruikers aanmaken met rol gebruiker als standaard', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { cookie: admin },
      payload: { username: 'sara', displayName: 'Sara', password: 'nog-een-wachtwoord' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ username: 'sara', role: 'user', sessions: 0, lastSeenAt: null });
    expect((await createUser('SARA')).statusCode).toBe(409);
  });

  it('houdt een gebruiker weg van alle serveronderdelen', async () => {
    await createUser();
    const user = await loginAs('sara');
    for (const url of ['/api/metrics/current', '/api/metrics/history?range=1h', '/api/system', '/api/system/disks', '/api/system/processes', '/api/users', '/api/layout/server']) {
      const res = await app.inject({ url, headers: { cookie: user } });
      expect(res.statusCode, url).toBe(403);
    }
    // Ook niet via hoofdletters of %-codes in de URL.
    for (const url of ['/api/METRICS/current', '/api/%6Detrics/current', '/api/users/']) {
      const res = await app.inject({ url, headers: { cookie: user } });
      expect([403, 404], url).toContain(res.statusCode);
    }
    const create = await app.inject({ method: 'POST', url: '/api/users', headers: { cookie: user }, payload: { username: 'x', displayName: 'x', password: 'nog-een-wachtwoord', role: 'admin' } });
    expect(create.statusCode).toBe(403);
  });

  it('laat een gebruiker wel zijn eigen onderdelen gebruiken', async () => {
    await createUser();
    const user = await loginAs('sara');
    expect((await app.inject({ url: '/api/auth/status', headers: { cookie: user } })).json().user.role).toBe('user');
    expect((await app.inject({ url: '/api/notifications', headers: { cookie: user } })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/layout/dashboard', headers: { cookie: user } })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/auth/sessions', headers: { cookie: user } })).statusCode).toBe(200);
  });

  it('stuurt servermeldingen alleen naar beheerders', async () => {
    const sara = (await createUser()).json();
    built.notifications.notifyAdmins({ kind: 'server.disk', level: 'warning', title: 'Schijf vol' });
    built.notifications.create(sara.id, { kind: 'agenda', level: 'info', title: 'Afspraak' });
    expect(built.notifications.list(1).items.map((n) => n.title)).toEqual(['Schijf vol']);
    const user = await loginAs('sara');
    const list = (await app.inject({ url: '/api/notifications', headers: { cookie: user } })).json();
    expect(list.items.map((n: { title: string }) => n.title)).toEqual(['Afspraak']);
    // Een melding van iemand anders kan je niet wissen.
    const adminNote = built.notifications.list(1).items[0]!;
    expect((await app.inject({ method: 'DELETE', url: `/api/notifications/${adminNote.id}`, headers: { cookie: user } })).statusCode).toBe(404);
  });
});

describe('gebruikersbeheer', () => {
  it('verandert rol en naam', async () => {
    const sara = (await createUser()).json();
    const res = await app.inject({ method: 'PATCH', url: `/api/users/${sara.id}`, headers: { cookie: admin }, payload: { role: 'admin', displayName: 'Sara B.' } });
    expect(res.json()).toMatchObject({ role: 'admin', displayName: 'Sara B.' });
    const user = await loginAs('sara');
    expect((await app.inject({ url: '/api/users', headers: { cookie: user } })).statusCode).toBe(200);
  });

  it('neemt een rol meteen af, ook bij een open sessie', async () => {
    const sara = (await createUser('sara', 'admin')).json();
    const user = await loginAs('sara');
    expect((await app.inject({ url: '/api/users', headers: { cookie: user } })).statusCode).toBe(200);
    await app.inject({ method: 'PATCH', url: `/api/users/${sara.id}`, headers: { cookie: admin }, payload: { role: 'user' } });
    expect((await app.inject({ url: '/api/users', headers: { cookie: user } })).statusCode).toBe(403);
  });

  it('houdt altijd minstens één beheerder', async () => {
    const res = await app.inject({ method: 'PATCH', url: '/api/users/1', headers: { cookie: admin }, payload: { role: 'user' } });
    expect(res.statusCode).toBe(400);
    expect((await app.inject({ method: 'DELETE', url: '/api/users/1', headers: { cookie: admin } })).statusCode).toBe(400);
  });

  it('zet een nieuw wachtwoord en logt de gebruiker overal uit', async () => {
    const sara = (await createUser()).json();
    const user = await loginAs('sara');
    const reset = await app.inject({ method: 'POST', url: `/api/users/${sara.id}/password`, headers: { cookie: admin }, payload: { password: 'helemaal-nieuw-wachtwoord' } });
    expect(reset.statusCode).toBe(200);
    expect((await app.inject({ url: '/api/notifications', headers: { cookie: user } })).statusCode).toBe(401);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'sara', password: 'helemaal-nieuw-wachtwoord' } });
    expect(login.statusCode).toBe(200);
  });

  it('verwijdert een gebruiker met al zijn sessies', async () => {
    const sara = (await createUser()).json();
    const user = await loginAs('sara');
    expect((await app.inject({ method: 'DELETE', url: `/api/users/${sara.id}`, headers: { cookie: admin } })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/notifications', headers: { cookie: user } })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/users', headers: { cookie: admin } })).json()).toHaveLength(1);
  });
});
