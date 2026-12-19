import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pushSubscriptionSchema, type AgendaEvent, type AppPasswordList, type Calendar, type CreatedAppPassword, type MetricsSnapshot, type PushInfo } from '@rawendos/shared';
import { buildApp } from '../src/app';
import { child, parseXml } from '../src/dav/xml';
import type { PushMessage } from '../src/notifications/push';
import { MetricsHub } from '../src/metrics/hub';

const PASSWORD = 'een-sterk-wachtwoord';
const ORIGIN = 'https://rawendos.test';
const HOME = '192.168.1.20';

let built: Awaited<ReturnType<typeof buildApp>>;
let app: FastifyInstance;
let cookie: string;
let sent: { endpoint: string; message: PushMessage }[];
let pushError: number | null;

const cookieOf = (raw: unknown) => String(Array.isArray(raw) ? raw[0] : raw).split(';')[0]!;
const build = (extra: Parameters<typeof buildApp>[0] = {}) =>
  buildApp(
    { env: 'test', dataDir: ':memory:', webDist: null, publicUrl: ORIGIN, ...extra },
    {
      pushSender: async (s, message) => {
        if (pushError) throw Object.assign(new Error('weg'), { statusCode: pushError });
        sent.push({ endpoint: s.endpoint, message });
      },
    },
  );
const setup = (to: FastifyInstance, payload: object = {}, headers: Record<string, string> = {}) =>
  to.inject({ method: 'POST', url: '/api/auth/setup', remoteAddress: HOME, headers, payload: { username: 'beheer', displayName: 'Beheer', password: PASSWORD, ...payload } });

beforeEach(async () => {
  sent = [];
  pushError = null;
  built = await build();
  app = built.app;
  cookie = cookieOf((await setup(app)).headers['set-cookie']);
});
afterEach(() => app.close());

const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown, as = cookie) => app.inject({ method, url, payload: payload as never, headers: { cookie: as } });
const api = async <T = unknown>(...args: Parameters<typeof call>) => {
  const res = await call(...args);
  if (res.statusCode >= 400) throw new Error(`${args[0]} ${args[1]} → ${res.statusCode}: ${res.body}`);
  return res.json() as T;
};
const confirm = () => api('POST', '/api/auth/confirm', { password: PASSWORD });
const subscription = (id: string) => ({ endpoint: `https://web.push.apple.com/${id}`, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } });
const addUser = async (username: string) => {
  await api('POST', '/api/users', { username, displayName: username, password: PASSWORD, role: 'user' });
  return cookieOf((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password: PASSWORD } })).headers['set-cookie']);
};

