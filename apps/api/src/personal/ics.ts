import ICAL from 'ical.js';
import { addDays, dateTimeFromMs, nowInZone, rruleSchema, type CheckItem, type EventInput } from '@rawendos/shared';
import type { EventRow, ParsedEvent } from './agenda';
import { rowInput } from './agenda';
import { fromIcalTime } from './recurrence';

// ---------------------------------------------------------------- lezen

/** Tijd uit een .ics-bestand naar een klokwaarde in onze tijdzone. */
function localOf(t: ICAL.Time, timeZone: string): string {
  if (t.isDate) return fromIcalTime(t, true);
  // Zwevende tijd (zonder zone): zoals ze is. Anders: omzetten naar onze klok.
  if (!t.zone || t.zone === ICAL.Timezone.localTimezone) return fromIcalTime(t, false);
  return nowInZone(timeZone, new Date(t.toUnixTime() * 1000));
}

const text = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));

/**
 * Een .ics-bestand lezen. Fouten in één afspraak slaan die afspraak over;
 * een onleesbaar bestand geeft een duidelijke fout.
 */
export function parseIcs(source: string, timeZone: string): ParsedEvent[] {
  let root: ICAL.Component;
  try {
    root = new ICAL.Component(ICAL.parse(source) as unknown as unknown[]);
  } catch {
    throw new Error('Dit is geen geldig .ics-bestand.');
  }
  // Tijdzones uit het bestand zelf kennen (Outlook gebruikt eigen namen).
  for (const tz of root.getAllSubcomponents('vtimezone')) {
    try {
      ICAL.TimezoneService.register(new ICAL.Timezone(tz));
    } catch {
      /* overslaan */
    }
  }

  const out: ParsedEvent[] = [];
  for (const comp of root.getAllSubcomponents('vevent').slice(0, 20_000)) {
    try {
      const ev = new ICAL.Event(comp);
      if (!ev.startDate) continue;
      const allDay = ev.startDate.isDate;
      const start = localOf(ev.startDate, timeZone);
      let end: string;
      if (ev.endDate) {
        end = localOf(ev.endDate, timeZone);
        // In .ics is het einde van een hele dag exclusief; wij bewaren het inbegrepen.
        if (allDay) end = addDays(end, -1);
      } else end = allDay ? start : start;
      if (allDay ? end < start : end <= start) end = allDay ? start : dateTimeFromMs(Date.parse(`${start}:00Z`) + 3600_000);

      const rruleProp = comp.getFirstPropertyValue('rrule') as ICAL.Recur | null;
      let rrule = rruleProp ? rruleProp.toString() : null;
      if (rrule && !rruleSchema.safeParse(rrule).success) rrule = null;

      const exdates: string[] = [];
      for (const p of comp.getAllProperties('exdate')) for (const v of p.getValues() as ICAL.Time[]) exdates.push(localOf(v, timeZone));

      const recurrenceId = comp.hasProperty('recurrence-id') ? localOf(comp.getFirstPropertyValue('recurrence-id') as ICAL.Time, timeZone) : null;

      const reminders: number[] = [];
      for (const alarm of comp.getAllSubcomponents('valarm')) {
        const trigger = alarm.getFirstPropertyValue('trigger');
        if (trigger instanceof ICAL.Duration) {
          const minutes = Math.round(-trigger.toSeconds() / 60);
          if (minutes >= 0 && minutes <= 40_320) reminders.push(minutes);
        }
      }

      const status = text(comp.getFirstPropertyValue('status')).toUpperCase();
      const categories = comp.getAllProperties('categories').flatMap((p) => p.getValues().map(text));
      const attendees = comp
        .getAllProperties('attendee')
        .map((p) => text(p.getParameter('cn')) || text(p.getFirstValue()).replace(/^mailto:/i, ''))
        .filter(Boolean);

      out.push({
        uid: text(ev.uid) || `${start}-${ev.summary}`,
        calendarId: 0,
        title: (text(ev.summary).trim() || '(zonder titel)').slice(0, 200),
        allDay,
        start,
        end,
        location: text(ev.location).slice(0, 300),
        travelMinutes: null,
        reminders: [...new Set(reminders)].slice(0, 5),
        bring: [] as CheckItem[],
        notes: text(ev.description).slice(0, 20_000),
        url: /^https?:\/\//i.test(text(comp.getFirstPropertyValue('url'))) ? text(comp.getFirstPropertyValue('url')).slice(0, 1000) : '',
        attendees: attendees.slice(0, 40).map((a) => a.slice(0, 100)),
        labels: categories.filter(Boolean).slice(0, 10).map((c) => c.slice(0, 30)),
        color: null,
        status: status === 'CANCELLED' ? 'cancelled' : status === 'TENTATIVE' ? 'tentative' : 'confirmed',
        busy: text(comp.getFirstPropertyValue('transp')).toUpperCase() !== 'TRANSPARENT',
        rrule: recurrenceId ? null : rrule,
        lostRule: !recurrenceId && !!rruleProp && !rrule,
        kind: 'event',
        exdates,
        recurrenceId,
      });
    } catch {
      /* deze afspraak overslaan */
    }
  }
  return out;
}

