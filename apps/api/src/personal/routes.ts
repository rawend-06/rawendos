import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  addMonths,
  calendarPatchSchema,
  calendarSchema,
  calendarShareSchema,
  countdownInputSchema,
  countdownPatchSchema,
  dayItemsSchema,
  deviceTitle,
  diffDays,
  eventDeleteSchema,
  eventInputSchema,
  eventPatchSchema,
  eventRangeSchema,
  expenseCategorySchema,
  expenseInputSchema,
  expensePatchSchema,
  fixedExpenseSchema,
  savingsMoveSchema,
  savingsPotSchema,
  localDateSchema,
  monthSchema,
  noteFolderSchema,
  noteInputSchema,
  notePatchSchema,
  subscriptionSchema,
  taskInputSchema,
  taskListSchema,
  taskPatchSchema,
  type ExpenseMonth,
  type SearchHit,
} from '@rawendos/shared';
import { isAdmin } from '../auth/plugin';
import { badRequest, notFound, parse } from '../lib/http';
import type { SiteStore } from '../hosting/store';
import type { DatabaseIndex } from '../databases/routes';
import type { ShareStore } from '../share/store';
import type { NetworkStore } from '../network/store';
import { geocode } from './fetch';
import { parseIcs, toIcs } from './ics';
import { readPref, type PersonalService } from './service';

const uuidParams = z.object({ id: z.string().uuid() });
const intParams = z.object({ id: z.coerce.number().int().positive() });
const user = (req: FastifyRequest) => req.auth!.user.id;

/** Bestandsnaam veilig maken voor een download. */
const fileName = (name: string) => name.replace(/[^\p{L}\p{N} _.-]+/gu, '').trim().slice(0, 60) || 'agenda';

