import type { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { containerActions, createSiteSchema, linkSiteSchema, siteActions, siteNameSchema, updateSiteSchema, type SiteAction } from '@rawendos/shared';
import { badRequest, conflict, parse } from '../lib/http';
import { checkDomain, type UptimeMonitor } from './monitor';
import type { HostingService } from './service';
import type { SiteStore } from './store';

const nameParam = z.object({ name: siteNameSchema });
const logQuery = z.object({ since: z.coerce.number().int().positive().optional(), tail: z.coerce.number().int().min(10).max(2000).default(300) });
const ZIP_TYPES = ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'];

/** Websites, containers en taken. Alles hier is alleen voor de beheerder (zie ADMIN_PREFIXES). */
export function hostingRoutes(app: FastifyInstance, deps: { service: HostingService; store: SiteStore; monitor: UptimeMonitor }) {
  const { service, store, monitor } = deps;

  // Een upload stroomt rechtstreeks door naar de agent; die bewaakt ook de maximale grootte.
  app.addContentTypeParser(ZIP_TYPES, (_req, payload, done) => done(null, payload));

  // ---------------------------------------------------------------- containers

  app.get('/api/containers', () => service.requireAgent().containers());

  app.post('/api/containers/:name/:action', async (req) => {
    const { name, action } = parse(z.object({ name: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/), action: z.enum(containerActions) }), req.params);
    return service.requireAgent().containerAction(name, action);
  });

  app.get('/api/containers/:name/logs', async (req) => {
    const { name } = parse(z.object({ name: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/) }), req.params);
    const { since, tail } = parse(logQuery, req.query);
    return service.requireAgent().containerLogs(name, since, tail);
  });

  // ---------------------------------------------------------------- sites

  app.get('/api/sites', () => service.list());

  /** Mappen op de server die je als site kan koppelen (zonder de al gekoppelde). */
  app.get('/api/projects', async () => {
    const projects = await service.requireAgent().projects();
    const known = new Set((await service.list()).map((s) => s.path));
    return projects.filter((p) => !known.has(p.path));
  });

  app.post('/api/sites', async (req, reply) => {
    const input = parse(createSiteSchema, req.body);
    if (store.get(input.name)) throw conflict('Er is al een website met deze naam.');
    service.checkDomainFree(input.domain);
    const row = store.create({ name: input.name, domain: input.domain ?? null, port: input.port ?? null });
    reply.status(201);
    return service.toSite(row, true);
  });

  app.post('/api/sites/link', async (req, reply) => {
    const input = parse(linkSiteSchema, req.body);
    if (store.get(input.name)) throw conflict('Er is al een website met deze naam.');
    service.checkDomainFree(input.domain);
    const files = await service.requireAgent().link(input.name, input.path);
    let row = store.create({ name: input.name, domain: input.domain ?? null, port: input.port ?? null, kind: files.kind, framework: files.framework });
    if (row.domain) {
      try {
        await service.applyRoute(row);
      } catch (error) {
        // Domein lukte niet: de site blijft gekoppeld, zonder domein.
        row = store.update(row.name, { domain: null })!;
        req.log.warn(error);
      }
    }
    // Een app die nog gebouwd moet worden, meteen bouwen.
    if (files.kind === 'build' || files.kind === 'compose') {
      const job = await service.requireAgent().siteAction(row.name, 'rebuild').catch(() => null);
      if (job) service.watch(job, row.name, 'Bouwen');
    }
    reply.status(201);
    return service.toSite(row, true);
  });

  app.get('/api/sites/:name', async (req) => {
    const { name } = parse(nameParam, req.params);
    return service.toSite(service.row(name), true);
  });

  app.patch('/api/sites/:name', async (req) => {
    const { name } = parse(nameParam, req.params);
    const input = parse(updateSiteSchema, req.body);
    const before = service.row(name);
    service.checkDomainFree(input.domain, name);
    const next = { ...before, ...input, protected: input.protected ? [...new Set(input.protected)] : before.protected };
    if (next.domain && next.kind === 'compose' && !next.port) throw badRequest('Vul de poort van de Docker-app in om een domein te koppelen.');

    const routeChanged = JSON.stringify(service.routeFor(before)) !== JSON.stringify(service.routeFor(next));
    // Eerst op de server; lukt dat niet, dan blijft de database zoals ze was.
    if (routeChanged) await service.applyRoute(next);
    const row = store.update(name, { domain: next.domain, port: next.port, maintenance: next.maintenance, protected: next.protected })!;
    if (routeChanged) {
      monitor.forget(row.id);
      void monitor.checkOne(row).catch(() => null);
    }
    return service.toSite(row);
  });

  app.post('/api/sites/:name/deploy', async (req) => {
    const { name } = parse(nameParam, req.params);
    const row = service.row(name);
    if (!req.body || typeof (req.body as Readable).pipe !== 'function') throw badRequest('Stuur de site als zip.');
    return service.deploy(row, req.body as Readable);
  });

  app.post('/api/sites/:name/actions/:action', async (req) => {
    const { name, action } = parse(z.object({ name: siteNameSchema, action: z.enum(siteActions) }), req.params);
    const row = service.row(name);
    const labels: Record<SiteAction, string> = { start: 'Starten', stop: 'Stoppen', restart: 'Herstarten', rebuild: 'Opnieuw bouwen' };

    // Aan- of uitzetten bepaalt ook wat het domein toont (de site of "Offline").
    if (action === 'start' || action === 'stop') {
      const next = { ...row, stopped: action === 'stop' };
      if (next.domain) await service.applyRoute(next);
      store.update(name, { stopped: next.stopped });
      monitor.forget(row.id);
    }
    if (row.kind !== 'compose' && action !== 'rebuild') {
      service.forget(name);
      return { job: null, site: await service.toSite(store.get(name)!) };
    }
    const job = await service.requireAgent().siteAction(name, action);
    service.watch(job, name, labels[action]);
    return { job, site: await service.toSite(store.get(name)!) };
  });

  app.get('/api/sites/:name/logs', async (req) => {
    const { name } = parse(nameParam, req.params);
    const { since, tail } = parse(logQuery, req.query);
    service.row(name);
    return service.requireAgent().siteLogs(name, since, tail);
  });

  app.get('/api/sites/:name/backups', async (req) => {
    const { name } = parse(nameParam, req.params);
    service.row(name);
    return service.requireAgent().backups(name);
  });

  app.post('/api/sites/:name/backups/:id/restore', async (req) => {
    const { name, id } = parse(z.object({ name: siteNameSchema, id: z.string().regex(/^[\w-]{1,80}$/) }), req.params);
    const row = service.row(name);
    const job = await service.requireAgent().restore(name, id, row.protected);
    service.watch(job, name, 'Terugzetten');
    return job;
  });

  app.get('/api/sites/:name/uptime', async (req) => {
    const { name } = parse(nameParam, req.params);
    const { range } = parse(z.object({ range: z.enum(['24h', '7d', '30d']).default('24h') }), req.query);
    return store.uptime(service.row(name).id, range);
  });

  app.get('/api/sites/:name/domain-check', async (req) => {
    const { name } = parse(nameParam, req.params);
    const row = service.row(name);
    if (!row.domain) throw badRequest('Deze site heeft nog geen domein.');
    return checkDomain(row.domain);
  });

  app.delete('/api/sites/:name', async (req) => {
    const { name } = parse(nameParam, req.params);
    const { purge } = parse(z.object({ purge: z.enum(['0', '1']).default('0') }), req.query);
    const row = service.row(name);
    const job = await service.requireAgent().removeSite(name, purge === '1');
    store.remove(name);
    monitor.forget(row.id);
    service.forget(name);
    return job;
  });

  // ---------------------------------------------------------------- taken

  app.get('/api/jobs/:id', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const { from } = parse(z.object({ from: z.coerce.number().int().min(0).default(0) }), req.query);
    return service.requireAgent().job(id, from);
  });
}
