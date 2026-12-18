import type { SpeedResult } from '@rawendos/shared';
import { HostingError } from '../hosting/files';

const BASE = 'https://speed.cloudflare.com';
const WARMUP = 1500;
const DURATION = 8000;

/**
 * Snelheidstest via Cloudflare, vanaf de server zelf. Verschillende verbindingen tegelijk,
 * en de eerste 1,5 seconde telt niet mee (de verbinding moet op gang komen).
 */
export async function runSpeedtest(): Promise<SpeedResult> {
  try {
    const ping = await latency();
    const down = await measure(4, async (signal, add) => {
      const res = await fetch(`${BASE}/__down?bytes=50000000`, { signal });
      if (!res.ok || !res.body) throw new Error(`Cloudflare antwoordt met ${res.status}`);
      for await (const chunk of res.body) add((chunk as Uint8Array).length);
    });
    const payload = Buffer.alloc(1_000_000);
    const up = await measure(4, async (signal, add) => {
      const res = await fetch(`${BASE}/__up`, { method: 'POST', body: payload, signal });
      if (!res.ok) throw new Error(`Cloudflare antwoordt met ${res.status}`);
      await res.arrayBuffer();
      add(payload.length);
    });
    return { down, up, ping };
  } catch (error) {
    throw new HostingError(`De snelheidstest is mislukt: ${error instanceof Error ? error.message : 'geen internet'}.`, 502, 'speedtest_failed');
  }
}

async function latency() {
  const times: number[] = [];
  for (let i = 0; i < 6; i++) {
    const t = performance.now();
    const res = await fetch(`${BASE}/__down?bytes=0`, { signal: AbortSignal.timeout(5000) });
    await res.arrayBuffer();
    times.push(performance.now() - t);
  }
  // De eerste bevat ook het opzetten van de verbinding.
  return Math.round(Math.min(...times.slice(1)) * 10) / 10;
}

async function measure(streams: number, once: (signal: AbortSignal, add: (bytes: number) => void) => Promise<void>): Promise<number> {
  const stop = new AbortController();
  const started = performance.now();
  let bytes = 0;
  const add = (n: number) => {
    if (performance.now() - started >= WARMUP && !stop.signal.aborted) bytes += n;
  };
  const timer = setTimeout(() => stop.abort(), DURATION);
  const results = await Promise.allSettled(
    Array.from({ length: streams }, async () => {
      while (!stop.signal.aborted) await once(stop.signal, add);
    }),
  );
  clearTimeout(timer);
  const seconds = (Math.min(performance.now() - started, DURATION) - WARMUP) / 1000;
  if (!bytes || seconds <= 0) {
    const failed = results.find((r) => r.status === 'rejected' && (r.reason as Error).name !== 'AbortError') as PromiseRejectedResult | undefined;
    throw (failed?.reason as Error | undefined) ?? new Error('er kwamen geen gegevens door');
  }
  return Math.round(((bytes * 8) / seconds / 1e6) * 10) / 10;
}
