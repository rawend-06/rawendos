import type { EnergyReport } from '@rawendos/shared';
import { euro } from '@/features/personal/format';
import { decimal } from '@/lib/format';

const HOURS_PER_YEAR = 8766;

export const watt = (w: number | null) => (w === null ? '–' : w >= 1000 ? `${decimal(w / 1000, 2)} kW` : `${decimal(w, w >= 10 ? 0 : 1)} W`);
export const kwh = (v: number) => `${decimal(v, v >= 100 ? 0 : v >= 1 ? 1 : 2)} kWh`;
/** Prijs is in euro per kWh; euro() verwacht centen. */
export const cost = (kwhValue: number, price: number) => euro(kwhValue * price * 100);
export const perYear = (watts: number, price: number) => euro((watts / 1000) * HOURS_PER_YEAR * price * 100, { round: true });

export interface Tip {
  title: string;
  text: string;
}

/** Bespaartips op basis van wat er echt gemeten is. Bedragen zijn een berekening, geen belofte. */
export function savingTips(r: EnergyReport): Tip[] {
  const tips: Tip[] = [];
  const active = r.meters.filter((m) => m.active);
  const top = active.find((m) => m.kwh > 0);

  if (top && active.length > 1 && r.total > 0 && top.kwh / r.total >= 0.4) {
    tips.push({ title: `${top.name} verbruikt het meest`, text: `Goed voor ${Math.round((top.kwh / r.total) * 100)}% van het totaal in deze periode. Hier levert zuiniger zijn het meeste op.` });
  }
  for (const m of active.filter((m) => m.kind === 'fixed' && m.hoursPerDay! >= 4 && m.watts! >= 20).slice(0, 2)) {
    const saved = (m.watts! / 1000) * 365 * r.price;
    tips.push({ title: `${m.name} een uur per dag minder`, text: `Dat scheelt ongeveer ${euro(saved * 100)} per jaar.` });
  }
  const server = active.find((m) => m.kind === 'estimate');
  if (server?.now) {
    tips.push({ title: `${server.name} draait dag en nacht`, text: `Elke 5 watt minder scheelt ${perYear(5, r.price)} per jaar. Stop containers die je niet gebruikt en laat schijven slapen als ze stil zijn.` });
    tips.push({ title: 'Meet het precies', text: `Het verbruik van ${server.name} is nu een schatting. Met een slimme stekker van Shelly of met Tasmota weet je het zeker.` });
  }
  for (const m of active.filter((m) => (m.kind === 'shelly' || m.kind === 'tasmota') && m.now !== null && m.now >= 1 && m.now <= 15).slice(0, 2)) {
    tips.push({ title: `${m.name} lijkt op stand-by te staan`, text: `Nu ${watt(m.now)}. Blijft dat zo, dan kost dat ${perYear(m.now!, r.price)} per jaar.` });
  }
  if (!tips.length) tips.push({ title: 'Voeg meer toestellen toe', text: 'Hoe meer toestellen je meet, hoe duidelijker het wordt waar je kan besparen.' });
  return tips;
}
