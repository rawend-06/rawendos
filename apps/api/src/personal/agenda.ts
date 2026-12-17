import { randomBytes, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  addDays,
  addMinutes,
  datePart,
  diffDays,
  diffMinutes,
  timePart,
  type AgendaEvent,
  type Calendar,
  type ColorName,
  type EventInput,
  type EventPatch,
  type EditScope,
  type LocalDate,
} from '@rawendos/shared';
import { badRequest, notFound } from '../lib/http';
import { countBefore, durationOf, endFrom, endRuleBefore, expand, overlaps, reduceCount, validRule } from './recurrence';

interface CalendarRow {
  id: number;
  user_id: number;
  name: string;
  color: ColorName;
  kind: 'local' | 'subscription';
  url: string | null;
  last_sync_at: number | null;
  sync_error: string | null;
  share_token: string | null;
  share_mode: 'full' | 'busy' | null;
  visible: number;
}

export interface EventRow {
  id: string;
  user_id: number;
  calendar_id: number;
  uid: string;
  title: string;
  all_day: number;
  start: string;
  end: string;
  location: string;
  travel_minutes: number | null;
  reminders: string;
  bring: string;
  notes: string;
  url: string;
  attendees: string;
  labels: string;
  color: ColorName | null;
  status: EventInput['status'];
  busy: number;
  rrule: string | null;
  exdates: string;
  parent_id: string | null;
  original_start: string | null;
  kind: 'event' | 'shift';
  deleted_at: number | null;
}

const toCalendar = (r: CalendarRow): Calendar => ({
  id: r.id,
  name: r.name,
  color: r.color,
  kind: r.kind,
  url: r.url,
  lastSyncAt: r.last_sync_at,
  syncError: r.sync_error,
  shareToken: r.share_token,
  shareMode: r.share_mode,
  visible: !!r.visible,
});

export const rowInput = (r: EventRow): EventInput => ({
  calendarId: r.calendar_id,
  title: r.title,
  allDay: !!r.all_day,
  start: r.start,
  end: r.end,
  location: r.location,
  travelMinutes: r.travel_minutes,
  reminders: JSON.parse(r.reminders) as number[],
  bring: JSON.parse(r.bring) as EventInput['bring'],
  notes: r.notes,
  url: r.url,
  attendees: JSON.parse(r.attendees) as string[],
  labels: JSON.parse(r.labels) as string[],
  color: r.color,
  status: r.status,
  busy: !!r.busy,
  rrule: r.rrule,
  kind: r.kind,
});

/** Een afspraak zoals hij in de database komt (velden in snake_case). */
function columns(e: EventInput) {
  return {
    calendar_id: e.calendarId,
    title: e.title,
    all_day: e.allDay ? 1 : 0,
    start: e.start,
    end: e.end,
    location: e.location,
    travel_minutes: e.travelMinutes,
    reminders: JSON.stringify([...new Set(e.reminders)].sort((a, b) => a - b)),
    bring: JSON.stringify(e.bring),
    notes: e.notes,
    url: e.url,
    attendees: JSON.stringify(e.attendees),
    labels: JSON.stringify(e.labels),
    color: e.color,
    status: e.status,
    busy: e.busy ? 1 : 0,
    rrule: e.rrule,
    kind: e.kind,
  };
}

/** Een geïmporteerde afspraak (uit een .ics-bestand of abonnement). */
export interface ParsedEvent extends EventInput {
  uid: string;
  exdates: string[];
  /** Bij een aangepaste keer van een reeks: welke keer. */
  recurrenceId: string | null;
}

export class AgendaStore {
  constructor(private readonly sqlite: Database.Database) {}

  // ---------------------------------------------------------------- agenda's

  calendars(userId: number): Calendar[] {
    this.ensureDefault(userId);
    return (this.sqlite.prepare('SELECT * FROM calendars WHERE user_id = ? ORDER BY sort, id').all(userId) as CalendarRow[]).map(toCalendar);
  }

  /** Elke gebruiker heeft minstens één eigen agenda. */
  ensureDefault(userId: number): number {
    const row = this.sqlite.prepare("SELECT id FROM calendars WHERE user_id = ? AND kind = 'local' ORDER BY sort, id LIMIT 1").get(userId) as { id: number } | undefined;
    if (row) return row.id;
    return Number(this.sqlite.prepare("INSERT INTO calendars (user_id, name, color, kind, created_at) VALUES (?, 'Persoonlijk', 'blue', 'local', ?)").run(userId, Date.now()).lastInsertRowid);
  }

