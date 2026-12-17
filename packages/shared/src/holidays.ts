import { addDays, type LocalDate } from './time';

export interface Holiday {
  date: LocalDate;
  name: string;
  /** Wettelijke feestdag (vrij) of enkel een bijzondere dag. */
  official: boolean;
}

/** Paaszondag (Gregoriaans, anonieme algoritme van Meeus/Jones/Butcher). */
export function easter(year: number): LocalDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** De tien wettelijke feestdagen in België, plus Pasen en Pinksteren zelf. */
export function belgianHolidays(year: number): Holiday[] {
  const e = easter(year);
  const y = (md: string) => `${year}-${md}`;
  return [
    { date: y('01-01'), name: 'Nieuwjaar', official: true },
    { date: e, name: 'Pasen', official: false },
    { date: addDays(e, 1), name: 'Paasmaandag', official: true },
    { date: y('05-01'), name: 'Feest van de Arbeid', official: true },
    { date: addDays(e, 39), name: 'O.L.H. Hemelvaart', official: true },
    { date: addDays(e, 49), name: 'Pinksteren', official: false },
    { date: addDays(e, 50), name: 'Pinkstermaandag', official: true },
    { date: y('07-11'), name: 'Feest van de Vlaamse Gemeenschap', official: false },
    { date: y('07-21'), name: 'Nationale feestdag', official: true },
    { date: y('08-15'), name: 'O.L.V. Hemelvaart', official: true },
    { date: y('11-01'), name: 'Allerheiligen', official: true },
    { date: y('11-11'), name: 'Wapenstilstand', official: true },
    { date: y('12-25'), name: 'Kerstmis', official: true },
  ].sort((a, b) => a.date.localeCompare(b.date));
}

/** Feestdagen tussen twee datums (beide inbegrepen). */
export function holidaysBetween(from: LocalDate, to: LocalDate): Holiday[] {
  const out: Holiday[] = [];
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) {
    for (const h of belgianHolidays(year)) if (h.date >= from && h.date <= to) out.push(h);
  }
  return out;
}
