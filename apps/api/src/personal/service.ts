import type Database from 'better-sqlite3';
import {
  addDays,
  addMinutes,
  defaultTomorrowSettings,
  diffDays,
  nowInZone,
  prefSchemas,
  type PrefKey,
  type PrefValue,
  type TomorrowDay,
  type LocalDate,
} from '@rawendos/shared';
import type { NotificationService } from '../notifications/service';
import { AgendaStore } from './agenda';
import { fetchCalendar } from './fetch';
import { parseIcs } from './ics';
import { ClipStore, CountdownStore, DayItemStore, ExpenseStore, NoteStore, purgeDeleted, SavingsStore, TaskStore } from './stores';

export function readPref<K extends PrefKey>(sqlite: Database.Database, userId: number, key: K): PrefValue<K> | null {
  const row = sqlite.prepare('SELECT value FROM user_prefs WHERE user_id = ? AND key = ?').get(userId, key) as { value: string } | undefined;
  if (!row) return null;
  const parsed = prefSchemas[key].safeParse(JSON.parse(row.value));
  return parsed.success ? (parsed.data as PrefValue<K>) : null;
}

const hhmm = (dt: string) => dt.slice(11, 16);

/** Alles van de persoonlijke hub samen: opslag, Morgen, abonnementen en de planner voor meldingen. */
export class PersonalService {
  readonly agenda: AgendaStore;
  readonly tasks: TaskStore;
  readonly notes: NoteStore;
  readonly countdowns: CountdownStore;
  readonly expenses: ExpenseStore;
  readonly savings: SavingsStore;
  readonly dayItems: DayItemStore;
  readonly clips: ClipStore;
  private timer: NodeJS.Timeout | null = null;
  private ticks = 0;
  private syncing = new Set<number>();

  constructor(
    readonly sqlite: Database.Database,
    private readonly notifications: NotificationService,
    readonly timeZone: string,
  ) {
    this.agenda = new AgendaStore(sqlite);
    this.tasks = new TaskStore(sqlite);
    this.notes = new NoteStore(sqlite);
    this.countdowns = new CountdownStore(sqlite);
    this.expenses = new ExpenseStore(sqlite);
    this.savings = new SavingsStore(sqlite);
    this.dayItems = new DayItemStore(sqlite);
    this.clips = new ClipStore(sqlite);
  }

  now() {
    return nowInZone(this.timeZone);
  }

  today(): LocalDate {
    return this.now().slice(0, 10);
  }

  // ---------------------------------------------------------------- morgen / vandaag

  /** Afspraken, taken en meeneemlijst van één dag, met wanneer je moet vertrekken. */
  day(userId: number, date: LocalDate): TomorrowDay {
    const visible = this.agenda.visibleCalendarIds(userId);
    const events = this.agenda.range(userId, date, date).filter((e) => visible.has(e.calendarId) && e.status !== 'cancelled');
    const tasks = this.tasks.all(userId).filter((t) => !t.parentId && !t.doneAt && t.dueDate === date);
    const settings = readPref(this.sqlite, userId, 'tomorrow.settings') ?? defaultTomorrowSettings;
    const first = events.find((e) => !e.allDay && e.start.slice(0, 10) === date && (e.travelMinutes ?? 0) > 0);
    const leave = first
      ? { at: addMinutes(first.start, -((first.travelMinutes ?? 0) + settings.leaveBuffer)), eventKey: first.key, title: first.title, location: first.location }
      : null;
    return { date, events, tasks, items: this.dayItems.get(userId, date), leave };
  }

  // ---------------------------------------------------------------- abonnementen

  /** Een abonnement opnieuw ophalen. Fouten worden bij de agenda bewaard en getoond. */
  async sync(calendarId: number, userId: number, allowPrivate: boolean): Promise<{ count: number }> {
    if (this.syncing.has(calendarId)) return { count: 0 };
    this.syncing.add(calendarId);
    try {
      const cal = this.agenda.calendar(userId, calendarId);
      if (cal.kind !== 'subscription' || !cal.url) return { count: 0 };
      const source = await fetchCalendar(cal.url, allowPrivate);
      const events = parseIcs(source, this.timeZone);
      const count = this.agenda.importEvents(userId, calendarId, events, true);
      this.agenda.setSyncResult(calendarId, null);
      return { count };
    } catch (error) {
      this.agenda.setSyncResult(calendarId, error instanceof Error ? error.message : 'Ophalen mislukt.');
      throw error;
    } finally {
      this.syncing.delete(calendarId);
    }
  }

  // ---------------------------------------------------------------- planner

