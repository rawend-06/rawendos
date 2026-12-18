import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { appActions, appIds, checkAppValues, findApp, installAppSchema, type AppList, type Job } from '@rawendos/shared';
import type { ConfirmStore } from '../auth/confirm';
import type { HostingService } from '../hosting/service';
import { badRequest, parse } from '../lib/http';
import type { AgentClient } from '../metrics/agent-client';
import type { NotificationService } from '../notifications/service';

const idParams = z.object({ id: z.enum(appIds) });
const KEY = 'apps.domains';

/** Domeinen van apps, zodat een website niet per ongeluk hetzelfde domein krijgt. */
export class AppDomains {
  constructor(private readonly sqlite: Database.Database) {}

  all(): Record<string, string> {
    const row = this.sqlite.prepare('SELECT value FROM app_settings WHERE key = ?').get(KEY) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as Record<string, string>) : {};
  }
  private save(v: Record<string, string>) {
    this.sqlite.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(v));
  }
  set(id: string, domain: string | null) {
    const { [id]: _old, ...rest } = this.all();
    this.save(domain ? { ...rest, [id]: domain } : rest);
  }
  /** De agent weet wat er echt staat. Een app die bezig is laten we nog even zo. */
  sync(list: AppList) {
    const now = this.all();
    this.save(Object.fromEntries(list.apps.flatMap((a) => ((a.busy ? now[a.id] : a.domain) ? [[a.id, (a.busy ? now[a.id] : a.domain)!]] : []))));
  }
  /** Naam van de app die dit domein gebruikt. */
  owner(domain: string, except?: string) {
    const id = Object.entries(this.all()).find(([k, v]) => v === domain && k !== except)?.[0];
    return id ? (findApp(id)?.name ?? id) : null;
  }
}

/** Apps-winkel: alleen voor de beheerder (zie ADMIN_PREFIXES). */
export function appRoutes(app: FastifyInstance, deps: { hosting: HostingService; domains: AppDomains; confirm: ConfirmStore; notifications: NotificationService }) {
  const { hosting, domains, confirm, notifications } = deps;
  const agent = () => hosting.requireAgent();

  /** Meldt het resultaat, ook als je het scherm al gesloten hebt: downloaden kan lang duren. */
  const follow = (client: AgentClient, job: Job, what: string, name: string) => {
    let misses = 0;
    const poll = async () => {
      try {
        const j = await client.job(job.id, 0);
        if (j.state === 'running') return void setTimeout(poll, 3000).unref();
        const ok = j.state === 'done';
        notifications.notifyAdmins({ kind: 'app.job', level: ok ? 'success' : 'danger', title: `${name} ${what} ${ok ? 'gelukt' : 'mislukt'}`, body: ok ? 'Bekijk de app bij Apps.' : (j.lines.filter((l) => l.level === 'error').pop()?.text ?? 'Bekijk het verslag bij Apps.') });
      } catch {
        if (++misses < 60) setTimeout(poll, 5000).unref();
      }
    };
    setTimeout(poll, 2000).unref();
  };

  app.get('/api/apps', async () => {
    const list = await agent().apps();
    domains.sync(list);
    return list;
  });

  app.get('/api/apps/:id/values', (req) => agent().appValues(parse(idParams, req.params).id));

  app.get('/api/apps/:id/secrets', (req) => {
    const { id } = parse(idParams, req.params);
    confirm.require(req);
    return agent().appSecrets(id);
  });

  app.put('/api/apps/:id', async (req) => {
    const { id } = parse(idParams, req.params);
    const input = parse(installAppSchema, req.body);
    const def = findApp(id)!;
    const checked = checkAppValues(def, input.values);
    if ('error' in checked) throw badRequest(checked.error, 'validation');
    if (input.domain && !def.web) throw badRequest('Deze app heeft geen webpagina, dus een domein kan hier niet.');
    hosting.checkDomainFree(input.domain, undefined, id);
    confirm.require(req);
    const client = agent();
    const job = await client.installApp(id, { ...input, values: checked.values });
    domains.set(id, input.domain);
    follow(client, job, 'installeren', def.name);
    return job;
  });

  app.post('/api/apps/:id/:action', async (req) => {
    const { id, action } = parse(z.object({ id: z.enum(appIds), action: z.enum(appActions) }), req.params);
    const client = agent();
    const job = await client.appAction(id, action);
    if (action === 'update') follow(client, job, 'bijwerken', findApp(id)!.name);
    return job;
  });

  app.delete('/api/apps/:id', async (req) => {
    const { id } = parse(idParams, req.params);
    const { purge } = parse(z.object({ purge: z.enum(['0', '1']).default('0') }), req.query);
    confirm.require(req);
    return agent().removeApp(id, purge === '1');
  });
}