describe('meldingen per soort', () => {
  it('toont en verstuurt alleen wat aanstaat', async () => {
    await api('POST', '/api/push', subscription('een'));
    built.notifications.create(1, { kind: 'task', level: 'info', title: 'Aan' });
    await api('PUT', '/api/prefs/notifications.settings', { value: { tasks: { app: true, push: false }, sites: { app: false, push: true } } });
    built.notifications.create(1, { kind: 'task', level: 'info', title: 'Zonder push' });
    expect(built.notifications.create(1, { kind: 'site.offline', level: 'danger', title: 'Weg' })).toBeNull();
    expect(built.notifications.create(1, { kind: 'demo.site.offline', level: 'danger', title: 'Weg' })).toBeNull();
    await app.ready();
    expect(sent.map((s) => s.message.title)).toEqual(['Aan']);
    expect(sent[0]!.message.url).toBe('/taken');
    expect((await api<{ items: { title: string }[] }>('GET', '/api/notifications')).items.map((n) => n.title)).toEqual(['Zonder push', 'Aan']);
  });

  it('stuurt een testmelding alleen naar je eigen toestellen', async () => {
    const other = await addUser('gast');
    await api('POST', '/api/push', subscription('beheer'));
    await api('POST', '/api/push', subscription('gast'), other);
    expect(await api('POST', '/api/notifications/test')).toEqual({ devices: 1 });
    expect(sent.map((s) => s.endpoint)).toEqual(['https://web.push.apple.com/beheer']);
    const mine = await api<PushInfo>('GET', '/api/push');
    expect((await call('DELETE', `/api/push/${mine.devices[0]!.id}`, undefined, other)).statusCode).toBe(404);
  });

  it('vergeet een toestel als het weg is of als je uitlogt', async () => {
    await api('POST', '/api/push', subscription('weg'));
    pushError = 410;
    await api('POST', '/api/notifications/test');
    await new Promise((r) => setTimeout(r, 5));
    expect((await api<PushInfo>('GET', '/api/push')).devices).toHaveLength(0);

    await api('POST', '/api/push', subscription('uit'));
    await api('POST', '/api/auth/logout');
    expect(built.sqlite.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get()).toEqual({ n: 0 });
  });

  it('aanvaardt alleen echte pushdiensten', () => {
    const ok = (endpoint: string) => pushSubscriptionSchema.safeParse({ ...subscription('x'), endpoint }).success;
    expect(ok('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(ok('https://updates.push.services.mozilla.com/wpush/v2/abc')).toBe(true);
    for (const bad of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com:22/x', 'https://fcm.googleapis.com@intern/x', 'https://push.apple.com.kwaad.be/x']) expect(ok(bad), bad).toBe(false);
  });

  it('meldt dat de server herstart is, ook al herstartte RawendOS mee', () => {
    const snap = (time: number, uptime: number) =>
      ({ time, uptime, source: 'linux', cpu: { usage: 1 }, memory: { used: 1, total: 10 }, network: {}, disk: {}, cpuTemp: null, filesystems: [] }) as unknown as MetricsSnapshot;
    const titles = () => (built.sqlite.prepare("SELECT title FROM notifications WHERE kind = 'server.restart'").all() as { title: string }[]).length;
    const t = Date.now();
    new MetricsHub(null as never, built.sqlite, built.notifications).ingest(snap(t, 100_000));
    new MetricsHub(null as never, built.sqlite, built.notifications).ingest(snap(t + 60_000, 100_060));
    expect(titles()).toBe(0);
    new MetricsHub(null as never, built.sqlite, built.notifications).ingest(snap(t + 600_000, 40));
    expect(titles()).toBe(1);
  });
});

// ---------------------------------------------------------------- een nagebouwde sleutel zoals in een gsm

const b64 = (b: Buffer | Uint8Array) => Buffer.from(b).toString('base64url');
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest();
type Cbor = number | string | Buffer | Map<Cbor, Cbor>;
function cbor(v: Cbor): Buffer {
  const head = (major: number, n: number) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]));
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}

class Phone {
  private readonly id = randomBytes(16);
  private readonly privateKey: KeyObject;
  private readonly cose: Buffer;
  private counter = 0;
  constructor(private readonly origin = ORIGIN) {
    const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.privateKey = pair.privateKey;
    const jwk = pair.publicKey.export({ format: 'jwk' });
    this.cose = cbor(new Map<Cbor, Cbor>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, 'base64url')], [-3, Buffer.from(jwk.y!, 'base64url')]]));
  }
  /** flags: 1 = aanwezig, 4 = gecontroleerd (Face ID), 64 = nieuwe sleutel erbij. */
  private authData(flags: number, extra = Buffer.alloc(0)) {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(++this.counter);
    return Buffer.concat([sha(new URL(this.origin).hostname), Buffer.from([flags]), count, extra]);
  }
  private client(type: string, challenge: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }));
  }
  private wrap(response: object) {
    return { id: b64(this.id), rawId: b64(this.id), type: 'public-key', clientExtensionResults: {}, response };
  }
  register(challenge: string) {
    const length = Buffer.from([0, this.id.length]);
    const data = this.authData(1 | 4 | 64, Buffer.concat([Buffer.alloc(16), length, this.id, this.cose]));
    return this.wrap({ clientDataJSON: b64(this.client('webauthn.create', challenge)), attestationObject: b64(cbor(new Map<Cbor, Cbor>([['fmt', 'none'], ['attStmt', new Map()], ['authData', data]]))), transports: ['internal'] });
  }
  login(challenge: string, flags = 1 | 4) {
    const data = this.authData(flags);
    const client = this.client('webauthn.get', challenge);
    return this.wrap({ clientDataJSON: b64(client), authenticatorData: b64(data), signature: b64(sign('sha256', Buffer.concat([data, sha(client)]), this.privateKey)) });
  }
}

