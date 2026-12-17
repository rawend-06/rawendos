import { dayOfWeek, type LocalDate } from '@rawendos/shared';
import { dayName } from '@/features/personal/format';

export type RepeatPreset = 'none' | 'daily' | 'weekdays' | 'weekly' | 'biweekly' | 'monthly' | 'yearly' | 'custom';
export type RepeatEnd = { kind: 'never' } | { kind: 'until'; date: LocalDate } | { kind: 'count'; count: number };

const ICS_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

export interface RepeatState {
  preset: RepeatPreset;
  end: RepeatEnd;
  /** Oorspronkelijke regel als die niet in een vaste keuze past. */
  custom: string | null;
}

export function presetLabel(p: RepeatPreset, start: LocalDate): string {
  switch (p) {
    case 'none':
      return 'Niet herhalen';
    case 'daily':
      return 'Elke dag';
    case 'weekdays':
      return 'Elke werkdag (ma–vr)';
    case 'weekly':
      return `Elke week op ${dayName(start)}`;
    case 'biweekly':
      return `Om de 2 weken op ${dayName(start)}`;
    case 'monthly':
      return `Elke maand op de ${Number(start.slice(8, 10))}e`;
    case 'yearly':
      return 'Elk jaar';
    case 'custom':
      return 'Aangepaste herhaling';
  }
}

/** Regel lezen naar een keuze in het venster. */
export function readRule(rule: string | null): RepeatState {
  if (!rule) return { preset: 'none', end: { kind: 'never' }, custom: null };
  const parts = Object.fromEntries(rule.split(';').map((p) => p.split('=') as [string, string]));
  const end: RepeatEnd = parts.UNTIL
    ? { kind: 'until', date: `${parts.UNTIL.slice(0, 4)}-${parts.UNTIL.slice(4, 6)}-${parts.UNTIL.slice(6, 8)}` }
    : parts.COUNT
      ? { kind: 'count', count: Number(parts.COUNT) }
      : { kind: 'never' };
  const core = rule
    .split(';')
    .filter((p) => !/^(UNTIL|COUNT|WKST)=/.test(p))
    .join(';');
  const map: Record<string, RepeatPreset> = {
    'FREQ=DAILY': 'daily',
    'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR': 'weekdays',
    'FREQ=WEEKLY': 'weekly',
    'FREQ=WEEKLY;INTERVAL=2': 'biweekly',
    'FREQ=MONTHLY': 'monthly',
    'FREQ=YEARLY': 'yearly',
  };
  // "Elke week op dinsdag" heeft soms BYDAY met enkel die dag; dat is gewoon wekelijks.
  const simplified = core.replace(/;BYDAY=(MO|TU|WE|TH|FR|SA|SU)$/, '');
  const preset = map[core] ?? map[simplified];
  return preset ? { preset, end, custom: null } : { preset: 'custom', end, custom: rule };
}

/** Keuze naar regel. */
export function buildRule(state: RepeatState, start: LocalDate, allDay: boolean, time = '00:00'): string | null {
  if (state.preset === 'none') return null;
  let core: string;
  switch (state.preset) {
    case 'daily':
      core = 'FREQ=DAILY';
      break;
    case 'weekdays':
      core = 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
      break;
    case 'weekly':
      core = `FREQ=WEEKLY;BYDAY=${ICS_DAYS[dayOfWeek(start)]}`;
      break;
    case 'biweekly':
      core = `FREQ=WEEKLY;INTERVAL=2;BYDAY=${ICS_DAYS[dayOfWeek(start)]}`;
      break;
    case 'monthly':
      core = 'FREQ=MONTHLY';
      break;
    case 'yearly':
      core = 'FREQ=YEARLY';
      break;
    default:
      core = (state.custom ?? 'FREQ=WEEKLY')
        .split(';')
        .filter((p) => !/^(UNTIL|COUNT)=/.test(p))
        .join(';');
  }
  if (state.end.kind === 'until') return `${core};UNTIL=${state.end.date.replace(/-/g, '')}${allDay ? '' : `T${time.replace(':', '')}00`}`.replace(/T(\d{4})00$/, 'T235900');
  if (state.end.kind === 'count') return `${core};COUNT=${Math.max(1, Math.min(999, state.end.count))}`;
  return core;
}

/** Korte omschrijving voor in een lijst. */
export function ruleSummary(rule: string | null, start: LocalDate): string {
  if (!rule) return '';
  const s = readRule(rule);
  const base = s.preset === 'custom' ? 'Herhaalt' : presetLabel(s.preset, start);
  if (s.end.kind === 'until') return `${base}, tot ${s.end.date.split('-').reverse().join('/')}`;
  if (s.end.kind === 'count') return `${base}, ${s.end.count} keer`;
  return base;
}