export function personalRoutes(app: FastifyInstance, deps: { personal: PersonalService; sites: SiteStore; network: NetworkStore; shares: ShareStore; databases: DatabaseIndex }) {
  const { personal } = deps;
  const { agenda, tasks, notes, countdowns, expenses, savings, dayItems } = personal;
  const { sqlite } = personal;

  // ---------------------------------------------------------------- agenda's

  app.get('/api/agenda/calendars', (req) => agenda.calendars(user(req)));

  app.post('/api/agenda/calendars', (req) => agenda.createCalendar(user(req), parse(calendarSchema, req.body)));

  app.post('/api/agenda/subscriptions', async (req) => {
    const input = parse(subscriptionSchema, req.body);
    const cal = agenda.createCalendar(user(req), input);
    try {
      await personal.sync(cal.id, user(req), isAdmin(req));
    } catch (error) {
      agenda.deleteCalendar(user(req), cal.id);
      throw badRequest(`Abonneren lukte niet: ${error instanceof Error ? error.message : 'onbekende fout'}`);
    }
    return agenda.calendar(user(req), cal.id);
  });

  app.patch('/api/agenda/calendars/:id', (req) => agenda.updateCalendar(user(req), parse(intParams, req.params).id, parse(calendarPatchSchema, req.body)));

  app.delete('/api/agenda/calendars/:id', (req) => {
    agenda.deleteCalendar(user(req), parse(intParams, req.params).id);
    return { ok: true };
  });

  app.post('/api/agenda/calendars/:id/sync', async (req) => {
    const { id } = parse(intParams, req.params);
    try {
      const result = await personal.sync(id, user(req), isAdmin(req));
      return { ...result, calendar: agenda.calendar(user(req), id) };
    } catch (error) {
      throw badRequest(error instanceof Error ? error.message : 'Bijwerken mislukt.');
    }
  });

  app.put('/api/agenda/calendars/:id/share', (req) => agenda.share(user(req), parse(intParams, req.params).id, parse(calendarShareSchema, req.body).mode));
  app.post('/api/agenda/calendars/:id/share/renew', (req) => agenda.renewShare(user(req), parse(intParams, req.params).id));

  app.get('/api/agenda/calendars/:id/export', (req, reply) => {
    const cal = agenda.calendar(user(req), parse(intParams, req.params).id);
    const ics = toIcs(cal.name, agenda.rowsOf(cal.id), personal.timeZone);
    return reply
      .header('Content-Type', 'text/calendar; charset=utf-8')
      .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName(cal.name))}.ics`)
      .send(ics);
  });

  app.post('/api/agenda/calendars/:id/import', { bodyLimit: 12 * 1024 * 1024 }, (req) => {
    const cal = agenda.calendar(user(req), parse(intParams, req.params).id);
    if (cal.kind !== 'local') throw badRequest('Importeren kan alleen in een eigen agenda.');
    const { ics } = parse(z.object({ ics: z.string().min(1).max(11 * 1024 * 1024) }), req.body);
    let events;
    try {
      events = parseIcs(ics, personal.timeZone);
    } catch (error) {
      throw badRequest(error instanceof Error ? error.message : 'Dit bestand kan ik niet lezen.');
    }
    if (!events.length) throw badRequest('Er staan geen afspraken in dit bestand.');
    return { count: agenda.importEvents(user(req), cal.id, events) };
  });

  /** Alleen-lezen-link voor andere agenda-apps (zonder inloggen; de link zelf is het geheim). */
  app.get('/api/public/agenda/:file', { config: { public: true, rateLimit: { max: 60, timeWindow: '1 minute' } } }, (req, reply) => {
    const { file } = parse(z.object({ file: z.string().regex(/^[A-Za-z0-9_-]{20,64}(\.ics)?$/) }), req.params);
    const cal = agenda.calendarByToken(file.replace(/\.ics$/, ''));
    if (!cal) throw notFound('Deze link werkt niet (meer).');
    const ics = toIcs(cal.shareMode === 'busy' ? 'Bezet' : cal.name, agenda.rowsOf(cal.id), personal.timeZone, { busy: cal.shareMode === 'busy' });
    return reply.header('Content-Type', 'text/calendar; charset=utf-8').header('Cache-Control', 'private, max-age=300').send(ics);
  });

  // ---------------------------------------------------------------- afspraken

  app.get('/api/agenda/events', (req) => {
    const { from, to } = parse(eventRangeSchema, req.query);
    if (to < from || diffDays(from, to) > 400) throw badRequest('Kies een periode van maximaal 400 dagen.');
    return agenda.range(user(req), from, to);
  });

  app.post('/api/agenda/events', (req) => agenda.create(user(req), parse(eventInputSchema, req.body)));

  app.get('/api/agenda/events/:id', (req) => agenda.get(user(req), parse(uuidParams, req.params).id));

  app.patch('/api/agenda/events/:id', (req) => {
    agenda.update(user(req), parse(uuidParams, req.params).id, parse(eventPatchSchema, req.body));
    return { ok: true };
  });

  app.delete('/api/agenda/events/:id', (req) => {
    const { scope, occurrence } = parse(eventDeleteSchema, req.query);
    return agenda.remove(user(req), parse(uuidParams, req.params).id, scope, occurrence);
  });

  app.post('/api/agenda/events/:id/restore', (req) => {
    agenda.restore(user(req), parse(uuidParams, req.params).id);
    return { ok: true };
  });

  app.get('/api/agenda/geocode', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const { q } = parse(z.object({ q: z.string().trim().min(2).max(300) }), req.query);
    try {
      return { place: await geocode(sqlite, q) };
    } catch {
      return { place: null };
    }
  });

  // ---------------------------------------------------------------- dag (Morgen / Vandaag)

  app.get('/api/day', (req) => {
    const { date } = parse(z.object({ date: localDateSchema.optional() }), req.query);
    return personal.day(user(req), date ?? personal.today());
  });

  app.put('/api/day/:date/items', (req) => {
    const { date } = parse(z.object({ date: localDateSchema }), req.params);
    dayItems.set(user(req), date, parse(dayItemsSchema, req.body).items);
    return { items: dayItems.get(user(req), date) };
  });

  // ---------------------------------------------------------------- taken

  app.get('/api/tasks', (req) => ({ lists: tasks.lists(user(req)), tasks: tasks.all(user(req)) }));
  app.post('/api/tasks', (req) => tasks.create(user(req), parse(taskInputSchema, req.body)));
  app.patch('/api/tasks/:id', (req) => tasks.update(user(req), parse(uuidParams, req.params).id, parse(taskPatchSchema, req.body)));
  app.delete('/api/tasks/:id', (req) => {
    tasks.remove(user(req), parse(uuidParams, req.params).id);
    return { ok: true };
  });
  app.post('/api/tasks/:id/restore', (req) => {
    tasks.restore(user(req), parse(uuidParams, req.params).id);
    return { ok: true };
  });
  app.post('/api/tasks/clear-done', (req) => {
    const { listId } = parse(z.object({ listId: z.union([z.number().int().positive(), z.null(), z.literal('all')]) }), req.body);
    return tasks.clearDone(user(req), listId);
  });
  app.post('/api/tasks/clear-done/undo', (req) => {
    tasks.undoClear(user(req), parse(z.object({ stamp: z.number().int().positive() }), req.body).stamp);
    return { ok: true };
  });

  app.post('/api/task-lists', (req) => tasks.createList(user(req), parse(taskListSchema, req.body)));
  app.put('/api/task-lists/:id', (req) => tasks.updateList(user(req), parse(intParams, req.params).id, parse(taskListSchema, req.body)));
  app.delete('/api/task-lists/:id', (req) => {
    tasks.deleteList(user(req), parse(intParams, req.params).id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- notities

  app.get('/api/notes', (req) => ({ folders: notes.folders(user(req)), notes: notes.all(user(req)) }));
  app.post('/api/notes', { bodyLimit: 1024 * 1024 }, (req) => notes.create(user(req), parse(noteInputSchema, req.body)));
  app.patch('/api/notes/:id', { bodyLimit: 1024 * 1024 }, (req) => notes.update(user(req), parse(uuidParams, req.params).id, parse(notePatchSchema, req.body)));
  app.delete('/api/notes/:id', (req) => {
    notes.remove(user(req), parse(uuidParams, req.params).id);
    return { ok: true };
  });
  app.post('/api/notes/:id/restore', (req) => {
    notes.restore(user(req), parse(uuidParams, req.params).id);
    return { ok: true };
  });
  app.post('/api/note-folders', (req) => notes.createFolder(user(req), parse(noteFolderSchema, req.body).name));
  app.put('/api/note-folders/:id', (req) => notes.renameFolder(user(req), parse(intParams, req.params).id, parse(noteFolderSchema, req.body).name));
  app.delete('/api/note-folders/:id', (req) => {
    notes.deleteFolder(user(req), parse(intParams, req.params).id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- aftellen

  app.get('/api/countdowns', (req) => countdowns.all(user(req)));
  app.post('/api/countdowns', (req) => countdowns.create(user(req), parse(countdownInputSchema, req.body)));
  app.patch('/api/countdowns/:id', (req) => countdowns.update(user(req), parse(uuidParams, req.params).id, parse(countdownPatchSchema, req.body)));
  app.delete('/api/countdowns/:id', (req) => {
    countdowns.remove(user(req), parse(uuidParams, req.params).id);
    return { ok: true };
  });
  app.post('/api/countdowns/:id/restore', (req) => {
    countdowns.restore(user(req), parse(uuidParams, req.params).id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- uitgaven

  app.get('/api/expenses', (req) => {
    const today = personal.today();
    const { month } = parse(z.object({ month: monthSchema.default(today.slice(0, 7)) }), req.query);
    const userId = user(req);
    expenses.bookFixed(userId, today);
    const list = expenses.month(userId, month);
    const byCategory = new Map<number | null, number>();
    for (const e of list) byCategory.set(e.categoryId, (byCategory.get(e.categoryId) ?? 0) + e.amount);
    const firstMonth = addMonths(`${month}-01`, -5);
    const totals = new Map<string, number>();
    for (const e of expenses.between(userId, firstMonth, `${month}-31`)) totals.set(e.date.slice(0, 7), (totals.get(e.date.slice(0, 7)) ?? 0) + e.amount);
    const history = Array.from({ length: 6 }, (_, i) => addMonths(firstMonth, i).slice(0, 7)).map((m) => ({ month: m, spent: totals.get(m) ?? 0 }));
    const summary: ExpenseMonth = {
      month,
      budget: readPref(sqlite, userId, 'expenses.settings')?.budget ?? null,
      spent: list.reduce((s, e) => s + e.amount, 0),
      byCategory: [...byCategory].map(([categoryId, spent]) => ({ categoryId, spent })).sort((a, b) => b.spent - a.spent),
      history,
    };
    return { summary, expenses: list, categories: expenses.categories(userId), fixed: expenses.fixed(userId) };
  });

  app.post('/api/expenses', (req) => expenses.create(user(req), parse(expenseInputSchema, req.body)));
  app.patch('/api/expenses/:id', (req) => expenses.update(user(req), parse(uuidParams, req.params).id, parse(expensePatchSchema, req.body)));
  app.delete('/api/expenses/:id', (req) => {
    expenses.remove(user(req), parse(uuidParams, req.params).id);
    return { ok: true };
  });
  app.post('/api/expenses/:id/restore', (req) => {
    expenses.restore(user(req), parse(uuidParams, req.params).id);
    return { ok: true };
  });

  app.post('/api/expense-categories', (req) => expenses.createCategory(user(req), parse(expenseCategorySchema, req.body)));
  app.put('/api/expense-categories/:id', (req) => expenses.updateCategory(user(req), parse(intParams, req.params).id, parse(expenseCategorySchema, req.body)));
  app.delete('/api/expense-categories/:id', (req) => {
    expenses.deleteCategory(user(req), parse(intParams, req.params).id);
    return { ok: true };
  });

  app.post('/api/fixed-expenses', (req) => {
    const created = expenses.createFixed(user(req), parse(fixedExpenseSchema, req.body), personal.today().slice(0, 7));
    expenses.bookFixed(user(req), personal.today());
    return created;
  });
  app.put('/api/fixed-expenses/:id', (req) => expenses.updateFixed(user(req), parse(uuidParams, req.params).id, parse(fixedExpenseSchema, req.body)));
  app.delete('/api/fixed-expenses/:id', (req) => {
    expenses.deleteFixed(user(req), parse(uuidParams, req.params).id);
    return { ok: true };
  });

  /** CSV voor Excel (Belgische instelling: puntkomma en komma als decimaalteken). */
  // ---------------------------------------------------------------- sparen
  app.get('/api/savings', (req) => ({ pots: savings.pots(user(req)), moves: savings.moves(user(req)) }));
  app.post('/api/savings/pots', (req) => savings.createPot(user(req), parse(savingsPotSchema, req.body)));
  app.put('/api/savings/pots/:id', (req) => savings.updatePot(user(req), parse(intParams, req.params).id, parse(savingsPotSchema, req.body)));
  app.delete('/api/savings/pots/:id', (req) => {
    savings.deletePot(user(req), parse(intParams, req.params).id);
    return { ok: true };
  });
  app.post('/api/savings/moves', (req) => savings.addMove(user(req), parse(savingsMoveSchema, req.body)));
  app.delete('/api/savings/moves/:id', (req) => {
    savings.removeMove(user(req), parse(uuidParams, req.params).id);
    return { ok: true };
  });
  app.post('/api/savings/moves/:id/restore', (req) => {
    savings.restoreMove(user(req), parse(uuidParams, req.params).id);
    return { ok: true };
  });

  app.get('/api/expenses/export', (req, reply) => {
    const { from, to } = parse(z.object({ from: monthSchema, to: monthSchema }), req.query);
    const userId = user(req);
    const cats = new Map(expenses.categories(userId).map((c) => [c.id, c.name]));
    const cell = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const rows = expenses.between(userId, `${from}-01`, `${to}-31`).map((e) =>
      [e.date, cell(e.description), cell(e.categoryId ? (cats.get(e.categoryId) ?? '') : ''), (e.amount / 100).toFixed(2).replace('.', ','), e.fixedId ? 'vast' : ''].join(';'),
    );
    const csv = '﻿' + ['Datum;Omschrijving;Categorie;Bedrag (EUR);Soort', ...rows].join('\r\n') + '\r\n';
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="uitgaven-${from}${from === to ? '' : `-tot-${to}`}.csv"`)
      .send(csv);
  });

  // ---------------------------------------------------------------- zoeken (Ctrl+K)

  app.get('/api/search', async (req) => {
    const { q } = parse(z.object({ q: z.string().trim().min(2).max(100) }), req.query);
    const userId = user(req);
    const euro = (c: number) => `€ ${(c / 100).toFixed(2).replace('.', ',')}`;
    const nl = (d: string) => d.slice(0, 10).split('-').reverse().join('/') + (d.length > 10 ? ` ${d.slice(11, 16)}` : '');
    const hits: SearchHit[] = [
      ...agenda.search(userId, q).map((e) => ({ kind: 'event' as const, id: e.id, title: e.title, detail: [nl(e.start), e.location].filter(Boolean).join(' · '), date: e.start.slice(0, 10) })),
      ...tasks.search(userId, q).map((t) => ({ kind: 'task' as const, id: t.id, title: t.title, detail: t.doneAt ? 'Afgewerkt' : t.dueDate ? `Te doen op ${nl(t.dueDate)}` : 'Taak', date: t.dueDate })),
      ...notes.search(userId, q).map((n) => ({ kind: 'note' as const, id: n.id, title: n.title || n.content.split('\n')[0]!.replace(/^[#\-*\s[\]x]+/, '').slice(0, 80) || 'Notitie', detail: 'Notitie', date: null })),
      ...expenses.search(userId, q).map((e) => ({ kind: 'expense' as const, id: e.id, title: e.description || 'Uitgave', detail: `${euro(e.amount)} · ${nl(e.date)}`, date: e.date })),
      ...countdowns.search(userId, q).map((c) => ({ kind: 'countdown' as const, id: c.id, title: c.title, detail: `Aftellen tot ${nl(c.date)}`, date: c.date })),
      ...deps.shares.search(userId, q).map((f) => ({ kind: 'share' as const, id: f.id, title: f.name, detail: 'Gedeeld bestand', date: null })),
    ];
    if (isAdmin(req)) {
      const needle = q.toLowerCase();
      for (const s of deps.sites.list().filter((s) => s.name.toLowerCase().includes(needle) || s.domain?.toLowerCase().includes(needle)).slice(0, 5)) {
        hits.push({ kind: 'site', id: s.name, title: s.name, detail: s.domain ?? 'Website', date: null });
      }
    }
    if (isAdmin(req)) {
      const needle = q.toLowerCase();
      for (const d of deps.network.devices(null).filter((d) => [d.name, d.hostname, d.ip, d.mac].some((v) => v?.toLowerCase().includes(needle))).slice(0, 5)) {
        hits.push({ kind: 'device', id: d.mac, title: deviceTitle(d), detail: d.ip ?? d.mac, date: null });
      }
      for (const d of await deps.databases.search(q)) hits.push({ kind: 'database', id: JSON.stringify([d.server, d.name]), title: d.short, detail: `Database · ${d.label}`, date: null });
    }
    return hits;
  });
}
