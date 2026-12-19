import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import { FileManager, FileStream } from './admin/files';
import { DemoMaintenance, LinuxMaintenance } from './admin/maintenance';
import { Panel } from './admin/panel';
import { adminRoutes } from './admin/routes';
import { TerminalManager } from './admin/terminal';
import { timingSafeEqual } from 'node:crypto';
import type { Collector } from './collector';
import { DemoCollector } from './demo/collector';
import { LinuxCollector } from './linux/collector';
import { hostingConfig } from './hosting/config';
import { DemoRuntime } from './hosting/demo';
import { seedDemo } from './hosting/demo-seed';
import { DockerRuntime } from './hosting/docker';
import { HostingError } from './hosting/files';
import { hostingRoutes, match, readJson } from './hosting/routes';
import { HostingService } from './hosting/service';
import { AppStore } from './apps/service';
import { appRoutes } from './apps/routes';
import { DemoDatabases } from './databases/demo';
import { databaseRoutes } from './databases/routes';
import { Databases } from './databases/service';
import { DemoNetwork } from './network/demo';
import { LinuxNetwork } from './network/linux';
import { networkRoutes } from './network/routes';
import { DemoPrinter } from './printer/demo';
import { LinuxPrinter } from './printer/linux';
import { printerRoutes } from './printer/routes';

/**
 * RawendOS-agent: draait op de server zelf (niet in Docker). Geeft de API systeemgegevens
 * en voert een vaste lijst opdrachten uit: hosting (Docker, Caddy, sites), bestanden,
 * terminal en onderhoud.
 * Luistert standaard alleen lokaal en vraagt een geheime sleutel bij elk verzoek.
 */

const production = process.env.NODE_ENV === 'production';
const host = process.env.RAWENDOS_AGENT_HOST ?? '127.0.0.1';
const port = Number(process.env.RAWENDOS_AGENT_PORT ?? 4100);
const token = process.env.RAWENDOS_AGENT_TOKEN ?? (production ? '' : 'dev-agent-token');
const mode = process.env.RAWENDOS_AGENT_MODE ?? (process.platform === 'linux' ? 'linux' : 'demo');

if (token.length < 16 && production) {
  console.error('[agent] RAWENDOS_AGENT_TOKEN ontbreekt of is te kort (minstens 16 tekens).');
  process.exit(1);
}

const collector: Collector = mode === 'linux' ? new LinuxCollector(process.env.RAWENDOS_HOST_ROOT ?? '/') : new DemoCollector();
if (mode !== 'linux') console.warn('[agent] DEMO-modus: de gegevens zijn nagebootst, niet van een echte server.');

