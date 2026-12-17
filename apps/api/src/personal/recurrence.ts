import ICAL from 'ical.js';
import { addDays, addMinutes, diffDays, diffMinutes, type LocalDate } from '@rawendos/shared';

const pad = (n: number) => String(n).padStart(2, '0');

/** ICAL.Time naar klokwaarde. */
export function fromIcalTime(t: ICAL.Time, allDay: boolean): string {
  const date = `${t.year}-${pad(t.month)}-${pad(t.day)}`;
  return allDay ? date : `${date}T${pad(t.hour)}:${pad(t.minute)}`;
}

export function toIcalTime(value: string, allDay: boolean): ICAL.Time {
  const [y, m, d] = value.slice(0, 10).split('-').map(Number);
  const [h, min] = allDay ? [0, 0] : value.slice(11, 16).split(':').map(Number);
  return ICAL.Time.fromData({ year: y!, month: m!, day: d!, hour: h!, minute: min!, second: 0, isDate: allDay });
}

/** Duur van een afspraak: dagen (hele dag, einde inbegrepen) of minuten. */
export const durationOf = (start: string, end: string, allDay: boolean) => (allDay ? diffDays(start, end) : diffMinutes(start, end));
export const endFrom = (start: string, duration: number, allDay: boolean) => (allDay ? addDays(start, duration) : addMinutes(start, duration));

/** Valt deze keer (geheel of deels) binnen [from, to] (datums, beide inbegrepen)? */
export function overlaps(start: string, end: string, allDay: boolean, from: LocalDate, to: LocalDate) {
  if (allDay) return start <= to && end >= from;
  return start < `${addDays(to, 1)}T00:00` && end > `${from}T00:00`;
}

/** Controleert een herhaalregel; gooit een fout bij onzin. */
export function validRule(rule: string): boolean {
  try {
    const r = ICAL.Recur.fromString(rule);
    return !!r.freq;
  } catch {
    return false;
  }
}

/**
 * Alle keren dat een herhalende afspraak begint en die [from, to] raken.
 * `skip` bevat begintijden die niet doorgaan (uitzonderingen of apart aangepast).
 */
export function expand(rule: string, start: string, end: string, allDay: boolean, from: LocalDate, to: LocalDate, skip: Set<string>, max = 1500): string[] {
  const duration = durationOf(start, end, allDay);
  const out: string[] = [];
  let it: ICAL.RecurIterator;
  try {
    it = ICAL.Recur.fromString(rule).iterator(toIcalTime(start, allDay));
  } catch {
    return overlaps(start, end, allDay, from, to) ? [start] : [];
  }
  const stop = allDay ? to : `${to}T23:59`;
  // Veiligheidsgrens: dagelijkse afspraken van jaren geleden vragen veel stappen.
  for (let i = 0, next = it.next(); next && i < 20_000 && out.length < max; i++, next = it.next()) {
    const s = fromIcalTime(next, allDay);
    if (s > stop) break;
    if (skip.has(s)) continue;
    if (overlaps(s, endFrom(s, duration, allDay), allDay, from, to)) out.push(s);
  }
  return out;
}

/** Hoeveel keren zijn er vóór `before` geweest (voor het splitsen van een reeks met COUNT). */
export function countBefore(rule: string, start: string, allDay: boolean, before: string): number {
  const it = ICAL.Recur.fromString(rule).iterator(toIcalTime(start, allDay));
  let n = 0;
  for (let next = it.next(); next && n < 20_000; next = it.next()) {
    if (fromIcalTime(next, allDay) >= before) break;
    n++;
  }
  return n;
}

/** Regel laten stoppen vóór een bepaalde keer (UNTIL in plaats van COUNT). */
export function endRuleBefore(rule: string, occurrence: string, allDay: boolean): string {
  const parts = rule.split(';').filter((p) => !/^(UNTIL|COUNT)=/.test(p));
  const until = allDay ? addDays(occurrence, -1).replace(/-/g, '') : addMinutes(occurrence, -1).replace(/[-:]/g, '') + '00';
  return [...parts, `UNTIL=${until}`].join(';');
}

/** COUNT in een regel verlagen (de rest van een gesplitste reeks). */
export function reduceCount(rule: string, used: number): string {
  return rule.replace(/COUNT=(\d+)/, (_, n: string) => `COUNT=${Math.max(1, Number(n) - used)}`);
}
