import type { Readable } from 'node:stream';
import type { Job, RouteInput, Site, SiteFiles, SiteStatus } from '@rawendos/shared';
import { conflict, HttpError, notFound } from '../lib/http';
import type { AgentClient } from '../metrics/agent-client';
import type { NotificationService } from '../notifications/service';
import { UptimeMonitor } from './monitor';
import type { SiteRow, SiteStore } from './store';

const FILES_TTL = 20_000;

/**
 * Verbindt de instellingen van een site (database) met wat er op de server staat (agent).
 * De agent doet het werk; hier wordt bijgehouden wat de bedoeling is.
 */
export class HostingService {
  private files = new Map<string, { at: number; data: SiteFiles | null }>();

  constructor(
    private readonly agent: AgentClient | null,
    private readonly store: SiteStore,
    private readonly monitor: UptimeMonitor,
    private readonly notifications: NotificationService,
    private readonly isDemo: () => boolean,
  ) {}

  requireAgent() {
    if (!this.agent) throw new HttpError(503, 'agent_missing', 'Er is geen agent ingesteld voor deze server.');
    return this.agent;
  }

  row(name: string) {
    const row = this.store.get(name);
    if (!row) throw notFound('Deze website bestaat niet.');
    return row;
  }

  /** Bestandsinfo van de agent, kort bewaard (mappen doorlopen kost tijd). */
  private async filesOf(name: string, fresh = false): Promise<SiteFiles | null> {
    const cached = this.files.get(name);
    if (!fresh && cached && Date.now() - cached.at < FILES_TTL) return cached.data;
    let data: SiteFiles | null = null;
    try {
      data = this.agent ? await this.agent.site(name) : null;
    } catch (error) {
      if (!(error instanceof HttpError && error.statusCode === 404)) return cached?.data ?? null;
    }
    this.files.set(name, { at: Date.now(), data });
    if (data) {
      const row = this.store.get(name);
      if (row && (row.kind !== data.kind || row.framework !== data.framework)) this.store.update(name, { kind: data.kind, framework: data.framework });
    }
    return data;
  }

  status(row: SiteRow, files: SiteFiles | null): SiteStatus {
    if (row.maintenance) return 'maintenance';
    if (row.stopped) return 'stopped';
    if (!row.domain) return files?.kind === 'compose' && files.containers.some((c) => c.state === 'running') ? 'online' : 'no-domain';
    const last = this.store.lastCheck(row.id);
    if (!last) return 'unknown';
    return last.ok ? 'online' : 'offline';
  }

  async toSite(row: SiteRow, fresh = false): Promise<Site> {
    const files = await this.filesOf(row.name, fresh);
    const updated = this.store.get(row.name) ?? row;
    const last = this.store.lastCheck(row.id);
    return {
      id: updated.id,
      name: updated.name,
      kind: updated.kind,
      framework: updated.framework,
      domain: updated.domain,
      port: updated.port,
      maintenance: updated.maintenance,
      stopped: updated.stopped,
      protected: updated.protected,
      status: this.status(updated, files),
      responseMs: last?.ms ?? null,
      lastCheckAt: last?.t ?? null,
      uptime: this.store.summary(row.id),
      size: files?.size ?? null,
      linked: files?.linked ?? false,
      path: files?.path ?? null,
      containers: files?.containers ?? [],
      createdAt: updated.createdAt,
      lastDeployAt: updated.lastDeployAt,
    };
  }

  list() {
    return Promise.all(this.store.list().map((row) => this.toSite(row)));
  }

  routeFor(row: SiteRow): RouteInput | null {
    if (!row.domain) return null;
    return { domain: row.domain, mode: row.maintenance ? 'maintenance' : row.stopped ? 'offline' : 'serve', kind: row.kind, port: row.port };
  }

  /** Zet de Caddy-instelling op de server gelijk met de database. Een gevonden poort wordt bewaard. */
  async applyRoute(row: SiteRow): Promise<Site['notice']> {
    const result = await this.requireAgent().route(row.name, this.routeFor(row));
    if (row.domain && result.port && result.port !== row.port) {
      row.port = result.port;
      this.store.update(row.name, { port: result.port });
    }
    return result.external ? { level: 'info', text: `${row.domain} staat al in je eigen Caddyfile. RawendOS laat dat zo en houdt de site in het oog.` } : undefined;
  }

  /** Wordt ingevuld door de apps-winkel: naam van de app die een domein gebruikt. */
  appWithDomain: (domain: string, exceptApp?: string) => string | null = () => null;

  checkDomainFree(domain: string | null | undefined, except?: string, exceptApp?: string) {
    if (!domain) return;
    const usedBy = this.appWithDomain(domain, exceptApp);
    if (usedBy) throw conflict(`Het domein ${domain} hoort al bij ${usedBy}.`);
    const other = this.store.byDomain(domain);
    if (other && other.name !== except) throw conflict(`Het domein ${domain} hoort al bij ${other.name}.`);
  }

  async deploy(row: SiteRow, body: Readable) {
    const job = await this.requireAgent().deploy(row.name, body, row.protected);
    this.store.update(row.name, { lastDeployAt: Date.now() });
    this.watch(job, row.name, 'Nieuwe versie');
    return job;
  }

  /**
   * Volgt een taak op de achtergrond: na afloop de site opnieuw bekijken en meteen controleren,
   * en de beheerder een melding sturen (ook als die het scherm al gesloten heeft).
   */
  watch(job: Job, name: string, what: string) {
    if (!this.agent) return;
    const agent = this.agent;
    let misses = 0;
    const poll = async () => {
      try {
        const current = await agent.job(job.id, Number.MAX_SAFE_INTEGER);
        if (current.state === 'running') return void setTimeout(poll, 2000);
        this.files.delete(name);
        const row = this.store.get(name);
        if (current.state === 'done') {
          if (row) {
            await this.filesOf(name, true);
            await this.monitor.checkOne(this.store.get(name)!).catch(() => null);
          }
          this.notifications.notifyAdmins({ kind: 'site.job', level: 'success', title: `${what} van ${name} gelukt${this.isDemo() ? ' (demo)' : ''}`, body: 'Bekijk het verslag bij Websites.' });
        } else {
          const last = (await agent.job(job.id, 0).catch(() => null))?.lines.filter((l) => l.level === 'error').pop()?.text;
          this.notifications.notifyAdmins({ kind: 'site.job', level: 'danger', title: `${what} van ${name} mislukt${this.isDemo() ? ' (demo)' : ''}`, body: last ?? 'Bekijk het verslag bij Websites.' });
        }
      } catch {
        if (++misses < 30) setTimeout(poll, 5000);
      }
    };
    setTimeout(poll, 1500);
  }

  forget(name: string) {
    this.files.delete(name);
  }
}
