/**
 * Datum en tijd "zoals op de klok" (zonder tijdzone): 2026-12-17 en 2026-12-17T09:30.
 * Afspraken en taken worden zo bewaard, zodat een wekelijkse afspraak om 9:00 ook na
 * de overgang naar zomertijd om 9:00 blijft. Rekenen gebeurt in UTC-milliseconden,
 * alsof de klok in UTC staat; dat is enkel een rekentruc.
 */
export type LocalDate = string;
export type LocalDateTime = string;

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** "2026-12-17" of "2026-12-17T09:30" naar rekenmilliseconden. */
export function toMs(value: string): number {
  const [d, t = '00:00'] = value.split('T');
  const [y, m, day] = d!.split('-').map(Number);
  const [h, min] = t.split(':').map(Number);
  return Date.UTC(y!, m! - 1, day!, h!, min!);
}

export const dateFromMs = (ms: number): LocalDate => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

export const dateTimeFromMs = (ms: number): LocalDateTime => {
  const d = new Date(ms);
  return `${dateFromMs(ms)}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

export const datePart = (value: string): LocalDate => value.slice(0, 10);
export const timePart = (value: string): string => (value.length > 10 ? value.slice(11, 16) : '00:00');
export const addDays = (date: LocalDate, n: number): LocalDate => dateFromMs(toMs(date) + n * 86_400_000);
export const addMinutes = (value: LocalDateTime, n: number): LocalDateTime => dateTimeFromMs(toMs(value) + n * 60_000);
export const diffMinutes = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / 60_000);
export const diffDays = (a: LocalDate, b: LocalDate) => Math.round((toMs(b) - toMs(a)) / 86_400_000);
/** 0 = zondag ... 6 = zaterdag */
export const dayOfWeek = (date: LocalDate) => new Date(toMs(date)).getUTCDay();

export function startOfWeek(date: LocalDate, weekStart: 0 | 1 = 1): LocalDate {
  const dow = dayOfWeek(date);
  return addDays(date, -((dow - weekStart + 7) % 7));
}

export const startOfMonth = (date: LocalDate): LocalDate => `${date.slice(0, 7)}-01`;

export function addMonths(date: LocalDate, n: number): LocalDate {
  const [y, m, d] = date.split('-').map(Number);
  const total = y! * 12 + (m! - 1) + n;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${pad(month)}-${pad(Math.min(d!, last))}`;
}

export const daysInMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y!, m!, 0)).getUTCDate();
};

/** Datum en tijd van dit toestel, als klokwaarde. */
export function nowLocal(date = new Date()): LocalDateTime {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
export const todayLocal = (date = new Date()): LocalDate => nowLocal(date).slice(0, 10);

/** Datum en tijd in een bepaalde tijdzone (voor de server), als klokwaarde. */
export function nowInZone(timeZone: string, date = new Date()): LocalDateTime {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** Klokwaarde in een tijdzone naar echte milliseconden (voor .ics-export in UTC). */
export function zonedToEpoch(value: LocalDateTime, timeZone: string): number {
  const guess = toMs(value);
  // Verschil tussen de klok in die zone en UTC op dat moment; twee keer voor zomer/winter.
  let epoch = guess;
  for (let i = 0; i < 2; i++) epoch = guess - (toMs(nowInZone(timeZone, new Date(epoch))) - epoch);
  return epoch;
}
