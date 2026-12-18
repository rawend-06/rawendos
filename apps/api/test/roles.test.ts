import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { migrate } from '../src/db/migrations';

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

describe('account van een gebruiker openen', () => {
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, headers: { cookie }, payload });
  const status = async (cookie: string) => (await call('GET', '/api/auth/status', cookie)).json();
  const confirm = () => call('POST', '/api/auth/confirm', admin, { password: 'een-sterk-wachtwoord' });
  async function open(username = 'sara') {
    const user = (await createUser(username)).json();
    await confirm();
    expect((await call('POST', `/api/users/${user.id}/open`, admin)).statusCode).toBe(200);
    return user as { id: number };
  }

  it('vraagt eerst het wachtwoord en toont dan het account van de gebruiker', async () => {
    const sara = (await createUser()).json();
    const refused = await call('POST', `/api/users/${sara.id}/open`, admin);
    expect(refused.json().error).toBe('confirm_required');
    expect(await status(admin)).toMatchObject({ user: { username: 'jan' }, actor: null });

    await confirm();
    await call('POST', `/api/users/${sara.id}/open`, admin);
    expect(await status(admin)).toMatchObject({ user: { username: 'sara', role: 'user' }, actor: { displayName: 'Jan' } });

    // De gegevens zijn die van Sara, en de beheeronderdelen zijn dicht.
    built.notifications.create(sara.id, { kind: 'agenda', level: 'info', title: 'Voor Sara' });
    expect((await call('GET', '/api/notifications', admin)).json().items.map((n: { title: string }) => n.title)).toEqual(['Voor Sara']);
    expect((await call('GET', '/api/users', admin)).statusCode).toBe(403);
    // Sara zelf merkt er niets van in haar eigen sessie.
    expect(await status(await loginAs('sara'))).toMatchObject({ user: { username: 'sara' }, actor: null });
  });

  it('gaat terug naar het eigen account', async () => {
    await open();
    expect((await call('POST', '/api/auth/return', admin)).statusCode).toBe(200);
    expect(await status(admin)).toMatchObject({ user: { username: 'jan', role: 'admin' }, actor: null });
    expect((await call('GET', '/api/users', admin)).statusCode).toBe(200);
  });

  it('laat wachtwoord, 2FA, toestellen en deelsleutels met rust', async () => {
    await open();
    const sara = await loginAs('sara');
    for (const url of ['/api/auth/password', '/api/auth/two-factor/setup', '/api/auth/sessions/revoke-others', '/api/auth/confirm', '/api/share-keys']) {
      expect((await call('POST', url, admin, {})).statusCode, url).toBe(403);
    }
    expect((await call('DELETE', '/api/auth/sessions/abc', admin)).statusCode).toBe(403);
    expect((await call('GET', '/api/notifications', sara)).statusCode).toBe(200);
  });

  it('weigert gewone gebruikers, andere beheerders en het eigen account', async () => {
    const other = (await createUser('piet', 'admin')).json();
    const sara = (await createUser()).json();
    await confirm();
    expect((await call('POST', `/api/users/${other.id}/open`, admin)).statusCode).toBe(400);
    expect((await call('POST', '/api/users/1/open', admin)).statusCode).toBe(400);
    expect((await call('POST', `/api/users/${sara.id}/open`, await loginAs('sara'))).statusCode).toBe(403);
  });

  it('valt terug op het eigen account als er iets verandert', async () => {
    const sara = await open();
    const role = (id: number, r: string) => built.sqlite.prepare('UPDATE users SET role = ? WHERE id = ?').run(r, id);
    // De ander wordt beheerder: dan is het account niet meer open.
    role(sara.id, 'admin');
    expect((await status(admin)).user.username).toBe('jan');
    role(sara.id, 'user');
    expect((await status(admin)).user.username).toBe('sara');
    // Ben je zelf geen beheerder meer, dan ook niet.
    role(1, 'user');
    expect(await status(admin)).toMatchObject({ user: { username: 'jan', role: 'user' }, actor: null });
    role(1, 'admin');
    // Account verwijderd: gewoon terug in het eigen account.
    built.sqlite.prepare('DELETE FROM users WHERE id = ?').run(sara.id);
    expect((await status(admin)).user.username).toBe('jan');
  });
});

describe('eigenaar', () => {
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, headers: { cookie }, payload });
  const pw = { password: 'helemaal-nieuw-wachtwoord' };

  it('is het eerste account, en alleen dat', async () => {
    await createUser('piet', 'admin');
    const users = (await call('GET', '/api/users', admin)).json() as { username: string; owner: boolean }[];
    expect(users.map((u) => [u.username, u.owner])).toEqual([['jan', true], ['piet', false]]);
  });

  it('laat andere beheerders niet aan de eigenaar of aan elkaar', async () => {
    const piet = (await createUser('piet', 'admin')).json();
    const els = (await createUser('els', 'admin')).json();
    const cookie = await loginAs('piet');
    for (const id of [1, els.id]) {
      expect((await call('PATCH', `/api/users/${id}`, cookie, { role: 'user' })).statusCode).toBe(403);
      expect((await call('PATCH', `/api/users/${id}`, cookie, { displayName: 'Anders' })).statusCode).toBe(403);
      expect((await call('POST', `/api/users/${id}/password`, cookie, pw)).statusCode).toBe(403);
      expect((await call('POST', `/api/users/${id}/sign-out`, cookie)).statusCode).toBe(403);
      expect((await call('DELETE', `/api/users/${id}`, cookie)).statusCode).toBe(403);
    }
    expect((await call('GET', '/api/users', admin)).statusCode).toBe(200);
    // De eigenaar kan wel aan andere beheerders.
    expect((await call('PATCH', `/api/users/${piet.id}`, admin, { role: 'user' })).statusCode).toBe(200);
    expect((await call('DELETE', `/api/users/${els.id}`, admin)).statusCode).toBe(200);
  });

  it('laat alleen de eigenaar beheerders maken', async () => {
    await createUser('piet', 'admin');
    const sara = (await createUser()).json();
    const cookie = await loginAs('piet');
    expect((await call('POST', '/api/users', cookie, { username: 'nep', displayName: 'Nep', ...pw, role: 'admin' })).statusCode).toBe(403);
    expect((await call('PATCH', `/api/users/${sara.id}`, cookie, { role: 'admin' })).statusCode).toBe(403);
    // Gewone gebruikers beheren blijft kunnen.
    expect((await call('POST', '/api/users', cookie, { username: 'tom', displayName: 'Tom', ...pw, role: 'user' })).statusCode).toBe(200);
    expect((await call('POST', `/api/users/${sara.id}/password`, cookie, pw)).statusCode).toBe(200);
    expect((await call('DELETE', `/api/users/${sara.id}`, cookie)).statusCode).toBe(200);
  });

  it('maakt in een bestaande databank de oudste beheerder eigenaar', () => {
    const db = new Database(':memory:');
    migrate(db, 8);
    const add = db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES (?, ?, 'x', ?, 0)");
    for (const [name, role] of [['a', 'user'], ['b', 'admin'], ['c', 'admin']]) add.run(name, name, role);
    migrate(db);
    expect(db.prepare('SELECT username FROM users WHERE owner = 1').all()).toEqual([{ username: 'b' }]);
    db.close();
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
