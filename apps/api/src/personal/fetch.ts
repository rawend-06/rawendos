import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import type Database from 'better-sqlite3';

/** Adressen die nooit opgehaald mogen worden (de server zelf, link-local, ...). */
const never = new BlockList();
never.addSubnet('127.0.0.0', 8);
never.addSubnet('0.0.0.0', 8);
never.addSubnet('169.254.0.0', 16);
never.addSubnet('224.0.0.0', 4);
never.addAddress('::1', 'ipv6');
never.addAddress('::', 'ipv6');
never.addSubnet('fe80::', 10, 'ipv6');

/** Thuisnetwerk: alleen de beheerder mag daar agenda's van ophalen. */
const privateNets = new BlockList();
privateNets.addSubnet('10.0.0.0', 8);
privateNets.addSubnet('172.16.0.0', 12);
privateNets.addSubnet('192.168.0.0', 16);
privateNets.addSubnet('100.64.0.0', 10);
privateNets.addSubnet('fc00::', 7, 'ipv6');

async function checkHost(hostname: string, allowPrivate: boolean) {
  const host = hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true }).catch(() => []);
  if (!addresses.length) throw new Error('Dit adres bestaat niet.');
  for (const a of addresses) {
    const type = a.family === 6 ? 'ipv6' : 'ipv4';
    if (never.check(a.address, type)) throw new Error('Dit adres mag niet opgehaald worden.');
    if (!allowPrivate && privateNets.check(a.address, type)) throw new Error('Adressen in je eigen netwerk kan alleen de beheerder gebruiken.');
  }
}

/**
 * Een agenda-link ophalen: alleen http(s), max. 3 doorverwijzingen, 15 s en 10 MB.
 * Tegen misbruik: geen adressen van de server zelf; thuisnetwerk alleen voor de beheerder.
 */
export async function fetchCalendar(url: string, allowPrivate: boolean): Promise<string> {
  let current = new URL(url);
  for (let hop = 0; hop < 4; hop++) {
    if (!/^https?:$/.test(current.protocol)) throw new Error('Alleen http- en https-links werken.');
    await checkHost(current.hostname, allowPrivate);
    const res = await fetch(current, {
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
      headers: { Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.5', 'User-Agent': 'RawendOS-agenda/1.0' },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location')!, current);
      continue;
    }
    if (!res.ok) throw new Error(`De agenda antwoordde met fout ${res.status}.`);
    const reader = res.body?.getReader();
    if (!reader) return '';
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 10 * 1024 * 1024) {
        await reader.cancel();
        throw new Error('Deze agenda is groter dan 10 MB.');
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  throw new Error('Te veel doorverwijzingen.');
}

export interface Place {
  lat: number;
  lon: number;
  label: string;
}

/**
 * Locatie opzoeken voor de kaart bij een afspraak (OpenStreetMap Nominatim).
 * Resultaten worden 30 dagen bewaard, zodat elke locatie maar één keer gevraagd wordt.
 */
export async function geocode(sqlite: Database.Database, query: string): Promise<Place | null> {
  const q = query.trim().toLowerCase().slice(0, 300);
  if (!q) return null;
  const cached = sqlite.prepare('SELECT lat, lon, label, at FROM geocache WHERE query = ?').get(q) as { lat: number | null; lon: number | null; label: string | null; at: number } | undefined;
  if (cached && cached.at > Date.now() - 30 * 86_400_000) return cached.lat == null ? null : { lat: cached.lat, lon: cached.lon!, label: cached.label ?? '' };
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=nl&q=${encodeURIComponent(q)}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'RawendOS/1.0 (persoonlijke agenda)' }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error('De kaartdienst antwoordt niet.');
  const [hit] = (await res.json()) as { lat: string; lon: string; display_name: string }[];
  const place = hit ? { lat: Number(hit.lat), lon: Number(hit.lon), label: hit.display_name } : null;
  sqlite
    .prepare('INSERT INTO geocache (query, lat, lon, label, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(query) DO UPDATE SET lat = excluded.lat, lon = excluded.lon, label = excluded.label, at = excluded.at')
    .run(q, place?.lat ?? null, place?.lon ?? null, place?.label ?? null, Date.now());
  return place;
}
