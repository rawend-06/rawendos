import { addDays, toMs, type AgendaEvent, type LocalDate } from '@rawendos/shared';

export interface Placed {
  event: AgendaEvent;
  /** Minuten vanaf middernacht van die dag. */
  top: number;
  bottom: number;
  column: number;
  columns: number;
  /** Loopt door van de vorige dag / naar de volgende dag. */
  continuesBefore: boolean;
  continuesAfter: boolean;
}

/** Deel van een afspraak op één dag (een nachtdienst loopt over twee dagen). */
function segment(e: AgendaEvent, day: LocalDate) {
  const dayStart = toMs(day);
  const dayEnd = toMs(addDays(day, 1));
  const s = toMs(e.start);
  const en = toMs(e.end);
  if (en <= dayStart || s >= dayEnd) return null;
  return {
    top: Math.max(0, (s - dayStart) / 60_000),
    bottom: Math.min(1440, (en - dayStart) / 60_000),
    continuesBefore: s < dayStart,
    continuesAfter: en > dayEnd,
  };
}

/**
 * Afspraken met een tijd op één dag schikken: wat overlapt, komt naast elkaar.
 * Klassiek: groepen van overlappende afspraken, binnen een groep kolommen vullen.
 */
export function placeDay(events: AgendaEvent[], day: LocalDate, minHeight = 20): Placed[] {
  const items = events
    .filter((e) => !e.allDay)
    .map((event) => {
      const seg = segment(event, day);
      return seg ? { event, ...seg, column: 0, columns: 1 } : null;
    })
    .filter((x): x is Placed => !!x)
    .sort((a, b) => a.top - b.top || b.bottom - a.bottom);

  let group: Placed[] = [];
  let groupEnd = -1;
  const flush = () => {
    const ends: number[] = [];
    for (const p of group) {
      let col = ends.findIndex((end) => end <= p.top);
      if (col === -1) col = ends.length;
      ends[col] = Math.max(p.bottom, p.top + minHeight);
      p.column = col;
    }
    for (const p of group) p.columns = ends.length;
    group = [];
  };
  for (const p of items) {
    if (group.length && p.top >= groupEnd) flush();
    group.push(p);
    groupEnd = Math.max(groupEnd, p.bottom, p.top + minHeight);
  }
  if (group.length) flush();
  return items;
}

/** Afspraken die een bepaalde dag raken (hele dag of met tijd). */
export function onDay(events: AgendaEvent[], day: LocalDate) {
  return events.filter((e) => (e.allDay ? e.start <= day && e.end >= day : e.start < `${addDays(day, 1)}T00:00` && e.end > `${day}T00:00`));
}
