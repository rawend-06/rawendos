import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TOTP, Secret } from 'otpauth';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';

let app: FastifyInstance;

beforeEach(async () => {
  ({ app } = await buildApp({ env: 'test', dataDir: ':memory:', webDist: null, cookieSecure: false }));
});
afterEach(async () => {
  await app.close();
});

const LOCAL = '192.168.1.20';
const REMOTE = '81.82.83.84';

function cookieFrom(res: { headers: Record<string, unknown> }) {
  const raw = res.headers['set-cookie'];
  const first = Array.isArray(raw) ? raw[0] : raw;
  return String(first).split(';')[0]!;
}

async function setup(ip = LOCAL) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    remoteAddress: ip,
    payload: { username: 'jan', displayName: 'Jan', password: 'een-sterk-wachtwoord' },
  });
}

const login = (password = 'een-sterk-wachtwoord', ip = LOCAL) =>
  app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: ip, payload: { username: 'Jan', password } });

describe('eerste account', () => {
  it('vraagt om instellen zolang er geen account is', async () => {
    const res = await app.inject({ url: '/api/auth/status', remoteAddress: LOCAL });
    expect(res.json()).toMatchObject({ setupRequired: true, setupAllowed: true, user: null });
  });

  it('weigert instellen vanaf internet', async () => {
    const res = await setup(REMOTE);
    expect(res.statusCode).toBe(403);
    const status = await app.inject({ url: '/api/auth/status', remoteAddress: REMOTE });
    expect(status.json().setupAllowed).toBe(false);
  });

  it('maakt het account aan en logt meteen in, maar slechts één keer', async () => {
    const res = await setup();
    expect(res.statusCode).toBe(200);
    const status = await app.inject({ url: '/api/auth/status', headers: { cookie: cookieFrom(res) } });
    expect(status.json().user).toMatchObject({ username: 'jan', displayName: 'Jan' });
    expect((await setup()).statusCode).toBe(409);
  });

  it('weigert een te kort wachtwoord met een duidelijke melding', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      remoteAddress: LOCAL,
      payload: { username: 'jan', displayName: 'R', password: 'kort' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toBe('Minstens 10 tekens');
  });
});

describe('inloggen', () => {
  beforeEach(async () => {
    await setup();
  });

  it('beschermt de API zonder sessie', async () => {
    expect((await app.inject({ url: '/api/auth/sessions' })).statusCode).toBe(401);
  });

  it('logt in (hoofdletters in de naam maken niet uit) en weer uit', async () => {
    const res = await login();
    expect(res.json()).toMatchObject({ status: 'ok' });
    const cookie = cookieFrom(res);
    expect((await app.inject({ url: '/api/auth/sessions', headers: { cookie } })).statusCode).toBe(200);
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    expect((await app.inject({ url: '/api/auth/sessions', headers: { cookie } })).statusCode).toBe(401);
  });

  it('blokkeert na 5 foute pogingen', async () => {
    for (let i = 0; i < 5; i++) expect((await login('fout-wachtwoord!')).statusCode).toBe(401);
    const blocked = await login();
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().message).toMatch(/Te veel foute pogingen/);
  });

  it('weigert wijzigingen vanaf een andere website', async () => {
    const cookie = cookieFrom(await login());
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sessions/revoke-others',
      headers: { cookie, origin: 'https://kwaadaardig.example', host: 'paneel.example.com' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('logt andere toestellen uit na een nieuw wachtwoord', async () => {
    const laptop = cookieFrom(await login());
    const gsm = cookieFrom(await login());
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/password',
      headers: { cookie: laptop },
      payload: { current: 'een-sterk-wachtwoord', next: 'nog-sterker-wachtwoord' },
    });
    expect(res.statusCode).toBe(200);
    expect((await app.inject({ url: '/api/auth/sessions', headers: { cookie: gsm } })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/auth/sessions', headers: { cookie: laptop } })).statusCode).toBe(200);
  });

  it('toont ingelogde toestellen en kan er een uitloggen', async () => {
    const laptop = cookieFrom(await login());
    await login(); // gsm
    const list = (await app.inject({ url: '/api/auth/sessions', headers: { cookie: laptop } })).json();
    expect(list).toHaveLength(3); // setup, laptop en gsm
    expect(list[0].current).toBe(true);
    const res = await app.inject({ method: 'DELETE', url: `/api/auth/sessions/${list[1].id}`, headers: { cookie: laptop } });
    expect(res.statusCode).toBe(200);
    expect((await app.inject({ url: '/api/auth/sessions', headers: { cookie: laptop } })).json()).toHaveLength(2);
    // Het eigen toestel kan je hier niet afmelden.
    const self = await app.inject({ method: 'DELETE', url: `/api/auth/sessions/${list[0].id}`, headers: { cookie: laptop } });
    expect(self.statusCode).toBe(400);
  });
});

describe('tweestapsverificatie', () => {
  it('zet 2FA aan en vraagt daarna een code bij inloggen', async () => {
    const cookie = cookieFrom(await setup());
    const { secret } = (await app.inject({ method: 'POST', url: '/api/auth/two-factor/setup', headers: { cookie } })).json();
    const totp = new TOTP({ secret: Secret.fromBase32(secret) });

    const enable = await app.inject({
      method: 'POST',
      url: '/api/auth/two-factor/enable',
      headers: { cookie },
      payload: { code: totp.generate() },
    });
    expect(enable.statusCode).toBe(200);
    const { recoveryCodes } = enable.json();
    expect(recoveryCodes).toHaveLength(10);

    const first = (await login()).json();
    expect(first.status).toBe('two-factor');
    expect(first.user).toBeUndefined();

    const wrong = await app.inject({ method: 'POST', url: '/api/auth/login/two-factor', payload: { ticket: first.ticket, code: '000000' } });
    expect(wrong.statusCode).toBe(401);

    // Herstelcode werkt precies één keer.
    const ok = await app.inject({ method: 'POST', url: '/api/auth/login/two-factor', payload: { ticket: first.ticket, code: recoveryCodes[0] } });
    expect(ok.json().status).toBe('ok');
    const again = (await login()).json();
    const reuse = await app.inject({ method: 'POST', url: '/api/auth/login/two-factor', payload: { ticket: again.ticket, code: recoveryCodes[0] } });
    expect(reuse.statusCode).toBe(401);
  });
});