// ---------------------------------------------------------------- schrijven

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Regels langer dan 75 tekens vouwen, zoals de standaard vraagt. */
function fold(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  for (const ch of line) {
    if (Buffer.byteLength(current + ch, 'utf8') > (parts.length ? 74 : 75)) {
      parts.push(current);
      current = '';
    }
    current += ch;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

const icsDate = (d: string) => d.replace(/-/g, '');
const icsDateTime = (dt: string) => `${dt.replace(/[-:]/g, '')}00`;

/** Tijdzone Europe/Brussels (en de meeste van West-Europa) in .ics-vorm. */
function vtimezone(tz: string): string[] {
  if (tz !== 'Europe/Brussels' && tz !== 'Europe/Amsterdam' && tz !== 'Europe/Paris') return [];
  return [
    'BEGIN:VTIMEZONE',
    `TZID:${tz}`,
    'BEGIN:DAYLIGHT',
    'TZOFFSETFROM:+0100',
    'TZOFFSETTO:+0200',
    'TZNAME:CEST',
    'DTSTART:19700329T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
    'END:DAYLIGHT',
    'BEGIN:STANDARD',
    'TZOFFSETFROM:+0200',
    'TZOFFSETTO:+0100',
    'TZNAME:CET',
    'DTSTART:19701025T030000',
    'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];
}

function when(prop: string, value: string, allDay: boolean, tz: string) {
  return allDay ? `${prop};VALUE=DATE:${icsDate(value)}` : `${prop};TZID=${tz}:${icsDateTime(value)}`;
}

/**
 * Een agenda als .ics. `busy`: alleen wanneer je bezet bent, zonder details
 * (voor een gedeelde link waar anderen enkel zien dat je niet kan).
 * `plain`: alleen de notities als beschrijving. Voor een gsm die de afspraak terugstuurt; anders
 * zou "Meenemen: …" telkens opnieuw in je notities belanden.
 */
export function toIcs(name: string, rows: EventRow[], tz: string, opts: { busy?: boolean; plain?: boolean } = {}): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//RawendOS//Agenda//NL', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${esc(name)}`, `X-WR-TIMEZONE:${tz}`, ...vtimezone(tz)];
  const stamp = `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;
  for (const r of rows) {
    const e: EventInput = rowInput(r);
    if (opts.busy && (!e.busy || e.status === 'cancelled')) continue;
    const allDay = e.allDay;
    lines.push('BEGIN:VEVENT', `UID:${r.uid}`, `DTSTAMP:${stamp}`);
    lines.push(when('DTSTART', e.start, allDay, tz));
    lines.push(when('DTEND', allDay ? addDays(e.end, 1) : e.end, allDay, tz));
    if (r.parent_id && r.original_start) lines.push(when('RECURRENCE-ID', r.original_start, allDay, tz));
    if (e.rrule) lines.push(`RRULE:${e.rrule}`);
    for (const ex of JSON.parse(r.exdates) as string[]) lines.push(when('EXDATE', ex, allDay, tz));
    if (opts.busy) {
      lines.push('SUMMARY:Bezet', 'TRANSP:OPAQUE', 'CLASS:PRIVATE');
    } else {
      lines.push(`SUMMARY:${esc(e.title)}`);
      if (e.location) lines.push(`LOCATION:${esc(e.location)}`);
      const description = opts.plain ? e.notes : [e.notes, e.attendees.length ? `Met: ${e.attendees.join(', ')}` : '', e.bring.length ? `Meenemen: ${e.bring.map((b) => b.text).join(', ')}` : '']
        .filter(Boolean)
        .join('\n\n');
      if (description) lines.push(`DESCRIPTION:${esc(description)}`);
      if (e.url) lines.push(`URL:${e.url}`);
      if (e.labels.length) lines.push(`CATEGORIES:${e.labels.map(esc).join(',')}`);
      lines.push(`STATUS:${e.status.toUpperCase()}`, `TRANSP:${e.busy ? 'OPAQUE' : 'TRANSPARENT'}`);
      for (const m of e.reminders) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(e.title)}`, `TRIGGER:-PT${m}M`, 'END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
