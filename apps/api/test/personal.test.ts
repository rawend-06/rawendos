import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { parseQuickAdd, type AgendaEvent, type Calendar, type Task } from '@rawendos/shared';
import { buildApp } from '../src/app';
import type { PersonalService } from '../src/personal/service';
import { parseIcs, toIcs } from '../src/personal/ics';

let app: FastifyInstance;
let personal: PersonalService;
let cookie: string;
const PASSWORD = 'een-sterk-wachtwoord';

const login = async (username: string) => {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '192.168.1.20', payload: { username, password: PASSWORD } });
  const raw = res.headers['set-cookie'];
  return String(Array.isArray(raw) ? raw[0] : raw).split(';')[0]!;
};

beforeEach(async () => {
  const built = await buildApp({ env: 'test', dataDir: ':memory:', webDist: null, cookieSecure: false });
  app = built.app;
  personal = built.personal;
  const res = await app.inject({ method: 'POST', url: '/api/auth/setup', remoteAddress: '192.168.1.20', payload: { username: 'beheer', displayName: 'Beheer', password: PASSWORD } });
  const raw = res.headers['set-cookie'];
  cookie = String(Array.isArray(raw) ? raw[0] : raw).split(';')[0]!;
});
afterEach(() => app.close());

const api = async <T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown, as = cookie) => {
  const res = await app.inject({ method, url, payload: payload as never, headers: { cookie: as } });
  if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode}: ${res.body}`);
  return res.json() as T;
};

const calendarId = async () => (await api<Calendar[]>('GET', '/api/agenda/calendars'))[0]!.id;
const events = (from: string, to: string) => api<AgendaEvent[]>('GET', `/api/agenda/events?from=${from}&to=${to}`);

describe('agenda', () => {
  it('rolt een wekelijkse reeks uit en past één keer, volgende keren en alle keren aan', async () => {
    const cal = await calendarId();
    const ev = await api<AgendaEvent>('POST', '/api/agenda/events', { calendarId: cal, title: 'Sport', allDay: false, start: '2027-01-04T19:00', end: '2027-01-04T20:00', rrule: 'FREQ=WEEKLY;COUNT=6' });
    let list = await events('2027-01-01', '2027-02-28');
    expect(list.map((e) => e.start)).toEqual(['2027-01-04T19:00', '2027-01-11T19:00', '2027-01-18T19:00', '2027-01-25T19:00', '2027-02-01T19:00', '2027-02-08T19:00']);

    // Alleen deze keer: verschuiven naar 20:00
    await api('PATCH', `/api/agenda/events/${ev.id}`, { scope: 'this', occurrence: '2027-01-11T19:00', start: '2027-01-11T20:00', end: '2027-01-11T21:00' });
    list = await events('2027-01-01', '2027-02-28');
    expect(list.find((e) => e.occurrence === '2027-01-11T19:00')?.start).toBe('2027-01-11T20:00');
    expect(list).toHaveLength(6);

    // Deze en volgende: titel veranderen vanaf 25 januari (COUNT blijft kloppen)
    await api('PATCH', `/api/agenda/events/${ev.id}`, { scope: 'following', occurrence: '2027-01-25T19:00', title: 'Fitness' });
    list = await events('2027-01-01', '2027-02-28');
    expect(list.map((e) => `${e.start.slice(5, 10)} ${e.title}`)).toEqual(['01-04 Sport', '01-11 Sport', '01-18 Sport', '01-25 Fitness', '02-01 Fitness', '02-08 Fitness']);

    // Alle keren (van de eerste reeks): een uur later
    await api('PATCH', `/api/agenda/events/${ev.id}`, { scope: 'all', occurrence: '2027-01-04T19:00', start: '2027-01-04T18:00', end: '2027-01-04T19:30' });
    list = await events('2027-01-01', '2027-01-20');
    expect(list.map((e) => `${e.start.slice(5)}-${e.end.slice(11)}`)).toEqual(['01-04T18:00-19:30', '01-11T20:00-21:00', '01-18T18:00-19:30']);

    // Eén keer verwijderen
    const del = await api<{ undo: string | null }>('DELETE', `/api/agenda/events/${ev.id}?scope=this&occurrence=2027-01-18T18:00`);
    expect(del.undo).toBeNull();
    expect((await events('2027-01-01', '2027-01-20')).map((e) => e.start.slice(5, 10))).toEqual(['01-04', '01-11']);
  });

  it('hele-dag-afspraken, verwijderen en ongedaan maken', async () => {
    const cal = await calendarId();
    const ev = await api<AgendaEvent>('POST', '/api/agenda/events', { calendarId: cal, title: 'Vakantie', allDay: true, start: '2027-07-01', end: '2027-07-14' });
    expect(await events('2027-07-10', '2027-07-10')).toHaveLength(1);
    const { undo } = await api<{ undo: string }>('DELETE', `/api/agenda/events/${ev.id}`);
    expect(await events('2027-07-10', '2027-07-10')).toHaveLength(0);
    await api('POST', `/api/agenda/events/${undo}/restore`);
    expect(await events('2027-07-10', '2027-07-10')).toHaveLength(1);
    await expect(api('POST', '/api/agenda/events', { calendarId: cal, title: 'Fout', allDay: false, start: '2027-07-01T10:00', end: '2027-07-01T09:00' })).rejects.toThrow(/400/);
  });

  it('.ics: exporteren, opnieuw lezen en een gedeelde link met alleen "bezet"', async () => {
    const cal = await calendarId();
    await api('POST', '/api/agenda/events', {
      calendarId: cal,
      title: 'Tandarts; controle',
      allDay: false,
      start: '2027-03-02T14:00',
      end: '2027-03-02T14:30',
      location: 'Gent',
      reminders: [30],
      rrule: 'FREQ=MONTHLY;COUNT=3',
    });
    const res = await app.inject({ method: 'GET', url: `/api/agenda/calendars/${cal}/export`, headers: { cookie } });
    expect(res.body).toContain('SUMMARY:Tandarts\\; controle');
    expect(res.body).toContain('DTSTART;TZID=Europe/Brussels:20270302T140000');
    const back = parseIcs(res.body, 'Europe/Brussels');
    expect(back[0]).toMatchObject({ title: 'Tandarts; controle', start: '2027-03-02T14:00', end: '2027-03-02T14:30', location: 'Gent', reminders: [30], rrule: 'FREQ=MONTHLY;COUNT=3' });

    const shared = await api<Calendar>('PUT', `/api/agenda/calendars/${cal}/share`, { mode: 'busy' });
    const pub = await app.inject({ method: 'GET', url: `/api/public/agenda/${shared.shareToken}.ics` });
    expect(pub.statusCode).toBe(200);
    expect(pub.body).toContain('SUMMARY:Bezet');
    expect(pub.body).not.toContain('Tandarts');
    await api('PUT', `/api/agenda/calendars/${cal}/share`, { mode: null });
    expect((await app.inject({ method: 'GET', url: `/api/public/agenda/${shared.shareToken}.ics` })).statusCode).toBe(404);
  });

  it('leest een .ics van Google met UTC-tijden en importeert opnieuw zonder dubbels', async () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:abc@google.com',
      'DTSTART:20270615T080000Z',
      'DTEND:20270615T090000Z',
      'SUMMARY:Overleg',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:dag@google.com',
      'DTSTART;VALUE=DATE:20270616',
      'DTEND;VALUE=DATE:20270617',
      'SUMMARY:Verlof',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const parsed = parseIcs(ics, 'Europe/Brussels');
    // 08:00 UTC = 10:00 in de zomer in Brussel; hele dag: einde inbegrepen.
    expect(parsed.map((p) => [p.start, p.end])).toEqual([
      ['2027-06-15T10:00', '2027-06-15T11:00'],
      ['2027-06-16', '2027-06-16'],
    ]);
    const cal = await calendarId();
    expect((await api<{ count: number }>('POST', `/api/agenda/calendars/${cal}/import`, { ics })).count).toBe(2);
    await api('POST', `/api/agenda/calendars/${cal}/import`, { ics });
    expect(await events('2027-06-01', '2027-06-30')).toHaveLength(2);
    expect(toIcs('x', [], 'Europe/Brussels')).toContain('BEGIN:VTIMEZONE');
  });

  it('weigert abonnementen op de server zelf', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/agenda/subscriptions', headers: { cookie }, payload: { name: 'Lokaal', color: 'blue', url: 'http://127.0.0.1:4000/x.ics' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toMatch(/mag niet/);
    expect(await api<Calendar[]>('GET', '/api/agenda/calendars')).toHaveLength(1);
  });
});

describe('herinneringen en Morgen', () => {
  it('stuurt één herinnering op het juiste moment en een avondoverzicht', async () => {
    const cal = await calendarId();
    await api('POST', '/api/agenda/events', { calendarId: cal, title: 'Tandarts', allDay: false, start: '2027-05-11T09:00', end: '2027-05-11T09:30', reminders: [15], travelMinutes: 20, location: 'Gent' });
    await api('POST', '/api/tasks', { title: 'Brief posten', dueDate: '2027-05-11' });

    personal.tick('2027-05-10T20:59');
    personal.tick('2027-05-10T21:00');
    personal.tick('2027-05-10T21:01');
    personal.tick('2027-05-11T08:44');
    personal.tick('2027-05-11T08:45');
    personal.tick('2027-05-11T08:46');
    const { items } = await api<{ items: { kind: string; title: string; body: string }[] }>('GET', '/api/notifications');
    expect(items.map((n) => n.title).reverse()).toEqual(['Morgen: 1 afspraak en 1 taak', 'Om 09:00: Tandarts']);
    // Vertrekken = 9:00 - 20 min reistijd - 10 min marge
    expect(items[1]!.body).toBe('Vertrek om 08:30 voor Tandarts.');

    const day = await api<{ leave: { at: string } }>('GET', '/api/day?date=2027-05-11');
    expect(day.leave.at).toBe('2027-05-11T08:30');
  });
});

describe('taken, uitgaven en zoeken', () => {
  it('herhalende taak afvinken maakt de volgende, met subtaken', async () => {
    const t = await api<Task>('POST', '/api/tasks', { title: 'Planten water geven', dueDate: '2027-01-05', repeat: { freq: 'weekly', interval: 1 } });
    await api('POST', '/api/tasks', { title: 'Binnen', parentId: t.id });
    const { next } = await api<{ next: Task }>('PATCH', `/api/tasks/${t.id}`, { done: true });
    expect(next.dueDate).toBe('2027-01-12');
    const all = (await api<{ tasks: Task[] }>('GET', '/api/tasks')).tasks;
    expect(all.filter((x) => x.parentId === next.id).map((x) => x.title)).toEqual(['Binnen']);
    const cleared = await api<{ count: number; stamp: number }>('POST', '/api/tasks/clear-done', { listId: 'all' });
    expect(cleared.count).toBe(1);
    await api('POST', '/api/tasks/clear-done/undo', { stamp: cleared.stamp });
    expect((await api<{ tasks: Task[] }>('GET', '/api/tasks')).tasks.filter((x) => x.doneAt)).toHaveLength(1);
  });

  it('boekt vaste uitgaven één keer per maand en exporteert CSV', async () => {
    const month = personal.today().slice(0, 7);
    await api('POST', '/api/fixed-expenses', { amount: 1299, description: 'Netflix', day: 1 });
    await api('POST', '/api/expenses', { amount: 450, date: `${month}-01`, description: 'Koffie; groot' });
    const a = await api<{ summary: { spent: number }; expenses: unknown[] }>('GET', `/api/expenses?month=${month}`);
    const b = await api<{ summary: { spent: number }; expenses: unknown[] }>('GET', `/api/expenses?month=${month}`);
    expect(a.summary.spent).toBe(1749);
    expect(b.expenses).toHaveLength(2);
    const csv = await app.inject({ method: 'GET', url: `/api/expenses/export?from=${month}&to=${month}`, headers: { cookie } });
    expect(csv.body).toContain('"Koffie; groot"');
    expect(csv.body).toContain('12,99');
  });

  it('spaarpotjes: storten, opnemen, verplaatsen en ongedaan maken', async () => {
    type Data = { pots: { id: number; name: string; balance: number }[]; moves: { id: string }[] };
    const first = await api<Data>('GET', '/api/savings');
    expect(first.pots.map((p) => p.name)).toEqual(['Bij mijn ouders', 'Bij mezelf', 'Cash']);
    const [ouders, mezelf, cash] = first.pots.map((p) => p.id);
    const date = personal.today();
    await api('POST', '/api/savings/moves', { potId: cash, amount: 5000, date });
    await api('POST', '/api/savings/moves', { potId: cash, amount: -1250, date, note: 'cinema' });
    const [out] = await api<{ id: string }[]>('POST', '/api/savings/moves', { potId: cash, amount: 2000, date, toPotId: ouders });
    let d = await api<Data>('GET', '/api/savings');
    expect(d.pots.map((p) => p.balance)).toEqual([2000, 0, 1750]);
    // Een verplaatsing wissen haalt beide helften weg, en terugzetten brengt ze terug.
    await api('DELETE', `/api/savings/moves/${out!.id}`);
    d = await api<Data>('GET', '/api/savings');
    expect(d.pots.map((p) => p.balance)).toEqual([0, 0, 3750]);
    await api('POST', `/api/savings/moves/${out!.id}/restore`);
    d = await api<Data>('GET', '/api/savings');
    expect(d.pots.map((p) => p.balance)).toEqual([2000, 0, 1750]);
    // Verplaatsen naar hetzelfde potje of een potje van iemand anders mag niet.
    await expect(api('POST', '/api/savings/moves', { potId: cash, amount: 100, date, toPotId: cash })).rejects.toThrow(/400/);
    await expect(api('POST', '/api/savings/moves', { potId: 9999, amount: 100, date })).rejects.toThrow(/404/);
    expect(mezelf).toBeTypeOf('number');
  });

  it('zoekt in alles, maar alleen in je eigen spullen', async () => {
    await api('POST', '/api/notes', { title: 'Wifi-code', content: 'geheim123' });
    await api('POST', '/api/countdowns', { title: 'Wifi-feest', date: '2027-09-01' });
    expect((await api<{ kind: string }[]>('GET', '/api/search?q=wifi')).map((h) => h.kind).sort()).toEqual(['countdown', 'note']);

    await api('POST', '/api/users', { username: 'gast', displayName: 'Gast', password: PASSWORD, role: 'user' });
    const gast = await login('gast');
    expect(await api<unknown[]>('GET', '/api/search?q=wifi', undefined, gast)).toEqual([]);
    expect((await api<{ notes: unknown[] }>('GET', '/api/notes', undefined, gast)).notes).toEqual([]);
    const note = (await api<{ notes: { id: string }[] }>('GET', '/api/notes')).notes[0]!;
    const res = await app.inject({ method: 'PATCH', url: `/api/notes/${note.id}`, headers: { cookie: gast }, payload: { title: 'Overgenomen' } });
    expect(res.statusCode).toBe(404);
    // Gewone gebruikers mogen wel hun agenda-instellingen bewaren.
    expect((await app.inject({ method: 'GET', url: '/api/prefs/agenda.settings', headers: { cookie: gast } })).statusCode).toBe(200);
  });
});

describe('snel toevoegen', () => {
  it('begrijpt gewone zinnen', () => {
    const today = '2026-12-17';
    expect(parseQuickAdd('morgen 14u tandarts @Gent', today)).toMatchObject({ kind: 'event', title: 'Tandarts', date: '2026-12-18', time: '14:00', location: 'Gent' });
    expect(parseQuickAdd('€12,50 frituur #eten', today)).toMatchObject({ kind: 'expense', amount: 1250, labels: ['eten'] });
    expect(parseQuickAdd('volgende dinsdag 9u-10u30 overleg', today)).toMatchObject({ date: '2026-12-22', time: '09:00', endTime: '10:30' });
    expect(parseQuickAdd('aftellen vakantie 1 juli', today)).toMatchObject({ kind: 'countdown', date: '2027-07-01', title: 'Vakantie' });
  });
});
