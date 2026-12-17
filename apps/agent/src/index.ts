import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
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

/**
 * RawendOS-agent: draait op de server zelf (niet in Docker). Geeft de API systeemgegevens
 * en voert een vaste lijst hosting-opdrachten uit (Docker, Caddy, sites in de sitesmap).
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
const hostRoutes = hostingRoutes(hosting);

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
    const found = match(hostRoutes, method, url.pathname);
    if (!found) return send(res, 404, { error: 'not_found' });
    const data = await found.route.handler({ method, url, params: found.params, raw: req, json: () => readJson(req) });
    send(res, 200, data ?? { ok: true });
  } catch (error) {
    if (error instanceof HostingError) return send(res, error.status, { error: error.code, message: error.message });
    const status = (error as { status?: number }).status;
    if (status) return send(res, status, { error: (error as { code?: string }).code ?? 'error', message: (error as Error).message });
    console.error('[agent]', error);
    send(res, 500, { error: 'agent_failed', message: error instanceof Error ? error.message : String(error) });
  }
});

await collector.start();
await hosting.init();
if (mode !== 'linux') await seedDemo(hostingCfg);
if (runtime instanceof DockerRuntime) runtime.startStats();
server.listen(port, host, () => console.log(`[agent] luistert op http://${host}:${port} (${mode}), sites in ${hostingCfg.sitesDir}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    collector.stop();
    if (runtime instanceof DockerRuntime) runtime.stop();
    server.close(() => process.exit(0));
  });
}