  calendar(userId: number, id: number): Calendar {
    const row = this.sqlite.prepare('SELECT * FROM calendars WHERE id = ? AND user_id = ?').get(id, userId) as CalendarRow | undefined;
    if (!row) throw notFound('Deze agenda bestaat niet.');
    return toCalendar(row);
  }

  createCalendar(userId: number, input: { name: string; color: ColorName; url?: string }): Calendar {
    const sort = (this.sqlite.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM calendars WHERE user_id = ?').get(userId) as { n: number }).n;
    const id = Number(
      this.sqlite
        .prepare('INSERT INTO calendars (user_id, name, color, kind, url, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(userId, input.name, input.color, input.url ? 'subscription' : 'local', input.url ?? null, sort, Date.now()).lastInsertRowid,
    );
    return this.calendar(userId, id);
  }

  updateCalendar(userId: number, id: number, patch: { name?: string; color?: ColorName; visible?: boolean }): Calendar {
    const cal = this.calendar(userId, id);
    this.sqlite
      .prepare('UPDATE calendars SET name = ?, color = ?, visible = ? WHERE id = ?')
      .run(patch.name ?? cal.name, patch.color ?? cal.color, (patch.visible ?? cal.visible) ? 1 : 0, id);
    return this.calendar(userId, id);
  }

  deleteCalendar(userId: number, id: number) {
    const cal = this.calendar(userId, id);
    if (cal.kind === 'local') {
      const { n } = this.sqlite.prepare("SELECT COUNT(*) AS n FROM calendars WHERE user_id = ? AND kind = 'local'").get(userId) as { n: number };
      if (n <= 1) throw badRequest('Je hebt minstens één eigen agenda nodig.');
    }
    this.sqlite.prepare('DELETE FROM calendars WHERE id = ?').run(id);
  }

  /** Alleen-lezen-link aan of uit zetten (nieuwe link bij elke keer aanzetten). */
  share(userId: number, id: number, mode: 'full' | 'busy' | null): Calendar {
    const cal = this.calendar(userId, id);
    const token = mode ? (cal.shareToken ?? randomBytes(24).toString('base64url')) : null;
    this.sqlite.prepare('UPDATE calendars SET share_token = ?, share_mode = ? WHERE id = ?').run(token, mode, id);
    return this.calendar(userId, id);
  }

  renewShare(userId: number, id: number): Calendar {
    const cal = this.calendar(userId, id);
    if (!cal.shareMode) throw badRequest('Deze agenda wordt niet gedeeld.');
    this.sqlite.prepare('UPDATE calendars SET share_token = ? WHERE id = ?').run(randomBytes(24).toString('base64url'), id);
    return this.calendar(userId, id);
  }

  calendarByToken(token: string): (Calendar & { userId: number }) | null {
    const row = this.sqlite.prepare('SELECT * FROM calendars WHERE share_token = ? AND share_mode IS NOT NULL').get(token) as CalendarRow | undefined;
    return row ? { ...toCalendar(row), userId: row.user_id } : null;
  }

  subscriptions(): (Calendar & { userId: number })[] {
    return (this.sqlite.prepare("SELECT * FROM calendars WHERE kind = 'subscription'").all() as CalendarRow[]).map((r) => ({ ...toCalendar(r), userId: r.user_id }));
  }

  setSyncResult(id: number, error: string | null) {
    this.sqlite.prepare('UPDATE calendars SET last_sync_at = ?, sync_error = ? WHERE id = ?').run(Date.now(), error, id);
  }

  // ---------------------------------------------------------------- afspraken lezen

  private row(userId: number, id: string): EventRow {
    const row = this.sqlite.prepare('SELECT * FROM events WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(id, userId) as EventRow | undefined;
    if (!row) throw notFound('Deze afspraak bestaat niet (meer).');
    return row;
  }

  private readOnlyCalendars(userId: number) {
    return new Set((this.sqlite.prepare("SELECT id FROM calendars WHERE user_id = ? AND kind = 'subscription'").all(userId) as { id: number }[]).map((r) => r.id));
  }

  /** Alle keren dat er iets gebeurt tussen twee datums (beide inbegrepen). */
  range(userId: number, from: LocalDate, to: LocalDate, opts: { calendarId?: number; reminders?: boolean } = {}): AgendaEvent[] {
    const readOnly = this.readOnlyCalendars(userId);
    const rows = this.sqlite
      .prepare(
        `SELECT * FROM events WHERE user_id = ? AND deleted_at IS NULL AND start < ? AND (rrule IS NOT NULL OR end >= ?) ${opts.calendarId ? 'AND calendar_id = ?' : ''}`,
      )
      .all(...([userId, `${addDays(to, 1)}`, from, ...(opts.calendarId ? [opts.calendarId] : [])] as unknown[])) as EventRow[];
    return this.instances(rows, from, to, readOnly);
  }

  /** Reeksen uitrollen en aangepaste keren erin zetten. */
  instances(rows: EventRow[], from: LocalDate, to: LocalDate, readOnly = new Set<number>()): AgendaEvent[] {
    const out: AgendaEvent[] = [];
    const overridden = new Map<string, Set<string>>();
    for (const r of rows) {
      if (r.parent_id && r.original_start) {
        if (!overridden.has(r.parent_id)) overridden.set(r.parent_id, new Set());
        overridden.get(r.parent_id)!.add(r.original_start);
      }
    }
    for (const r of rows) {
      const input = rowInput(r);
      const base = { ...input, id: r.id, readOnly: readOnly.has(r.calendar_id) };
      if (r.parent_id) {
        if (overlaps(r.start, r.end, !!r.all_day, from, to)) out.push({ ...base, rrule: null, key: `${r.parent_id}:${r.original_start}`, occurrence: r.original_start, recurring: true });
      } else if (r.rrule) {
        const skip = new Set([...(JSON.parse(r.exdates) as string[]), ...(overridden.get(r.id) ?? [])]);
        const duration = durationOf(r.start, r.end, !!r.all_day);
        for (const s of expand(r.rrule, r.start, r.end, !!r.all_day, from, to, skip)) {
          out.push({ ...base, start: s, end: endFrom(s, duration, !!r.all_day), key: `${r.id}:${s}`, occurrence: s, recurring: true });
        }
      } else if (overlaps(r.start, r.end, !!r.all_day, from, to)) {
        out.push({ ...base, key: r.id, occurrence: null, recurring: false });
      }
    }
    return out.sort((a, b) => (a.allDay === b.allDay ? a.start.localeCompare(b.start) : a.allDay ? -1 : 1));
  }

  /** Alle rijen van één agenda (voor export en delen). */
  rowsOf(calendarId: number): EventRow[] {
    return this.sqlite.prepare('SELECT * FROM events WHERE calendar_id = ? AND deleted_at IS NULL ORDER BY start').all(calendarId) as EventRow[];
  }

  search(userId: number, q: string, limit = 8): AgendaEvent[] {
    const like = `%${q.replace(/[%_]/g, (c) => `\\${c}`)}%`;
    const rows = this.sqlite
      .prepare(
        "SELECT * FROM events WHERE user_id = ? AND deleted_at IS NULL AND parent_id IS NULL AND (title LIKE ? ESCAPE '\\' OR location LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\' OR labels LIKE ? ESCAPE '\\') ORDER BY start DESC LIMIT ?",
      )
      .all(userId, like, like, like, like, limit) as EventRow[];
    const readOnly = this.readOnlyCalendars(userId);
    return rows.map((r) => ({ ...rowInput(r), id: r.id, key: r.id, occurrence: null, recurring: !!r.rrule, readOnly: readOnly.has(r.calendar_id) }));
  }

  // ---------------------------------------------------------------- afspraken schrijven

  private assertWritable(userId: number, calendarId: number) {
    const cal = this.calendar(userId, calendarId);
    if (cal.kind === 'subscription') throw badRequest('Een abonnement kan je niet aanpassen; het komt van een andere agenda.');
  }

  private insert(userId: number, e: EventInput, extra: { uid?: string; exdates?: string[]; parentId?: string | null; originalStart?: string | null } = {}): string {
    if (e.rrule && !validRule(e.rrule)) throw badRequest('Deze herhaling begrijp ik niet.');
    const id = randomUUID();
    const c = columns(e);
    const now = Date.now();
    this.sqlite
      .prepare(
        `INSERT INTO events (id, user_id, calendar_id, uid, title, all_day, start, end, location, travel_minutes, reminders, bring, notes, url, attendees, labels, color, status, busy, rrule, exdates, parent_id, original_start, kind, created_at, updated_at)
         VALUES (@id, @user_id, @calendar_id, @uid, @title, @all_day, @start, @end, @location, @travel_minutes, @reminders, @bring, @notes, @url, @attendees, @labels, @color, @status, @busy, @rrule, @exdates, @parent_id, @original_start, @kind, @now, @now)`,
      )
      .run({ ...c, id, user_id: userId, uid: extra.uid ?? `${id}@rawendos`, exdates: JSON.stringify(extra.exdates ?? []), parent_id: extra.parentId ?? null, original_start: extra.originalStart ?? null, now });
    return id;
  }

  private write(id: string, e: EventInput, exdates?: string[]) {
    if (e.rrule && !validRule(e.rrule)) throw badRequest('Deze herhaling begrijp ik niet.');
    const c = columns(e);
    this.sqlite
      .prepare(
        `UPDATE events SET calendar_id=@calendar_id, title=@title, all_day=@all_day, start=@start, end=@end, location=@location, travel_minutes=@travel_minutes, reminders=@reminders, bring=@bring, notes=@notes, url=@url, attendees=@attendees, labels=@labels, color=@color, status=@status, busy=@busy, rrule=@rrule, kind=@kind, updated_at=@now ${exdates ? ', exdates=@exdates' : ''} WHERE id=@id`,
      )
      .run({ ...c, id, now: Date.now(), ...(exdates ? { exdates: JSON.stringify(exdates) } : {}) });
  }

  create(userId: number, input: EventInput): AgendaEvent {
    this.assertWritable(userId, input.calendarId);
    const id = this.insert(userId, input);
    return { ...input, id, key: input.rrule ? `${id}:${input.start}` : id, occurrence: input.rrule ? input.start : null, recurring: !!input.rrule, readOnly: false };
  }

  get(userId: number, id: string): EventInput & { id: string } {
    return { ...rowInput(this.row(userId, id)), id };
  }

  /** Aanpassen; bij herhaling volgens `scope` (alleen deze, deze en volgende, of alle keren). */
  update(userId: number, id: string, patch: EventPatch): void {
    let row = this.row(userId, id);
    let { scope, occurrence } = patch;
    const { scope: _s, occurrence: _o, ...fields } = patch;
    if (fields.calendarId !== undefined) this.assertWritable(userId, fields.calendarId);
    this.assertWritable(userId, row.calendar_id);

    // Een apart aangepaste keer: "alleen deze" past die rij aan, de rest gaat naar de reeks.
    if (row.parent_id) {
      if (scope === 'this') return this.write(row.id, { ...rowInput(row), ...fields, rrule: null });
      occurrence = row.original_start;
      row = this.row(userId, row.parent_id);
    }

    const current = rowInput(row);
    if (!row.rrule || !occurrence) return this.write(row.id, { ...current, ...fields });

    const allDay = !!row.all_day;
    const duration = durationOf(row.start, row.end, allDay);
    const occEnd = endFrom(occurrence, duration, allDay);

    if (scope === 'this') {
      const existing = this.sqlite.prepare('SELECT id FROM events WHERE parent_id = ? AND original_start = ? AND deleted_at IS NULL').get(row.id, occurrence) as { id: string } | undefined;
      const value: EventInput = { ...current, start: occurrence, end: occEnd, ...fields, rrule: null };
      if (existing) this.write(existing.id, value);
      else this.insert(userId, value, { uid: row.uid, parentId: row.id, originalStart: occurrence });
      return;
    }

    if (scope === 'following' && occurrence !== row.start) {
      const tx = this.sqlite.transaction(() => {
        const used = /COUNT=/.test(row.rrule!) ? countBefore(row.rrule!, row.start, allDay, occurrence!) : 0;
        const exdates = JSON.parse(row.exdates) as string[];
        this.write(row.id, { ...current, rrule: endRuleBefore(row.rrule!, occurrence!, allDay) }, exdates.filter((d) => d < occurrence!));
        const next: EventInput = { ...current, start: occurrence!, end: occEnd, ...fields, rrule: fields.rrule === undefined ? reduceCount(row.rrule!, used) : fields.rrule };
        const newId = this.insert(userId, next, { exdates: exdates.filter((d) => d >= occurrence!) });
        // Aparte aanpassingen vanaf hier horen bij de nieuwe reeks; ze vervallen.
        this.sqlite.prepare('UPDATE events SET deleted_at = ? WHERE parent_id = ? AND original_start >= ?').run(Date.now(), row.id, occurrence);
        return newId;
      });
      tx();
      return;
    }

    // Alle keren: verschuiving en nieuwe duur van deze keer op de hele reeks toepassen.
    const next: EventInput = { ...current, ...fields, start: current.start, end: current.end };
    const nextAllDay = fields.allDay ?? allDay;
    if (fields.start !== undefined || fields.end !== undefined || fields.allDay !== undefined) {
      const newStart = fields.start ?? occurrence;
      const newEnd = fields.end ?? occEnd;
      if (nextAllDay !== allDay) {
        next.start = nextAllDay ? datePart(row.start) : `${datePart(row.start)}T${timePart(newStart)}`;
        next.end = nextAllDay ? addDays(next.start, diffDays(datePart(newStart), datePart(newEnd))) : addMinutes(next.start, diffMinutes(newStart, newEnd));
      } else if (allDay) {
        next.start = addDays(row.start, diffDays(occurrence, newStart));
        next.end = addDays(next.start, diffDays(newStart, newEnd));
      } else {
        next.start = addMinutes(row.start, diffMinutes(occurrence, newStart));
        next.end = addMinutes(next.start, diffMinutes(newStart, newEnd));
      }
    }
    this.sqlite.transaction(() => {
      // Verschuift de reeks, dan schuiven uitzonderingen en apart aangepaste keren mee.
      const shift = (value: string) => {
        if (nextAllDay !== allDay) return nextAllDay ? datePart(value) : `${datePart(value)}T${timePart(next.start)}`;
        return allDay ? addDays(value, diffDays(row.start, next.start)) : addMinutes(value, diffMinutes(row.start, next.start));
      };
      const moved = next.start !== row.start;
      const exdates = moved ? (JSON.parse(row.exdates) as string[]).map(shift) : undefined;
      this.write(row.id, next, exdates);
      if (moved) {
        const overrides = this.sqlite.prepare('SELECT id, original_start FROM events WHERE parent_id = ? AND deleted_at IS NULL').all(row.id) as { id: string; original_start: string }[];
        const update = this.sqlite.prepare('UPDATE events SET original_start = ? WHERE id = ?');
        for (const o of overrides) update.run(shift(o.original_start), o.id);
      }
    })();
  }

  /**
   * Verwijderen. Geeft terug of het met "ongedaan maken" terug kan
   * (losse afspraken en hele reeksen; één keer uit een reeks niet).
   */
  remove(userId: number, id: string, scope: EditScope, occurrence: string | null): { undo: string | null } {
    let row = this.row(userId, id);
    this.assertWritable(userId, row.calendar_id);
    const now = Date.now();
    if (row.parent_id) {
      if (scope === 'this') {
        const parent = this.row(userId, row.parent_id);
        this.sqlite.prepare('UPDATE events SET deleted_at = ? WHERE id = ?').run(now, row.id);
        this.addExdate(parent, row.original_start!);
        return { undo: null };
      }
      occurrence = row.original_start;
      row = this.row(userId, row.parent_id);
    }
    if (row.rrule && occurrence && scope === 'this') {
      this.addExdate(row, occurrence);
      return { undo: null };
    }
    if (row.rrule && occurrence && scope === 'following' && occurrence !== row.start) {
      this.write(row.id, { ...rowInput(row), rrule: endRuleBefore(row.rrule, occurrence, !!row.all_day) });
      this.sqlite.prepare('UPDATE events SET deleted_at = ? WHERE parent_id = ? AND original_start >= ?').run(now, row.id, occurrence);
      return { undo: null };
    }
    this.sqlite.prepare('UPDATE events SET deleted_at = ? WHERE (id = ? OR parent_id = ?) AND deleted_at IS NULL').run(now, row.id, row.id);
    return { undo: row.id };
  }

  restore(userId: number, id: string) {
    const row = this.sqlite.prepare('SELECT deleted_at FROM events WHERE id = ? AND user_id = ?').get(id, userId) as { deleted_at: number | null } | undefined;
    if (!row?.deleted_at) throw notFound('Er is niets om terug te zetten.');
    this.sqlite.prepare('UPDATE events SET deleted_at = NULL WHERE (id = ? OR parent_id = ?) AND deleted_at = ?').run(id, id, row.deleted_at);
  }

  private addExdate(row: EventRow, occurrence: string) {
    const list = new Set(JSON.parse(row.exdates) as string[]);
    list.add(occurrence);
    this.sqlite.prepare('UPDATE events SET exdates = ?, updated_at = ? WHERE id = ?').run(JSON.stringify([...list].sort()), Date.now(), row.id);
  }

  // ---------------------------------------------------------------- importeren

  /**
   * Geïmporteerde afspraken in een agenda zetten. `replace` (abonnement): alles vervangen.
   * Anders: bijwerken op basis van UID, nieuwe toevoegen.
   */
  importEvents(userId: number, calendarId: number, events: ParsedEvent[], replace = false): number {
    const tx = this.sqlite.transaction(() => {
      if (replace) this.sqlite.prepare('DELETE FROM events WHERE calendar_id = ?').run(calendarId);
      const masters = new Map<string, string>();
      let n = 0;
      const sorted = [...events].sort((a, b) => Number(!!a.recurrenceId) - Number(!!b.recurrenceId));
      for (const e of sorted) {
        const input: EventInput = { ...e, calendarId };
        if (e.recurrenceId) {
          const parentId = masters.get(e.uid) ?? (this.sqlite.prepare('SELECT id FROM events WHERE calendar_id = ? AND uid = ? AND parent_id IS NULL AND deleted_at IS NULL').get(calendarId, e.uid) as { id: string } | undefined)?.id;
          if (!parentId) continue;
          const old = this.sqlite.prepare('SELECT id FROM events WHERE parent_id = ? AND original_start = ?').get(parentId, e.recurrenceId) as { id: string } | undefined;
          if (old) this.write(old.id, { ...input, rrule: null });
          else this.insert(userId, { ...input, rrule: null }, { uid: e.uid, parentId, originalStart: e.recurrenceId });
          n++;
          continue;
        }
        const existing = replace ? undefined : (this.sqlite.prepare('SELECT id FROM events WHERE calendar_id = ? AND uid = ? AND parent_id IS NULL AND deleted_at IS NULL').get(calendarId, e.uid) as { id: string } | undefined);
        if (existing) {
          this.write(existing.id, input, e.exdates);
          masters.set(e.uid, existing.id);
        } else {
          masters.set(e.uid, this.insert(userId, input, { uid: e.uid, exdates: e.exdates }));
        }
        n++;
      }
      return n;
    });
    return tx();
  }

  /** Afspraken waarvoor herinneringen nodig zijn (eigen agenda's, niet geannuleerd). */
  withReminders(): EventRow[] {
    return this.sqlite
      .prepare("SELECT e.* FROM events e JOIN calendars c ON c.id = e.calendar_id WHERE e.deleted_at IS NULL AND c.kind = 'local' AND e.reminders != '[]' AND e.status != 'cancelled'")
      .all() as EventRow[];
  }

  /** Alle afspraak-rijen van een gebruiker die een periode kunnen raken (voor Morgen/Vandaag). */
  rowsForUser(userId: number, from: LocalDate, to: LocalDate): EventRow[] {
    return this.sqlite.prepare('SELECT * FROM events WHERE user_id = ? AND deleted_at IS NULL AND start < ? AND (rrule IS NOT NULL OR end >= ?)').all(userId, addDays(to, 1), from) as EventRow[];
  }

  visibleCalendarIds(userId: number) {
    return new Set((this.sqlite.prepare('SELECT id FROM calendars WHERE user_id = ? AND visible = 1').all(userId) as { id: number }[]).map((r) => r.id));
  }
}
