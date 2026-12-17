const LOCALE = 'nl-BE';

export function greeting(date = new Date()): string {
  const h = date.getHours();
  if (h < 6) return 'Goedenacht';
  if (h < 12) return 'Goedemorgen';
  if (h < 18) return 'Goedemiddag';
  return 'Goedenavond';
}

export const longDate = (date = new Date()) =>
  new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }).format(date);

const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });

export function relativeTime(ms: number, now = Date.now()): string {
  const diff = (ms - now) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return 'zonet';
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
  return new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' }).format(ms);
}

export const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

// ---------------------------------------------------------------- getallen en eenheden

const num = (digits: number) => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: digits, minimumFractionDigits: 0 });

/** 1536 → "1,5 KB". Binaire eenheden, zoals Linux ze ook toont. */
export function bytes(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '–';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let v = Math.abs(value);
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${num(i === 0 ? 0 : v >= 100 ? 0 : digits).format(Math.sign(value) * v)} ${units[i]}`;
}

/** Snelheid per seconde, bv. "12,4 MB/s". */
export const rate = (value: number | null | undefined) => `${bytes(value)}/s`;

/** Netwerksnelheid in bits, zoals internetabonnementen: "98 Mbit/s". */
export function bits(bytesPerSec: number): string {
  const units = ['bit/s', 'kbit/s', 'Mbit/s', 'Gbit/s'];
  let v = bytesPerSec * 8;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${num(v >= 100 || i === 0 ? 0 : 1).format(v)} ${units[i]}`;
}

export const percent = (value: number | null | undefined, digits = 0) =>
  value === null || value === undefined || !Number.isFinite(value) ? '–' : `${num(digits).format(value)}%`;

export const celsius = (value: number | null | undefined) => (value === null || value === undefined ? '–' : `${num(0).format(value)} °C`);

export const decimal = (value: number, digits = 2) => num(digits).format(value);

/** 93784 s → "1 d 2 u". */
export function duration(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d} d ${h} u`;
  if (h > 0) return `${h} u ${m} min`;
  return `${m} min`;
}

export const clockTime = (ms: number, withSeconds = false) =>
  new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit', ...(withSeconds ? { second: '2-digit' } : {}) }).format(ms);

export const shortDateTime = (ms: number) =>
  new Intl.DateTimeFormat(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(ms);