function authorized(req: IncomingMessage) {
  const header = req.headers.authorization ?? '';
  const given = Buffer.from(header.replace(/^Bearer\s+/i, ''));
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

// ---------------------------------------------------------------- hosting (fase 2)

const hostingCfg = hostingConfig(mode);
const runtime = mode === 'linux' ? new DockerRuntime(hostingCfg) : new DemoRuntime();
const hosting = new HostingService(hostingCfg, runtime);

// ---------------------------------------------------------------- beheer (fase 3)

const fileRoots = (process.env.RAWENDOS_FILE_ROOTS ?? hostingCfg.homeDir).split(',').map((p) => p.trim()).filter(Boolean);
const files = new FileManager(fileRoots, join(hostingCfg.dataDir, 'trash'), mode === 'linux' ? 'linux' : 'demo');
const terminal = new TerminalManager(mode === 'linux' ? 'linux' : 'demo', hostingCfg.homeDir);
const maintenance =
  mode === 'linux' ? new LinuxMaintenance(hosting.jobs, runtime, hostingCfg.caddyContainer) : new DemoMaintenance(hosting.jobs, runtime, hostingCfg.caddyContainer);
const dbDeps = { runtime, jobs: hosting.jobs, dataDir: hostingCfg.dataDir, roots: () => fileRoots };
const routes = [
  ...hostingRoutes(hosting),
  ...adminRoutes({ files, terminal, maintenance, hosting, panel: new Panel(process.env.RAWENDOS_APP_DIR || null), snapshot: () => collector.snapshot(), maxUpload: hostingCfg.maxUpload }),
  // Fase 5: netwerk, toestellen, firewall en stroommeters.
  ...networkRoutes(mode === 'linux' ? new LinuxNetwork(runtime) : new DemoNetwork()),
  // Fase 6: printer, databases en apps. (Delen gebeurt volledig in de API.)
  ...printerRoutes(mode === 'linux' ? new LinuxPrinter(hostingCfg.dataDir) : new DemoPrinter(hostingCfg.dataDir)),
  ...databaseRoutes(mode === 'linux' ? new Databases(dbDeps) : new DemoDatabases(dbDeps)),
  ...appRoutes(new AppStore(hosting)),
];

/** Alleen-lezen systeemgegevens. */
const readRoutes: Record<string, () => Promise<unknown> | unknown> = {
  '/v1/health': () => ({ ok: true, mode }),
  '/v1/snapshot': () => collector.snapshot(),
  '/v1/system': () => collector.system(),
  '/v1/disks': () => collector.disks(),
  '/v1/processes': () => collector.processes(),
};

const server = createServer(async (req, res) => {
  if (!authorized(req)) return send(res, 401, { error: 'unauthorized' });
  const url = new URL(req.url ?? '/', 'http://agent');
  const method = req.method ?? 'GET';
  try {
    const read = method === 'GET' ? readRoutes[url.pathname] : undefined;
    if (read) {
      const data = await read();
      if (data === null) return send(res, 503, { error: 'not_ready' });
      return send(res, 200, data);
    }
    const found = match(routes, method, url.pathname);
    if (!found) return send(res, 404, { error: 'not_found' });
    const data = await found.route.handler({ method, url, params: found.params, raw: req, json: (limit) => readJson(req, limit) });
    if (data instanceof FileStream) {
      res.writeHead(200, {
        'Content-Type': data.type,
        'Content-Length': data.size,
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(data.name)}`,
        'Cache-Control': 'no-store',
      });
      data.stream.on('error', () => res.destroy());
      return void data.stream.pipe(res);
    }
    send(res, 200, data ?? { ok: true });
  } catch (error) {
    if (error instanceof HostingError) return send(res, error.status, { error: error.code, message: error.message });
    const status = (error as { status?: number }).status;
    if (status) return send(res, status, { error: (error as { code?: string }).code ?? 'error', message: (error as Error).message });
    console.error('[agent]', error);
    send(res, 500, { error: 'agent_failed', message: error instanceof Error ? error.message : String(error) });
  }
});

// Terminal: de app verbindt via een WebSocket op /v1/terminal/<id>/ws.
const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
server.on('upgrade', (req, socket, head) => {
  const m = /^\/v1\/terminal\/([0-9a-f-]{36})\/ws$/.exec(new URL(req.url ?? '/', 'http://agent').pathname);
  if (!authorized(req) || !m) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    return socket.destroy();
  }
  sockets.handleUpgrade(req, socket, head, (ws) => {
    let link: ReturnType<TerminalManager['attach']>;
    try {
      link = terminal.attach(m[1]!, (msg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg)));
    } catch {
      ws.send(JSON.stringify({ type: 'exit', reason: 'Deze terminal bestaat niet meer.' }));
      return ws.close();
    }
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as { type?: string; data?: unknown; cols?: unknown; rows?: unknown };
        if (msg.type === 'input' && typeof msg.data === 'string') link.input(msg.data);
        else if (msg.type === 'resize') link.resize(Number(msg.cols), Number(msg.rows));
      } catch {
        // ongeldig bericht: negeren
      }
    });
    ws.on('close', () => link.detach());
  });
});

await collector.start();
await hosting.init();
await files.init();
if (mode !== 'linux') await seedDemo(hostingCfg);
if (runtime instanceof DockerRuntime) runtime.startStats();
server.listen(port, host, () => console.log(`[agent] luistert op http://${host}:${port} (${mode}), sites in ${hostingCfg.sitesDir}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    collector.stop();
    terminal.closeAll();
    if (runtime instanceof DockerRuntime) runtime.stop();
    server.close(() => process.exit(0));
  });
}