describe('passkeys', () => {
  const add = async (phone: Phone) => {
    await confirm();
    const options = await api<{ challenge: string }>('POST', '/api/auth/passkeys/options');
    return call('POST', '/api/auth/passkeys', { name: 'iPhone', response: phone.register(options.challenge) });
  };
  const ask = async () => (await app.inject({ method: 'POST', url: '/api/auth/passkey/options' })).json() as { ticket: string; options: { challenge: string } };
  const login = (payload: object) => app.inject({ method: 'POST', url: '/api/auth/passkey/login', payload });

  it('voegt er een toe en logt ermee in, één keer per uitdaging', async () => {
    const phone = new Phone();
    expect((await call('POST', '/api/auth/passkeys/options')).statusCode).toBe(403);
    expect((await add(phone)).statusCode).toBe(200);

    const { ticket, options } = await ask();
    const response = phone.login(options.challenge);
    const ok = await login({ ticket, response });
    expect(ok.json()).toMatchObject({ status: 'ok', user: { username: 'beheer' } });
    expect((await call('GET', '/api/auth/status', undefined, cookieOf(ok.headers['set-cookie']))).json().user.username).toBe('beheer');
    expect((await login({ ticket, response })).statusCode).toBe(400);
  });

  it('weigert zonder Face ID, van een andere site of met een vreemde sleutel', async () => {
    const phone = new Phone();
    await add(phone);
    let q = await ask();
    expect((await login({ ticket: q.ticket, response: phone.login(q.options.challenge, 1) })).statusCode).toBe(401);
    q = await ask();
    expect((await login({ ticket: q.ticket, response: new Phone().login(q.options.challenge) })).statusCode).toBe(401);
    expect((await add(new Phone('https://kwaad.test'))).statusCode).toBe(400);
  });

  it('bevestigt gevoelige acties, alleen met je eigen passkey', async () => {
    const phone = new Phone();
    await add(phone);
    const other = await addUser('gast');
    let q = await ask();
    expect((await call('POST', '/api/auth/confirm/passkey', { ticket: q.ticket, response: phone.login(q.options.challenge) }, other)).statusCode).toBe(400);
    q = await ask();
    expect((await call('POST', '/api/auth/confirm/passkey', { ticket: q.ticket, response: phone.login(q.options.challenge) })).json().confirmedUntil).toBeGreaterThan(Date.now());
  });

  it('verdwijnt als de beheerder je wachtwoord opnieuw instelt', async () => {
    const other = await addUser('gast');
    await api('POST', '/api/app-passwords', { name: 'gsm' }, other);
    built.sqlite.prepare("INSERT INTO passkeys (id, user_id, name, public_key, counter, created_at) VALUES ('x', 2, 'gsm', x'00', 0, 1)").run();
    built.sqlite.prepare("INSERT INTO passkeys (id, user_id, name, public_key, counter, created_at) VALUES ('y', 1, 'gsm', x'00', 0, 1)").run();
    await confirm();
    const res = await call('POST', '/api/users/2/password', { password: 'een-heel-nieuw-wachtwoord' });
    expect(res.statusCode, res.body).toBe(200);
    expect(built.sqlite.prepare('SELECT id FROM passkeys').all()).toEqual([{ id: 'y' }]);
    expect(built.sqlite.prepare('SELECT COUNT(*) AS n FROM app_passwords').get()).toEqual({ n: 0 });
  });
});

