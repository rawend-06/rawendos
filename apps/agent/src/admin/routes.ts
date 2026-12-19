import { maintenanceTasks, type MaintenanceTask, type MetricsSnapshot, type TerminalTarget } from '@rawendos/shared';
import { HostingError } from '../hosting/files';
import type { Handler, Route } from '../hosting/routes';
import type { HostingService } from '../hosting/service';
import type { FileManager } from './files';
import type { Maintenance } from './maintenance';
import type { Panel } from './panel';
import type { TerminalManager } from './terminal';

const SEG = '([^/]+)';
const num = (v: string | null) => (v && /^\d+$/.test(v) ? Number(v) : undefined);
const str = (v: unknown, field: string) => {
  if (typeof v !== 'string' || !v) throw new HostingError(`${field} ontbreekt.`, 400, 'bad_request');
  return v;
};

/** Routes voor bestanden, prullenbak, terminal en onderhoud. */
export function adminRoutes(deps: { files: FileManager; terminal: TerminalManager; maintenance: Maintenance; hosting: HostingService; panel: Panel; snapshot: () => MetricsSnapshot | null; maxUpload: number }): Route[] {
  const { files, terminal, maintenance } = deps;
  const r = (method: string, path: string, handler: Handler): Route => ({ method, pattern: new RegExp(`^${path.replaceAll(':p', SEG)}$`), handler });
  const q = (url: URL, key: string) => str(url.searchParams.get(key), key);

  return [
    // bestanden
    r('GET', '/v1/files/roots', () => files.roots()),
    r('GET', '/v1/files/list', ({ url }) => files.list(q(url, 'path'))),
    r('GET', '/v1/files/read', ({ url }) => files.read(q(url, 'path'))),
    r('GET', '/v1/files/download', ({ url }) => files.download(q(url, 'path'))),
    r('GET', '/v1/files/search', ({ url }) => files.search(q(url, 'path'), q(url, 'q'))),
    r('PUT', '/v1/files/write', async (req) => {
      const b = await req.json<{ path?: unknown; content?: unknown; expectedModifiedAt?: unknown }>(6 * 1024 * 1024);
      if (typeof b.content !== 'string') throw new HostingError('Inhoud ontbreekt.', 400, 'bad_request');
      return files.write(str(b.path, 'path'), b.content, typeof b.expectedModifiedAt === 'number' ? b.expectedModifiedAt : undefined);
    }),
    r('POST', '/v1/files/create', async (req) => {
      const b = await req.json<{ dir?: unknown; name?: unknown; kind?: unknown }>();
      return files.create(str(b.dir, 'dir'), str(b.name, 'name'), b.kind === 'dir' ? 'dir' : 'file');
    }),
    r('POST', '/v1/files/upload', ({ url, raw }) => files.upload(q(url, 'dir'), q(url, 'name'), raw, deps.maxUpload)),
    r('POST', '/v1/files/move', async (req) => {
      const b = await req.json<{ from?: unknown; to?: unknown }>();
      return files.move(str(b.from, 'from'), str(b.to, 'to'));
    }),
    r('POST', '/v1/files/chmod', async (req) => {
      const b = await req.json<{ path?: unknown; mode?: unknown }>();
      return files.chmod(str(b.path, 'path'), str(b.mode, 'mode'));
    }),
    r('POST', '/v1/files/trash', async (req) => files.trash(str((await req.json<{ path?: unknown }>()).path, 'path'))),

    // prullenbak
    r('GET', '/v1/trash', () => files.trashList()),
    r('POST', '/v1/trash/:p/restore', ({ params: [id] }) => files.restore(id!)),
    r('DELETE', '/v1/trash/:p', async ({ params: [id] }) => {
      await files.purge(id!);
      return { ok: true };
    }),
    r('DELETE', '/v1/trash', () => files.emptyTrash()),

    // terminal (de verbinding zelf loopt via een WebSocket, zie index.ts)
    r('GET', '/v1/terminal', () => terminal.list()),
    r('POST', '/v1/terminal', async (req) => {
      const b = await req.json<{ target?: TerminalTarget; cols?: number; rows?: number }>();
      const t = b.target;
      if (!t || (t.kind !== 'host' && t.kind !== 'container')) throw new HostingError('Kies waar de terminal moet openen.', 400, 'bad_request');
      return terminal.create(t.kind === 'host' ? { kind: 'host' } : { kind: 'container', container: str(t.container, 'container') }, Number(b.cols), Number(b.rows));
    }),
    r('DELETE', '/v1/terminal/:p', ({ params: [id] }) => {
      terminal.close(id!);
      return { ok: true };
    }),

    // onderhoud
    // RawendOS zelf
    r('GET', '/v1/panel', () => deps.panel.info()),
    r('POST', '/v1/panel/update', () => deps.panel.update()),
    r('POST', '/v1/panel/publish', async (req) => {
      const b = await req.json<{ domain?: unknown; port?: unknown }>();
      return deps.hosting.publishPanel(str(b.domain, 'domain'), Number(b.port));
    }),

    r('GET', '/v1/maintenance/health', () => maintenance.health(deps.snapshot())),
    r('GET', '/v1/maintenance/updates', () => maintenance.updates()),
    r('GET', '/v1/maintenance/logs', ({ url }) =>
      maintenance.logs({ errorsOnly: url.searchParams.get('errors') === '1', since: num(url.searchParams.get('since')), tail: Math.min(Math.max(num(url.searchParams.get('tail')) ?? 300, 10), 2000) }),
    ),
    r('POST', '/v1/maintenance/:p', ({ params: [task] }) => {
      if (!maintenanceTasks.includes(task as MaintenanceTask)) throw new HostingError('Onbekende taak.', 400, 'bad_task');
      return maintenance.start(task as MaintenanceTask);
    }),
  ];
}
