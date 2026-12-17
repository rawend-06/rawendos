import { addDays, diffDays, toMs, todayLocal, type LocalDate } from '@rawendos/shared';

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('nl-BE', { timeZone: 'UTC', ...opts });
const at = (date: string) => new Date(toMs(date));

export const dayNameShort = (d: LocalDate) => fmt({ weekday: 'short' }).format(at(d)).replace('.', '');
export const dayName = (d: LocalDate) => fmt({ weekday: 'long' }).format(at(d));
export const dayMonth = (d: LocalDate) => fmt({ day: 'numeric', month: 'short' }).format(at(d)).replace('.', '');
export const dayMonthLong = (d: LocalDate) => fmt({ day: 'numeric', month: 'long' }).format(at(d));
export const fullDate = (d: LocalDate) => fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(at(d));
export const monthName = (d: LocalDate) => fmt({ month: 'long' }).format(at(d));
export const monthShort = (d: LocalDate) => fmt({ month: 'short' }).format(at(d)).replace('.', '');
export const monthYear = (d: LocalDate) => fmt({ month: 'long', year: 'numeric' }).format(at(d));

/** "Vandaag", "Morgen", "Gisteren", anders "di 22 dec". */
export function relativeDay(d: LocalDate, today = todayLocal()): string {
  const n = diffDays(today, d);
  if (n === 0) return 'Vandaag';
  if (n === 1) return 'Morgen';
  if (n === -1) return 'Gisteren';
  if (n > 1 && n < 7) return dayName(d).replace(/^./, (c) => c.toUpperCase());
  const label = `${dayNameShort(d)} ${dayMonth(d)}`;
  return d.slice(0, 4) === today.slice(0, 4) ? label : `${label} ${d.slice(0, 4)}`;
}

/** Bedrag in eurocent naar "€ 12,50". */
export const euro = (cents: number, opts: { sign?: boolean; round?: boolean } = {}) =>
  new Intl.NumberFormat('nl-BE', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: opts.round ? 0 : 2,
    maximumFractionDigits: opts.round ? 0 : 2,
    signDisplay: opts.sign ? 'exceptZero' : 'auto',
  }).format(cents / 100);

/** "12,50" of "12.5" of "€12" naar eurocent; null als het geen bedrag is. */
export function parseEuro(text: string): number | null {
  const clean = text.replace(/[€\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const cents = Math.round(Number(clean) * 100);
  return cents > 0 ? cents : null;
}

export const centsToInput = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');

/** Aantal dagen tot een datum (0 = vandaag). */
export const daysUntil = (d: LocalDate, today = todayLocal()) => diffDays(today, d);

export const tomorrowLocal = () => addDays(todayLocal(), 1);

/** Duur in minuten naar "1 u 30 min". */
export function minutesLabel(m: number): string {
  if (m < 60) return `${m} min`;
  if (m % 1440 === 0) return m === 1440 ? '1 dag' : `${m / 1440} dagen`;
  if (m % 60 === 0) return `${m / 60} u`;
  return `${Math.floor(m / 60)} u ${m % 60} min`;
}

export const reminderLabel = (m: number) => (m === 0 ? 'Bij de start' : m === 1440 ? '1 dag ervoor' : m === 10080 ? '1 week ervoor' : `${minutesLabel(m)} ervoor`);