  start(isAdmin: (userId: number) => boolean) {
    this.isAdmin = isAdmin;
    this.timer = setInterval(() => this.tick(), 60_000);
    this.timer.unref();
    setTimeout(() => this.tick(), 5000).unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  private isAdmin: (userId: number) => boolean = () => false;

  /** Elke minuut: herinneringen, avondoverzicht, aftellingen; af en toe abonnementen en opruimen. */
  tick(now = this.now()) {
    try {
      this.eventReminders(now);
      this.taskReminders(now);
      this.evening(now);
      this.countdownDay(now);
      if (this.ticks % 30 === 0) this.syncAll();
      if (this.ticks % 720 === 0) purgeDeleted(this.sqlite);
    } catch (error) {
      console.error('Planner van de persoonlijke hub:', error);
    }
    this.ticks++;
  }

  /** Eén keer per sleutel: een melding gaat nooit twee keer. */
  private once(key: string): boolean {
    return this.sqlite.prepare('INSERT OR IGNORE INTO reminder_log (key, at) VALUES (?, ?)').run(key, Date.now()).changes > 0;
  }

  private eventReminders(now: string) {
    const rows = this.agenda.withReminders();
    if (!rows.length) return;
    const today = now.slice(0, 10);
    const byUser = new Map<number, typeof rows>();
    for (const r of rows) byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r]);
    for (const [userId, list] of byUser) {
      // Herinneringen kunnen tot 4 weken vooraf; daarom 29 dagen vooruit kijken.
      for (const e of this.agenda.instances(list, today, addDays(today, 29))) {
        // Hele dag: herinneren ten opzichte van 9:00 die dag.
        const begin = e.allDay ? `${e.start}T09:00` : e.start;
        for (const m of e.reminders) {
          const at = addMinutes(begin, -m);
          // Alleen als het moment er is, en niet langer dan 15 minuten geleden (bv. na een herstart).
          if (at > now || at <= addMinutes(now, -15)) continue;
          if (!this.once(`event:${e.key}:${m}`)) continue;
          this.notifications.create(userId, {
            kind: 'agenda',
            level: 'info',
            title: e.allDay ? `${m >= 1440 ? 'Binnenkort' : 'Vandaag'}: ${e.title}` : `Om ${hhmm(e.start)}: ${e.title}`,
            body: [whenText(begin, now, e.allDay), e.location, e.bring.some((b) => !b.done) ? `Meenemen: ${e.bring.filter((b) => !b.done).map((b) => b.text).join(', ')}` : '']
              .filter(Boolean)
              .join(' · '),
          });
        }
      }
    }
  }

  private taskReminders(now: string) {
    for (const t of this.tasks.dueReminders(now)) {
      this.tasks.markReminded(t.id);
      this.notifications.create(t.userId, {
        kind: 'task',
        level: t.important ? 'warning' : 'info',
        title: `Herinnering: ${t.title}`,
        body: t.dueDate ? `Te doen ${t.dueDate === now.slice(0, 10) ? 'vandaag' : `op ${t.dueDate}`}${t.dueTime ? ` om ${t.dueTime}` : ''}` : '',
      });
    }
  }

  private users(): number[] {
    return (this.sqlite.prepare('SELECT id FROM users').all() as { id: number }[]).map((r) => r.id);
  }

  /** Om 21:00 (instelbaar): wat staat er morgen te gebeuren. */
  private evening(now: string) {
    const today = now.slice(0, 10);
    for (const userId of this.users()) {
      const settings = readPref(this.sqlite, userId, 'tomorrow.settings') ?? defaultTomorrowSettings;
      if (!settings.notify || hhmm(now) < settings.time) continue;
      if (!this.once(`evening:${userId}:${today}`)) continue;
      const day = this.day(userId, addDays(today, 1));
      if (!day.events.length && !day.tasks.length) continue;
      const parts = [day.events.length ? `${day.events.length} ${day.events.length === 1 ? 'afspraak' : 'afspraken'}` : '', day.tasks.length ? `${day.tasks.length} ${day.tasks.length === 1 ? 'taak' : 'taken'}` : ''].filter(Boolean);
      const first = day.events.find((e) => !e.allDay);
      this.notifications.create(userId, {
        kind: 'tomorrow',
        level: 'info',
        title: `Morgen: ${parts.join(' en ')}`,
        body: day.leave
          ? `Vertrek om ${hhmm(day.leave.at)} voor ${day.leave.title}.`
          : first
            ? `Eerste afspraak om ${hhmm(first.start)}: ${first.title}.`
            : 'Leg alles klaar op de pagina Morgen.',
      });
    }
  }

  private countdownDay(now: string) {
    if (hhmm(now) < '08:00') return;
    const today = now.slice(0, 10);
    for (const c of this.countdowns.dueOn(today)) {
      if (!this.once(`countdown:${c.id}:${today}`)) continue;
      this.notifications.create(c.userId, { kind: 'countdown', level: 'success', title: `Het is zover: ${c.title}`, body: c.emoji ? `${c.emoji} Vandaag is de dag.` : 'Vandaag is de dag.' });
    }
  }

  private syncAll() {
    for (const cal of this.agenda.subscriptions()) {
      if (cal.lastSyncAt && cal.lastSyncAt > Date.now() - 25 * 60_000) continue;
      this.sync(cal.id, cal.userId, this.isAdmin(cal.userId)).catch(() => {
        /* fout staat bij de agenda */
      });
    }
  }
}

function whenText(begin: string, now: string, allDay: boolean) {
  if (allDay) {
    const days = diffDays(now.slice(0, 10), begin.slice(0, 10));
    return days <= 0 ? 'Vandaag' : days === 1 ? 'Morgen' : `Over ${days} dagen`;
  }
  const minutes = Math.max(0, Math.round((Date.parse(`${begin}:00Z`) - Date.parse(`${now}:00Z`)) / 60_000));
  if (minutes === 0) return 'Nu';
  if (minutes < 60) return `Over ${minutes} minuten`;
  if (minutes < 1440) return `Over ${Math.round(minutes / 60)} uur`;
  const days = Math.round(minutes / 1440);
  return days === 1 ? 'Morgen' : `Over ${days} dagen`;
}

