/** Wat er vanuit een andere app gedeeld werd (Android, zie public/share-target.js). */

const CACHE = 'rawendos-gedeeld';

export interface Incoming {
  files: File[];
  text: string;
}

export async function readIncoming(): Promise<Incoming> {
  if (!('caches' in window)) return { files: [], text: '' };
  const cache = await caches.open(CACHE);
  const files: File[] = [];
  let text = '';
  for (const req of await cache.keys()) {
    const res = await cache.match(req);
    if (!res) continue;
    if (new URL(req.url).pathname === '/gedeeld/tekst') text = await res.text();
    else files.push(new File([await res.blob()], decodeURIComponent(res.headers.get('X-Name') ?? 'bestand'), { type: res.headers.get('Content-Type') ?? '' }));
  }
  return { files, text };
}

export const clearIncoming = () => ('caches' in window ? caches.delete(CACHE) : Promise.resolve(false));

/** Bestanden die je op een andere pagina verder gebruikt, bv. van Delen naar Printer. */
let handoff: File | null = null;
export const passFile = (file: File) => (handoff = file);
export const takeFile = () => {
  const f = handoff;
  handoff = null;
  return f;
};