describe('eerste start', () => {
  it('vraagt de installatiecode en gooit ze daarna weg', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rawendos-start-'));
    await writeFile(join(dir, 'setup-code'), 'ABCD-EFGH-JKLM\n');
    const fresh = await build({ dataDir: dir });
    try {
      const status = (await fresh.app.inject({ url: '/api/auth/status', remoteAddress: HOME })).json();
      expect(status).toMatchObject({ setupRequired: true, setupAllowed: true, setupCode: true });
      expect((await setup(fresh.app)).json().error).toBe('wrong_code');
      expect((await setup(fresh.app, { code: 'ABCD-EFGH-JKLX' })).json().error).toBe('wrong_code');
      const ok = await setup(fresh.app, { code: 'abcd efgh jklm' });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().user.owner).toBe(true);
      await expect(stat(join(dir, 'setup-code'))).rejects.toThrow();
    } finally {
      await fresh.app.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('weigert bezoekers via een proxy die we niet kennen, en van buitenaf', async () => {
    const closed = await build({ trustProxy: 'loopback' });
    const open = await build({ trustProxy: ['172.18.0.0/16'] });
    const from = (to: FastifyInstance, forwarded: string) =>
      to.inject({ method: 'POST', url: '/api/auth/setup', remoteAddress: '172.18.0.2', headers: { 'x-forwarded-for': forwarded }, payload: { username: 'dief', displayName: 'Dief', password: PASSWORD } });
    try {
      // Caddy in Docker, niet vertrouwd: het adres is dat van Docker en zegt dus niets.
      expect((await from(closed.app, '203.0.113.9')).statusCode).toBe(403);
      expect((await from(open.app, '203.0.113.9')).statusCode).toBe(403);
      expect((await from(open.app, '192.168.1.7')).statusCode).toBe(200);
    } finally {
      await closed.app.close();
      await open.app.close();
    }
  });

  it('maakt de cookie veilig via https en gewoon op het lokale adres', async () => {
    const proxied = await build({ trustProxy: ['127.0.0.1'] });
    try {
      await setup(proxied.app);
      const login = (headers: Record<string, string>) => proxied.app.inject({ method: 'POST', url: '/api/auth/login', headers, payload: { username: 'beheer', password: PASSWORD } });
      expect(String((await login({ 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https' })).headers['set-cookie'])).toContain('Secure');
      expect(String((await login({})).headers['set-cookie'])).not.toContain('Secure');
    } finally {
      await proxied.app.close();
    }
  });
});

// ---------------------------------------------------------------- CalDAV

describe('agenda op je gsm', () => {
  let auth: string;
  let base: string;
  let calendar: number;

  beforeEach(async () => {
    const created = await api<CreatedAppPassword>('POST', '/api/app-passwords', { name: 'iPhone' });
    auth = `Basic ${Buffer.from(`beheer:${created.password}`).toString('base64')}`;
    calendar = (await api<Calendar[]>('GET', '/api/agenda/calendars')).find((c) => c.kind === 'local')!.id;
    base = `/dav/agendas/${calendar}/`;
  });

  const dav = (method: string, url: string, payload = '', headers: Record<string, string> = {}) =>
    app.inject({ method: method as never, url, payload, headers: { authorization: auth, 'content-type': method === 'PUT' ? 'text/calendar' : 'application/xml', ...headers } });
  const ics = (...lines: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Apple Inc.//iOS 26//EN', ...lines, 'END:VCALENDAR', ''].join('\r\n');
  const event = (uid: string, ...lines: string[]) => ['BEGIN:VEVENT', `UID:${uid}`, 'DTSTAMP:20270101T000000Z', ...lines, 'END:VEVENT'];
  const query = (from: string, to: string) =>
    `<?xml version="1.0"?><C:calendar-query xmlns:C="urn:ietf:params:xml:ns:caldav" xmlns:D="DAV:"><D:prop><D:getetag/></D:prop><C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VEVENT"><C:time-range start="${from}" end="${to}"/></C:comp-filter></C:comp-filter></C:filter></C:calendar-query>`;
  const list = () => api<AgendaEvent[]>('GET', '/api/agenda/events?from=2027-01-01&to=2027-03-31');

  it('laat een gsm de weg vinden van adres tot agenda', async () => {
    const start = await dav('PROPFIND', '/.well-known/caldav');
    expect([start.statusCode, start.headers.location]).toEqual([301, '/dav/']);
    const principal = await dav('PROPFIND', '/dav/', '<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:current-user-principal/><c:calendar-home-set/><d:iets-anders/></d:prop></d:propfind>', { depth: '0' });
    expect(principal.statusCode).toBe(207);
    expect(principal.body).toContain('<c:calendar-home-set><d:href>/dav/agendas/</d:href></c:calendar-home-set>');
    expect(principal.body).toContain('404 Not Found');
    const home = await dav('PROPFIND', '/dav/agendas/', '<propfind xmlns="DAV:"><prop><resourcetype/><displayname/></prop></propfind>', { depth: '1' });
    expect(home.body).toContain(`<d:href>${base}</d:href>`);
    expect(home.body).toContain('<c:calendar/>');
    expect(parseXml(home.body)).not.toBeNull();
    expect((await dav('OPTIONS', '/dav/')).headers.dav).toContain('calendar-access');
  });

  it('vraagt een app-wachtwoord; je gewone wachtwoord en een gewist wachtwoord werken niet', async () => {
    const real = `Basic ${Buffer.from(`beheer:${PASSWORD}`).toString('base64')}`;
    expect((await dav('PROPFIND', '/dav/', '', { authorization: real })).statusCode).toBe(401);
    expect((await app.inject({ method: 'PROPFIND' as never, url: '/dav/' })).headers['www-authenticate']).toContain('Basic');
    // Een app-wachtwoord opent enkel de agenda.
    expect((await app.inject({ url: '/api/agenda/calendars', headers: { authorization: auth } })).statusCode).toBe(401);
    const { items, origin } = await api<AppPasswordList>('GET', '/api/app-passwords');
    expect(origin).toBe(ORIGIN);
    expect((await dav('PROPFIND', '/dav/')).statusCode).toBe(207);
    await api('DELETE', `/api/app-passwords/${items[0]!.id}`);
    expect((await dav('PROPFIND', '/dav/')).statusCode).toBe(401);
  });

  it('zet een afspraak van de gsm in RawendOS, past ze aan en wist ze', async () => {
    const put = await dav('PUT', `${base}3F2A.ics`, ics(...event('3F2A', 'SUMMARY:Tandarts', 'DTSTART;TZID=Europe/Brussels:20270112T140000', 'DTEND;TZID=Europe/Brussels:20270112T150000')), { 'if-none-match': '*' });
    expect(put.statusCode, put.body).toBe(201);
    expect((await list())[0]).toMatchObject({ title: 'Tandarts', start: '2027-01-12T14:00', end: '2027-01-12T15:00' });

    const got = await dav('GET', `${base}3F2A.ics`);
    const etag = String(got.headers.etag);
    expect(got.body).toContain('SUMMARY:Tandarts');
    const changed = got.body.replace('Tandarts', 'Tandarts Janssens');
    expect((await dav('PUT', `${base}3F2A.ics`, changed, { 'if-match': '"oud"' })).statusCode).toBe(412);
    expect((await dav('PUT', `${base}3F2A.ics`, changed, { 'if-match': etag })).statusCode).toBe(204);
    expect(String((await dav('GET', `${base}3F2A.ics`)).headers.etag)).not.toBe(etag);
    expect((await dav('DELETE', `${base}3F2A.ics`, '', { 'if-match': etag })).statusCode).toBe(412);
    expect((await dav('DELETE', `${base}3F2A.ics`)).statusCode).toBe(204);
    expect(await list()).toHaveLength(0);
    expect((await dav('GET', `${base}3F2A.ics`)).statusCode).toBe(404);
  });

  it('houdt een eigen naam van de gsm aan, en weigert een dubbele uid', async () => {
    const body = ics(...event('lang uid/met tekens', 'SUMMARY:A', 'DTSTART;VALUE=DATE:20270201', 'DTEND;VALUE=DATE:20270202'));
    expect((await dav('PUT', `${base}eigen-naam.ics`, body)).statusCode).toBe(201);
    expect((await dav('PROPFIND', base, '', { depth: '1' })).body).toContain(`${base}eigen-naam.ics`);
    const twice = await dav('PUT', `${base}andere.ics`, body);
    expect([twice.statusCode, twice.body.includes('no-uid-conflict')]).toEqual([403, true]);
  });

  it('bewaart wat alleen RawendOS kent', async () => {
    const ev = await api<AgendaEvent>('POST', '/api/agenda/events', { calendarId: calendar, title: 'Training', allDay: false, start: '2027-01-05T19:00', end: '2027-01-05T20:30', notes: 'Veld 2', bring: [{ id: 'a', text: 'Schoenen', done: false }], travelMinutes: 20, color: 'pink' });
    const path = (await dav('PROPFIND', base, '', { depth: '1' })).body.match(new RegExp(`${base}[^<]+\\.ics`))![0];
    const got = await dav('GET', path);
    expect(got.body).not.toContain('Schoenen');
    expect((await dav('PUT', path, got.body.replace('Training', 'Match'))).statusCode).toBe(204);
    const after = (await list())[0]!;
    expect(after).toMatchObject({ id: ev.id, title: 'Match', notes: 'Veld 2', travelMinutes: 20, color: 'pink' });
    expect(after.bring.map((b) => b.text)).toEqual(['Schoenen']);
  });

  it('verwerkt een reeks met een verschoven en een gewiste keer', async () => {
    const series = (...extra: string[]) => event('reeks', 'SUMMARY:Les', 'DTSTART;TZID=Europe/Brussels:20270104T090000', 'DTEND;TZID=Europe/Brussels:20270104T100000', 'RRULE:FREQ=WEEKLY;COUNT=4', ...extra);
    const moved = event('reeks', 'SUMMARY:Les', 'RECURRENCE-ID;TZID=Europe/Brussels:20270111T090000', 'DTSTART;TZID=Europe/Brussels:20270111T110000', 'DTEND;TZID=Europe/Brussels:20270111T120000');
    const url = `${base}reeks.ics`;
    expect((await dav('PUT', url, ics(...series('EXDATE;TZID=Europe/Brussels:20270118T090000'), ...moved))).statusCode).toBe(201);
    expect((await list()).map((e) => e.start)).toEqual(['2027-01-04T09:00', '2027-01-11T11:00', '2027-01-25T09:00']);
    // De gsm zet alles terug zoals het was.
    expect((await dav('PUT', url, ics(...series()))).statusCode).toBe(204);
    expect((await list()).map((e) => e.start)).toEqual(['2027-01-04T09:00', '2027-01-11T09:00', '2027-01-18T09:00', '2027-01-25T09:00']);
    // Een herhaling die wij niet kennen wordt geweigerd in plaats van stil verloren te gaan.
    const odd = await dav('PUT', `${base}raar.ics`, ics(...event('raar', 'SUMMARY:X', 'DTSTART:20270104T090000Z', 'DTEND:20270104T100000Z', 'RRULE:FREQ=HOURLY')));
    expect(odd.statusCode).toBe(403);
  });

  it('geeft de ctag alleen een nieuwe waarde als er iets verandert, en zoekt op periode', async () => {
    const ctag = async () => child(child(child(parseXml((await dav('PROPFIND', base, '<d:propfind xmlns:d="DAV:" xmlns:s="http://calendarserver.org/ns/"><d:prop><s:getctag/></d:prop></d:propfind>', { depth: '0' })).body), '{DAV:}response'), '{DAV:}propstat'), '{DAV:}prop')!.children[0]!.text;
    const before = await ctag();
    expect(await ctag()).toBe(before);
    const ev = await api<AgendaEvent>('POST', '/api/agenda/events', { calendarId: calendar, title: 'Wekelijks', allDay: false, start: '2027-01-05T19:00', end: '2027-01-05T20:00', rrule: 'FREQ=WEEKLY' });
    const after = await ctag();
    expect(after).not.toBe(before);
    expect((await dav('REPORT', base, query('20270601T000000Z', '20270701T000000Z'))).body).toContain('.ics');
    expect((await dav('REPORT', base, query('20261201T000000Z', '20261220T000000Z'))).body).not.toContain('.ics');
    const multiget = await dav('REPORT', base, `<c:calendar-multiget xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:d="DAV:"><d:prop><d:getetag/><c:calendar-data/></d:prop><d:href>${base}weg.ics</d:href></c:calendar-multiget>`);
    expect(multiget.body).toContain('404 Not Found');
    await api('DELETE', `/api/agenda/events/${ev.id}?scope=all`);
    expect(await ctag()).toBe(before);
  });

  it('toont alleen je eigen agenda’s en laat een gevolgde agenda met rust', async () => {
    const other = await addUser('gast');
    const theirs = (await api<Calendar[]>('GET', '/api/agenda/calendars', undefined, other))[0]!.id;
    expect((await dav('PROPFIND', `/dav/agendas/${theirs}/`)).statusCode).toBe(404);
    built.sqlite.prepare("UPDATE calendars SET kind = 'subscription' WHERE id = ?").run(calendar);
    expect((await dav('PUT', `${base}x.ics`, ics(...event('x', 'SUMMARY:X', 'DTSTART:20270104T090000Z')))).statusCode).toBe(403);
  });
});

describe('XML', () => {
  it('leest naamruimtes en weigert kapotte of kwaadwillige invoer', () => {
    expect(parseXml('<a xmlns="DAV:"><b:c xmlns:b="x" k="1 &lt; 2"><![CDATA[<ja>]]></b:c></a>')).toMatchObject({ name: '{DAV:}a', children: [{ name: '{x}c', attrs: { k: '1 < 2' }, text: '<ja>' }] });
    for (const bad of ['', '<a>', '<a></b>', '<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>', '<a b=c/>', '<a/><b/>']) expect(parseXml(bad), bad).toBeNull();
    expect(parseXml(`${'<a>'.repeat(5000)}`)).toBeNull();
    const start = Date.now();
    parseXml(`<a ${'b'.repeat(200_000)}`);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});
