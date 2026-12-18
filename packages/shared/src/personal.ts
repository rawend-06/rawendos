import { z } from 'zod';
import { DATE_RE, DATETIME_RE, TIME_RE, type LocalDate, type LocalDateTime } from './time';

// ---------------------------------------------------------------- algemeen

/** Kleuren die je kan kiezen (de app zet ze om naar echte kleuren in licht en donker). */
export const colorNames = ['blue', 'cyan', 'teal', 'green', 'lime', 'amber', 'orange', 'red', 'pink', 'violet', 'slate'] as const;
export type ColorName = (typeof colorNames)[number];
export const colorSchema = z.enum(colorNames);

export const localDateSchema = z.string().regex(DATE_RE, 'Ongeldige datum');
export const localDateTimeSchema = z.string().regex(DATETIME_RE, 'Ongeldige datum of tijd');
export const timeSchema = z.string().regex(TIME_RE, 'Ongeldige tijd');
const labelSchema = z.string().trim().min(1).max(30);
const idSchema = z.string().uuid();

// ---------------------------------------------------------------- agenda

export const calendarSchema = z.object({
  name: z.string().trim().min(1, 'Geef de agenda een naam').max(60),
  color: colorSchema,
});

export const subscriptionSchema = calendarSchema.extend({
  url: z
    .string()
    .trim()
    .max(1000)
    .transform((u) => u.replace(/^webcal:/i, 'https:'))
    .refine((u) => /^https?:\/\/[^\s]+$/i.test(u), 'Geef een geldige .ics- of webcal-link'),
});

export const calendarPatchSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  color: colorSchema.optional(),
  visible: z.boolean().optional(),
});

export const calendarShareSchema = z.object({ mode: z.enum(['full', 'busy']).nullable() });

export interface Calendar {
  id: number;
  name: string;
  color: ColorName;
  kind: 'local' | 'subscription';
  url: string | null;
  lastSyncAt: number | null;
  syncError: string | null;
  /** Alleen-lezen-link (null = niet gedeeld) en wat ze toont. */
  shareToken: string | null;
  shareMode: 'full' | 'busy' | null;
  visible: boolean;
}

export const eventStatuses = ['confirmed', 'tentative', 'cancelled'] as const;
export type EventStatus = (typeof eventStatuses)[number];
export const eventStatusLabels: Record<EventStatus, string> = { confirmed: 'Bevestigd', tentative: 'Onder voorbehoud', cancelled: 'Geannuleerd' };

export const checkItemSchema = z.object({ id: z.string().min(1).max(40), text: z.string().trim().min(1).max(200), done: z.boolean() });
export type CheckItem = z.infer<typeof checkItemSchema>;

/** Herhaalregel in .ics-stijl (RRULE), bv. "FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20270101". */
export const rruleSchema = z
  .string()
  .max(300)
  .regex(/^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;[A-Z]+=[A-Z0-9,+\-T]+)*$/, 'Ongeldige herhaling');

const eventCore = {
  calendarId: z.number().int().positive(),
  title: z.string().trim().min(1, 'Geef de afspraak een titel').max(200),
  allDay: z.boolean(),
  /** Hele dag: datums (einde inbegrepen). Anders: datum + tijd. */
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/),
  end: z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/),
  location: z.string().trim().max(300),
  travelMinutes: z.number().int().min(0).max(1440).nullable(),
  reminders: z.array(z.number().int().min(0).max(40_320)).max(5),
  bring: z.array(checkItemSchema).max(60),
  notes: z.string().max(20_000),
  url: z
    .string()
    .trim()
    .max(1000)
    .refine((u) => !u || /^https?:\/\//i.test(u), 'Een link begint met http:// of https://'),
  attendees: z.array(z.string().trim().min(1).max(100)).max(40),
  labels: z.array(labelSchema).max(10),
  color: colorSchema.nullable(),
  status: z.enum(eventStatuses),
  busy: z.boolean(),
  rrule: rruleSchema.nullable(),
  kind: z.enum(['event', 'shift']),
};

/** Maakt van elk veld een optioneel veld zonder standaardwaarde (voor wijzigingen). */
function optional<T extends Record<string, z.ZodType>>(fields: T) {
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.optional()])) as { [K in keyof T]: z.ZodOptional<T[K]> };
}

