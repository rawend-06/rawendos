import { lookup } from 'node:dns/promises';
import tls from 'node:tls';
import type { DomainCheck, SiteCheck } from '@rawendos/shared';
import type { NotificationService } from '../notifications/service';
import type { SiteRow, SiteStore } from './store';

export type Probe = (domain: string) => Promise<{ ok: boolean; ms: number | null }>;

/** Echte controle: haalt https://domein/ op. Alles onder 500 telt als bereikbaar. */
export const httpProbe: Probe = async (domain) => {
  const started = performance.now();
  try {
    const res = await fetch(`https://${domain}/`, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': 'RawendOS-uptime' } });
    await res.body?.cancel();
    return { ok: res.status < 500, ms: Math.round(performance.now() - started) };
  } catch {
    return { ok: false, ms: null };
  }
};

/** DEMO: geen echte domeinen, dus een nagebootste meting. */
export const demoProbe: Probe = async () => ({ ok: true, ms: Math.round(60 + Math.random() * 140) });

/**
 * Controleert elke minuut of elke site met een domein bereikbaar is, bewaart de meting
 * en stuurt een melding als een site offline gaat (2 keer na elkaar mislukt) of terugkomt.
 */
export class UptimeMonitor {
  private timer: NodeJS.Timeout | null = null;
  /** Aantal mislukte metingen na elkaar, per site. */
  private fails = new Map<number, number>();
  private running = false;

  constructor(
    private readonly store: SiteStore,
    private readonly notifications: NotificationService,
    /** Kiest per ronde de controle; in demo-modus de nagebootste. */
    private readonly probe: () => { probe: Probe; demo: boolean },
  ) {}

  start(interval = 60_000) {
    this.timer = setInterval(() => void this.tick(), interval);
    setTimeout(() => void this.tick(), 5_000).unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Sites die gecontroleerd worden: met domein, niet in onderhoud en niet uitgezet. */
  static watched = (site: SiteRow) => !!site.domain && !site.maintenance && !site.stopped;

  async tick(now = Date.now()) {
    if (this.running) return;
    this.running = true;
    try {
      const { probe, demo } = this.probe();
      const sites = this.store.list().filter(UptimeMonitor.watched);
      await Promise.all(sites.map((site) => this.check(site, probe, demo, now)));
      this.store.prune(now);
    } finally {
      this.running = false;
    }
  }

  async checkOne(site: SiteRow) {
    if (!UptimeMonitor.watched(site)) return null;
    const { probe, demo } = this.probe();
    return this.check(site, probe, demo, Date.now());
  }

  private async check(site: SiteRow, probe: Probe, demo: boolean, now: number): Promise<SiteCheck> {
    const result = await probe(site.domain!);
    const check = { t: now, ok: result.ok, ms: result.ms };
    this.store.addCheck(site.id, check);

    const label = demo ? ' (demo)' : '';
    const key = `site:${site.id}`;
    if (check.ok) {
      this.fails.delete(site.id);
      if (this.notifications.resolve(key, 0, now) !== null) {
        this.notifications.notifyAdmins({ kind: 'site.online', level: 'success', title: `${site.name} is weer online${label}`, body: `${site.domain} antwoordt opnieuw (${check.ms} ms).` });
      }
    } else {
      const fails = (this.fails.get(site.id) ?? 0) + 1;
      this.fails.set(site.id, fails);
      if (fails >= 2) this.notifications.problem(key, { kind: 'site.offline', level: 'danger', title: `${site.name} is offline${label}`, body: `${site.domain} antwoordt al 2 minuten niet.` }, now);
    }
    return check;
  }

  forget(siteId: number) {
    this.fails.delete(siteId);
    this.notifications.resolve(`site:${siteId}`);
  }
}

/** Maakt van een technische fout een zin waar je iets mee kan. */
function tlsError(e: NodeJS.ErrnoException) {
  if (e.code === 'ECONNREFUSED') return 'Poort 443 is dicht. Draait Caddy, en stuurt de router de poort door?';
  if (e.code?.startsWith('ERR_SSL')) return 'Er antwoordt een server, maar zonder geldig certificaat voor dit domein. Staat het domein in Caddy?';
  return `Geen https-verbinding: ${e.message}`;
}

/** Waar wijst het domein naar, werkt https en wanneer vervalt het certificaat? */
export async function checkDomain(domain: string): Promise<DomainCheck> {
  const result: DomainCheck = { domain, addresses: [], dnsOk: false, httpsOk: false, httpStatus: null, certExpires: null, error: null };
  try {
    result.addresses = (await lookup(domain, { all: true })).map((a) => a.address);
    result.dnsOk = result.addresses.length > 0;
  } catch {
    result.error = 'Het domein bestaat niet of wijst nergens naar (DNS).';
    return result;
  }

  try {
    result.certExpires = await new Promise<number | null>((resolve, reject) => {
      const socket = tls.connect({ host: domain, port: 443, servername: domain, timeout: 8000 }, () => {
        const cert = socket.getPeerCertificate();
        const authorized = socket.authorized;
        socket.end();
        if (!authorized) reject(new Error(`Het certificaat is niet geldig (${String(socket.authorizationError)}).`));
        else resolve(cert?.valid_to ? Date.parse(cert.valid_to) : null);
      });
      socket.on('timeout', () => {
        socket.destroy();
        reject(new Error('Poort 443 antwoordt niet. Staat de poort open in de router?'));
      });
      socket.on('error', (e: NodeJS.ErrnoException) => reject(new Error(tlsError(e))));
    });
  } catch (error) {
    result.error = (error as Error).message;
    return result;
  }

  try {
    const res = await fetch(`https://${domain}/`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    await res.body?.cancel();
    result.httpStatus = res.status;
    result.httpsOk = res.status < 500;
    if (!result.httpsOk) result.error = `De site geeft een foutcode (${res.status}).`;
  } catch {
    result.error = 'De site antwoordt niet via https.';
  }
  return result;
}
