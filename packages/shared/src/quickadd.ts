import { addDays, addMonths, dayOfWeek, startOfWeek, type LocalDate } from './time';

export const quickKinds = ['event', 'task', 'note', 'expense', 'countdown'] as const;
export type QuickKind = (typeof quickKinds)[number];

export interface QuickParse {
  /** Beste gok wat je bedoelt. */
  kind: QuickKind;
  /** Werd het soort expliciet getypt ("taak ...")? */
  explicit: boolean;
  title: string;
  date: LocalDate | null;
  time: string | null;
  endTime: string | null;
  /** In eurocent. */
  amount: number | null;
  labels: string[];
  location: string;
  important: boolean;
}

const prefixes: [RegExp, QuickKind][] = [
  [/^(afspraak|event|agenda)\b\s*:?\s*/i, 'event'],
  [/^(taak|todo|to-do|tdo)\b\s*:?\s*/i, 'task'],
  [/^(notitie|noot|note)\b\s*:?\s*/i, 'note'],
  [/^(uitgave|uitgaven|kost|betaald)\b\s*:?\s*/i, 'expense'],
  [/^(aftellen|countdown|aftelling)\b\s*:?\s*(naar\s+|tot\s+)?/i, 'countdown'],
];

const weekdays = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
const months = ['jan', 'feb', 'maa', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const monthRe = '(januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december|jan|feb|mrt|maa|apr|jun|jul|aug|sep|sept|okt|nov|dec)\\.?';

const pad = (n: number) => String(n).padStart(2, '0');
const hm = (h: number, m = 0) => (h >= 0 && h <= 24 && m >= 0 && m < 60 ? `${pad(h % 24)}:${pad(m)}` : null);

function validDate(y: number, m: number, d: number): LocalDate | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Datum zonder jaar: deze keer, of volgend jaar als ze al voorbij is. */
function upcoming(today: LocalDate, m: number, d: number): LocalDate | null {
  const y = Number(today.slice(0, 4));
  const thisYear = validDate(y, m, d);
  if (thisYear && thisYear >= today) return thisYear;
  return validDate(y + 1, m, d);
}

/**
 * Leest gewone Nederlandse tekst en maakt er een afspraak, taak, notitie, uitgave of aftelling van.
 * Voorbeelden: "morgen 14u tandarts @Gent", "€12,50 frituur #eten", "taak vrijdag vuilbakken buiten !",
 * "aftellen vakantie 1 juli", "vergadering 9u-10u30 volgende dinsdag".
 */
export function parseQuickAdd(input: string, today: LocalDate): QuickParse {
  let text = ` ${input.trim()} `;
  let kind: QuickKind | null = null;
  const take = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(text);
    if (m) text = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`;
    return m;
  };

  for (const [re, k] of prefixes) {
    const m = re.exec(text.trim());
    if (m) {
      kind = k;
      text = ` ${text.trim().slice(m[0].length)} `;
      break;
    }
  }

  const labels: string[] = [];
  for (let m = take(/\s#([\p{L}\d_-]{1,30})(?=\s)/u); m; m = take(/\s#([\p{L}\d_-]{1,30})(?=\s)/u)) labels.push(m[1]!);

  let important = false;
  if (take(/\s(!{1,3}|belangrijk)(?=\s)/i)) important = true;

  let location = '';
  const loc = take(/\s@\s?([^@#!]+?)(?=\s*$)/);
  if (loc) location = loc[1]!.trim();

  // Bedrag: "€12", "12,50 €", "12.5 euro", "€ 7"
  let amount: number | null = null;
  const money = take(/\s(?:€\s?(\d{1,7}(?:[.,]\d{1,2})?)|(\d{1,7}(?:[.,]\d{1,2})?)\s?(?:€|eur|euro)(?=\s))/i);
  if (money) amount = Math.round(Number((money[1] ?? money[2])!.replace(',', '.')) * 100);

  // Datum
  let date: LocalDate | null = null;
  const iso = take(/\s(\d{4})-(\d{2})-(\d{2})(?=\s)/);
  if (iso) date = validDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  if (!date) {
    const named = take(new RegExp(`\\s(?:op\\s+)?(\\d{1,2})\\s+${monthRe}(?:\\s+(\\d{4}))?(?=\\s)`, 'i'));
    if (named) {
      const mi = months.indexOf(named[2]!.toLowerCase().replace('mrt', 'maa').slice(0, 3)) + 1;
      date = named[3] ? validDate(Number(named[3]), mi, Number(named[1])) : upcoming(today, mi, Number(named[1]));
    }
  }
  if (!date) {
    const num = take(/\s(?:op\s+)?(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?(?=\s)/);
    if (num) {
      const y = num[3] ? (num[3].length === 2 ? 2000 + Number(num[3]) : Number(num[3])) : null;
      date = y ? validDate(y, Number(num[2]), Number(num[1])) : upcoming(today, Number(num[2]), Number(num[1]));
    }
  }
  if (!date) {
    const rel = take(/\s(vandaag|vanavond|morgen|overmorgen|volgende week|volgende maand)(?=\s)/i);
    if (rel) {
      const w = rel[1]!.toLowerCase();
      date = w === 'vandaag' || w === 'vanavond' ? today : w === 'morgen' ? addDays(today, 1) : w === 'overmorgen' ? addDays(today, 2) : w === 'volgende week' ? addDays(today, 7) : addMonths(today, 1);
    }
  }
  if (!date) {
    const over = take(/\sover\s+(\d{1,3})\s+(dag|dagen|week|weken|maand|maanden)(?=\s)/i);
    if (over) {
      const n = Number(over[1]);
      const unit = over[2]!.toLowerCase();
      date = unit.startsWith('dag') ? addDays(today, n) : unit.startsWith('we') ? addDays(today, 7 * n) : addMonths(today, n);
    }
  }
  if (!date) {
    const wd = take(new RegExp(`\\s(?:op\\s+)?(volgende\\s+)?(${weekdays.join('|')})(?=\\s)`, 'i'));
    if (wd) {
      const target = weekdays.indexOf(wd[2]!.toLowerCase());
      let delta = (target - dayOfWeek(today) + 7) % 7;
      if (delta === 0) delta = 7;
      date = addDays(today, delta);
      // "volgende vrijdag" als vrijdag nog in deze week valt: de vrijdag van volgende week.
      if (wd[1] && startOfWeek(date) === startOfWeek(today)) date = addDays(date, 7);
    }
  }

  // Tijd: "9u-10u30", "14:00-15:30", "van 9 tot 11", "om 14u", "14u", "14:30"
  let time: string | null = null;
  let endTime: string | null = null;
  const t = '(\\d{1,2})(?:[:.](\\d{2})|u(\\d{2})?|h(\\d{2})?)';
  const range =
    take(new RegExp(`\\s(?:van\\s+)?${t}\\s*(?:-|–|tot)\\s*${t}(?=\\s)`, 'i')) ?? take(/\svan\s+(\d{1,2})()()()\s+tot\s+(\d{1,2})()()()(?=\s)/i);
  if (range) {
    time = hm(Number(range[1]), Number(range[2] || range[3] || range[4] || 0));
    endTime = hm(Number(range[5]), Number(range[6] || range[7] || range[8] || 0));
  } else {
    const single = take(new RegExp(`\\s(?:om\\s+)?${t}(?=\\s)`, 'i')) ?? take(/\som\s+(\d{1,2})()()()(?=\s)/i);
    if (single) time = hm(Number(single[1]), Number(single[2] || single[3] || single[4] || 0));
  }
  if (time && endTime && endTime <= time) endTime = null;

  // Losse verbindingswoorden die overblijven
  let title = text
    .replace(/\s(om|op|van|tot|naar)(?=\s*$)/gi, ' ')
    .replace(/^\s*(op|om)\s/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  title = title.charAt(0).toUpperCase() + title.slice(1);

  const explicit = kind !== null;
  if (!kind) kind = amount !== null ? 'expense' : time ? 'event' : 'task';
  return { kind, explicit, title, date, time, endTime, amount, labels, location, important };
}