function checkRange(e: { allDay?: boolean; start?: string; end?: string }, ctx: z.RefinementCtx) {
  if (e.start === undefined || e.end === undefined || e.allDay === undefined) return;
  const dateOnly = e.start.length === 10 && e.end.length === 10;
  const withTime = e.start.length === 16 && e.end.length === 16;
  if (e.allDay ? !dateOnly : !withTime) ctx.addIssue({ code: 'custom', message: 'Begin en einde passen niet bij "hele dag".', path: ['start'] });
  else if (e.allDay ? e.end < e.start : e.end <= e.start) ctx.addIssue({ code: 'custom', message: 'Het einde moet na het begin liggen.', path: ['end'] });
}

export const eventInputSchema = z
  .object({
    ...eventCore,
    location: eventCore.location.default(''),
    travelMinutes: eventCore.travelMinutes.default(null),
    reminders: eventCore.reminders.default([]),
    bring: eventCore.bring.default([]),
    notes: eventCore.notes.default(''),
    url: eventCore.url.default(''),
    attendees: eventCore.attendees.default([]),
    labels: eventCore.labels.default([]),
    color: eventCore.color.default(null),
    status: eventCore.status.default('confirmed'),
    busy: eventCore.busy.default(true),
    rrule: eventCore.rrule.default(null),
    kind: eventCore.kind.default('event'),
  })
  .superRefine(checkRange);
export type EventInput = z.infer<typeof eventInputSchema>;

/** Bij een herhalende afspraak: wat pas je aan? */
export const editScopes = ['this', 'following', 'all'] as const;
export type EditScope = (typeof editScopes)[number];

const occurrenceSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/);
export const eventPatchSchema = z
  .object({
    ...optional(eventCore),
    scope: z.enum(editScopes).default('all'),
    /** Oorspronkelijk begin van de keer die je aanpast (bij herhaling). */
    occurrence: occurrenceSchema.nullable().default(null),
  })
  .superRefine(checkRange);
export type EventPatch = z.infer<typeof eventPatchSchema>;

export const eventDeleteSchema = z.object({ scope: z.enum(editScopes).default('all'), occurrence: occurrenceSchema.nullable().default(null) });

/** Eén keer dat een afspraak plaatsvindt (een herhaling geeft er meerdere). */
export interface AgendaEvent extends EventInput {
  /** Id van de rij (reeks of losse afspraak). */
  id: string;
  /** Uniek per keer: id + begin van deze keer. */
  key: string;
  /** Bij een herhaling: oorspronkelijk begin van deze keer. */
  occurrence: string | null;
  recurring: boolean;
  /** Abonnementen en feestdagen kan je niet wijzigen. */
  readOnly: boolean;
}

export const eventRangeSchema = z.object({ from: localDateSchema, to: localDateSchema });

// ---------------------------------------------------------------- taken

export const repeatFreqs = ['daily', 'weekdays', 'weekly', 'monthly', 'yearly'] as const;
export const taskRepeatSchema = z.object({ freq: z.enum(repeatFreqs), interval: z.number().int().min(1).max(365).default(1) });
export type TaskRepeat = z.infer<typeof taskRepeatSchema>;

const taskCore = {
  listId: z.number().int().positive().nullable(),
  parentId: idSchema.nullable(),
  title: z.string().trim().min(1, 'Geef de taak een naam').max(300),
  notes: z.string().max(10_000),
  dueDate: localDateSchema.nullable(),
  dueTime: timeSchema.nullable(),
  repeat: taskRepeatSchema.nullable(),
  remindAt: localDateTimeSchema.nullable(),
  important: z.boolean(),
  priority: z.number().int().min(0).max(3),
  labels: z.array(labelSchema).max(10),
};
export const taskInputSchema = z.object({
  ...taskCore,
  listId: taskCore.listId.default(null),
  parentId: taskCore.parentId.default(null),
  notes: taskCore.notes.default(''),
  dueDate: taskCore.dueDate.default(null),
  dueTime: taskCore.dueTime.default(null),
  repeat: taskCore.repeat.default(null),
  remindAt: taskCore.remindAt.default(null),
  important: taskCore.important.default(false),
  priority: taskCore.priority.default(0),
  labels: taskCore.labels.default([]),
});
export type TaskInput = z.infer<typeof taskInputSchema>;
export const taskPatchSchema = z.object({ ...optional(taskCore), done: z.boolean().optional(), sort: z.number().optional() });
export type TaskPatch = z.infer<typeof taskPatchSchema>;

export interface Task extends TaskInput {
  id: string;
  doneAt: number | null;
  sort: number;
  createdAt: number;
}

