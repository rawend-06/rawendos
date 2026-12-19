import type { IncomingMessage } from 'node:http';
import { containerActions, siteActions, type ContainerAction, type RouteInput, type SiteAction } from '@rawendos/shared';
import { HostingError } from './files';
import type { HostingService } from './service';

export interface Request {
  method: string;
  url: URL;
  params: string[];
  raw: IncomingMessage;
  json<T>(limit?: number): Promise<T>;
}

export type Handler = (req: Request) => Promise<unknown> | unknown;
export interface Route {
  method: string;
  pattern: RegExp;
  handler: Handler;
}

const SEG = '([^/]+)';
const num = (v: string | null) => (v && /^\d+$/.test(v) ? Number(v) : undefined);
const protectList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !x.includes('..')).slice(0, 30) : []);

/** Routes voor containers, sites en taken. Alles wat schrijft is POST, PUT of DELETE. */
export function hostingRoutes(h: HostingService): Route[] {
  const r = (method: string, path: string, handler: Handler): Route => ({ method, pattern: new RegExp(`^${path.replaceAll(':p', SEG)}$`), handler });

  return [
    r('GET', '/v1/containers', () => h.containers()),
    r('POST', '/v1/containers/:p/:p', async ({ params: [name, action] }) => {
      if (!containerActions.includes(action as ContainerAction)) throw new HostingError('Onbekende actie.', 400, 'bad_action');
      await h.containerAction(name!, action as ContainerAction);
      return { ok: true };
    }),
    r('GET', '/v1/containers/:p/logs', ({ params: [name], url }) => h.containerLogs(name!, num(url.searchParams.get('since')), num(url.searchParams.get('tail')) ?? 300)),

    r('GET', '/v1/projects', () => h.projects()),
    r('GET', '/v1/sites/:p', ({ params: [name] }) => h.site(name!)),
    r('POST', '/v1/sites/:p/deploy', ({ params: [name], url, raw }) => {
      const protect = (url.searchParams.get('protect') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      return h.deploy(name!, raw, protectList(protect));
    }),
    r('POST', '/v1/sites/:p/link', async (req) => {
      const body = await req.json<{ path?: unknown }>();
      if (typeof body.path !== 'string') throw new HostingError('Pad ontbreekt.', 400, 'bad_request');
      return h.link(req.params[0]!, body.path);
    }),
    r('POST', '/v1/sites/:p/actions/:p', ({ params: [name, action] }) => {
      if (!siteActions.includes(action as SiteAction)) throw new HostingError('Onbekende actie.', 400, 'bad_action');
      return h.action(name!, action as SiteAction);
    }),
    r('GET', '/v1/sites/:p/logs', ({ params: [name], url }) => h.siteLogs(name!, num(url.searchParams.get('since')), num(url.searchParams.get('tail')) ?? 300)),
    r('PUT', '/v1/sites/:p/route', async (req) => {
      const body = await req.json<RouteInput | null>();
      if (body !== null && (typeof body !== 'object' || typeof body.domain !== 'string' || !['serve', 'maintenance', 'offline'].includes(body.mode) || !['static', 'build', 'compose'].includes(body.kind))) {
        throw new HostingError('Ongeldige route.', 400, 'bad_request');
      }
      const port = body && typeof body.port === 'number' && Number.isInteger(body.port) && body.port > 0 && body.port < 65536 ? body.port : null;
      return h.route(req.params[0]!, body && { domain: body.domain, mode: body.mode, kind: body.kind, port });
    }),
    r('GET', '/v1/sites/:p/hints', ({ params: [name] }) => h.hints(name!)),
    r('GET', '/v1/sites/:p/backups', ({ params: [name] }) => h.backupsOf(name!)),
    r('POST', '/v1/sites/:p/backups/:p/restore', async (req) => {
      const body = await req.json<{ protected?: unknown }>();
      return h.restore(req.params[0]!, req.params[1]!, protectList(body.protected));
    }),
    r('DELETE', '/v1/sites/:p', ({ params: [name], url }) => h.remove(name!, url.searchParams.get('purge') === '1')),

    r('GET', '/v1/jobs/:p', ({ params: [id], url }) => {
      const job = h.jobs.get(id!, num(url.searchParams.get('from')) ?? 0);
      if (!job) throw new HostingError('Taak niet gevonden.', 404, 'not_found');
      return job;
    }),
  ];
}

export function match(routes: Route[], method: string, path: string) {
  for (const route of routes) {
    if (route.method !== method) continue;
    const m = route.pattern.exec(path);
    if (m) return { route, params: m.slice(1).map((p) => decodeURIComponent(p)) };
  }
  return null;
}

/** Leest een JSON-body (standaard max. 64 kB). */
export async function readJson<T>(req: IncomingMessage, limit = 64 * 1024): Promise<T> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new HostingError('Te groot verzoek.', 413, 'too_large');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HostingError('Ongeldige JSON.', 400, 'bad_json');
  }
}