export const taskListSchema = z.object({ name: z.string().trim().min(1, 'Geef de lijst een naam').max(60), color: colorSchema });
export interface TaskList {
  id: number;
  name: string;
  color: ColorName;
}

/** Slimme lijsten: vullen zichzelf. */
export const smartLists = ['today', 'planned', 'important', 'all', 'done'] as const;
export type SmartList = (typeof smartLists)[number];

// ---------------------------------------------------------------- notities

const noteCore = {
  folderId: z.number().int().positive().nullable(),
  title: z.string().trim().max(200),
  /** Inhoud in Markdown. */
  content: z.string().max(200_000),
  color: colorSchema.nullable(),
  pinned: z.boolean(),
};
export const noteInputSchema = z.object({
  folderId: noteCore.folderId.default(null),
  title: noteCore.title.default(''),
  content: noteCore.content.default(''),
  color: noteCore.color.default(null),
  pinned: noteCore.pinned.default(false),
});
export type NoteInput = z.infer<typeof noteInputSchema>;
export const notePatchSchema = z.object(optional(noteCore));
export interface Note extends NoteInput {
  id: string;
  createdAt: number;
  updatedAt: number;
}
export const noteFolderSchema = z.object({ name: z.string().trim().min(1, 'Geef de map een naam').max(60) });
export interface NoteFolder {
  id: number;
  name: string;
}

// ---------------------------------------------------------------- aftellen

const countdownCore = {
  title: z.string().trim().min(1, 'Waarnaar tel je af?').max(100),
  date: localDateSchema,
  time: timeSchema.nullable(),
  color: colorSchema,
  emoji: z.string().max(16),
  showOnDashboard: z.boolean(),
};
export const countdownInputSchema = z.object({
  ...countdownCore,
  time: countdownCore.time.default(null),
  color: countdownCore.color.default('blue'),
  emoji: countdownCore.emoji.default(''),
  showOnDashboard: countdownCore.showOnDashboard.default(true),
});
export type CountdownInput = z.infer<typeof countdownInputSchema>;
export const countdownPatchSchema = z.object(optional(countdownCore));
export interface Countdown extends CountdownInput {
  id: string;
  createdAt: number;
}

// ---------------------------------------------------------------- uitgaven

/** Bedragen altijd in eurocent (geheel getal), zodat er nooit afrondingsfouten zijn. */
export const centsSchema = z.number().int().min(1, 'Het bedrag moet groter zijn dan 0').max(100_000_000);
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Ongeldige maand');

const expenseCore = {
  amount: centsSchema,
  date: localDateSchema,
  description: z.string().trim().max(200),
  categoryId: z.number().int().positive().nullable(),
};
export const expenseInputSchema = z.object({
  ...expenseCore,
  description: expenseCore.description.default(''),
  categoryId: expenseCore.categoryId.default(null),
});
export type ExpenseInput = z.infer<typeof expenseInputSchema>;
export const expensePatchSchema = z.object(optional(expenseCore));
export interface Expense extends ExpenseInput {
  id: string;
  fixedId: string | null;
  createdAt: number;
}

export const expenseCategorySchema = z.object({
  name: z.string().trim().min(1, 'Geef de categorie een naam').max(40),
  color: colorSchema,
  budget: z.number().int().min(0).max(100_000_000).nullable().default(null),
});
export interface ExpenseCategory extends z.infer<typeof expenseCategorySchema> {
  id: number;
}

export const fixedExpenseSchema = z.object({
  amount: centsSchema,
  description: z.string().trim().min(1, 'Waarvoor betaal je?').max(200),
  categoryId: z.number().int().positive().nullable().default(null),
  /** Dag van de maand waarop het betaald wordt (1-28). */
  day: z.number().int().min(1).max(28),
  active: z.boolean().default(true),
});
export interface FixedExpense extends z.infer<typeof fixedExpenseSchema> {
  id: string;
  startMonth: string;
}

export interface ExpenseMonth {
  month: string;
  budget: number | null;
  spent: number;
  byCategory: { categoryId: number | null; spent: number }[];
  /** Laatste 6 maanden, oudste eerst. */
  history: { month: string; spent: number }[];
}

// ---------------------------------------------------------------- sparen

export const savingsIcons = ['family', 'self', 'cash', 'bank', 'piggy', 'goal'] as const;
export type SavingsIcon = (typeof savingsIcons)[number];

export const savingsPotSchema = z.object({
  name: z.string().trim().min(1, 'Geef het potje een naam').max(40),
  icon: z.enum(savingsIcons).default('piggy'),
  color: colorSchema,
  /** Optioneel spaardoel in eurocent. */
  goal: z.number().int().min(1).max(100_000_000).nullable().default(null),
});
export interface SavingsPot extends z.infer<typeof savingsPotSchema> {
  id: number;
  /** Wat er nu in zit, in eurocent. */
  balance: number;
}

/** Positief = erbij, negatief = eruit. Met `toPotId` wordt het bedrag verplaatst naar een ander potje. */
export const savingsMoveSchema = z
  .object({
    potId: z.number().int().positive(),
    amount: z.number().int().min(-100_000_000).max(100_000_000).refine((n) => n !== 0, 'Het bedrag mag niet 0 zijn'),
    date: localDateSchema,
    note: z.string().trim().max(200).default(''),
    toPotId: z.number().int().positive().nullable().default(null),
  })
  .refine((m) => m.toPotId === null || (m.amount > 0 && m.toPotId !== m.potId), 'Kies een ander potje en een positief bedrag om te verplaatsen');
export interface SavingsMove {
  id: string;
  potId: number;
  amount: number;
  date: string;
  note: string;
  /** Zelfde id bij de twee helften van een verplaatsing. */
  transferId: string | null;
  createdAt: number;
}

// ---------------------------------------------------------------- morgen

export interface TomorrowDay {
  date: LocalDate;
  events: AgendaEvent[];
  tasks: Task[];
  /** Losse meeneemlijst voor die dag (naast die van de afspraken). */
  items: CheckItem[];
  /** Wanneer vertrekken voor de eerste afspraak met een locatie of reistijd. */
  leave: { at: LocalDateTime; eventKey: string; title: string; location: string } | null;
}

export const dayItemsSchema = z.object({ items: z.array(checkItemSchema).max(100) });

// ---------------------------------------------------------------- zoeken

export interface SearchHit {
  kind: 'event' | 'task' | 'note' | 'expense' | 'countdown' | 'site' | 'device' | 'share' | 'database';
  id: string;
  title: string;
  detail: string;
  /** Voor afspraken/taken: datum om naartoe te springen. */
  date: string | null;
}

// ---------------------------------------------------------------- voorkeuren

export const agendaViews = ['day', '3days', 'week', 'month', 'year', 'list'] as const;
export type AgendaView = (typeof agendaViews)[number];

export const shiftTemplateSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().trim().min(1, 'Geef de dienst een naam').max(30),
  start: timeSchema,
  end: timeSchema,
  color: colorSchema,
});
export type ShiftTemplate = z.infer<typeof shiftTemplateSchema>;

export const agendaSettingsSchema = z.object({
  defaultCalendarId: z.number().int().positive().nullable(),
  startView: z.enum(agendaViews),
  weekStart: z.union([z.literal(0), z.literal(1)]),
  showHolidays: z.boolean(),
  /** Waar de dagweergave begint als je ze opent. */
  dayStartHour: z.number().int().min(0).max(12),
  shifts: z.array(shiftTemplateSchema).max(12),
});
export type AgendaSettings = z.infer<typeof agendaSettingsSchema>;
export const defaultAgendaSettings: AgendaSettings = {
  defaultCalendarId: null,
  startView: 'week',
  weekStart: 1,
  showHolidays: true,
  dayStartHour: 7,
  shifts: [
    { id: 'vroeg', label: 'Vroege', start: '06:00', end: '14:00', color: 'amber' },
    { id: 'laat', label: 'Late', start: '14:00', end: '22:00', color: 'violet' },
    { id: 'nacht', label: 'Nacht', start: '22:00', end: '06:00', color: 'slate' },
  ],
};

export const tomorrowSettingsSchema = z.object({
  notify: z.boolean(),
  time: timeSchema,
  /** Extra minuten om op tijd te zijn (parkeren, ...). */
  leaveBuffer: z.number().int().min(0).max(120),
});
export type TomorrowSettings = z.infer<typeof tomorrowSettingsSchema>;
export const defaultTomorrowSettings: TomorrowSettings = { notify: true, time: '21:00', leaveBuffer: 10 };

export const expenseSettingsSchema = z.object({ budget: z.number().int().min(0).max(100_000_000).nullable() });
export type ExpenseSettings = z.infer<typeof expenseSettingsSchema>;
