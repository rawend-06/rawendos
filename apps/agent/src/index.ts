import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import type { Collector } from './collector';
import { DemoCollector } from './demo/collector';
import { LinuxCollector } from './linux/collector';

/**
 * RawendOS-agent: draait op de server zelf (niet in Docker) en geeft de API
 * alleen-lezen toegang tot systeemgegevens. Luistert standaard alleen lokaal
 * en vraagt een geheime sleutel bij elk verzoek.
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

const routes: Record<string, () => Promise<unknown> | unknown> = {
  '/v1/health': () => ({ ok: true, mode }),
  '/v1/snapshot': () => collector.snapshot(),
  '/v1/system': () => collector.system(),
  '/v1/disks': () => collector.disks(),
  '/v1/processes': () => collector.processes(),
};

const server = createServer(async (req, res) => {
  if (!authorized(req)) return send(res, 401, { error: 'unauthorized' });
  if (req.method !== 'GET') return send(res, 405, { error: 'method_not_allowed' });
  const route = routes[new URL(req.url ?? '/', 'http://agent').pathname];
  if (!route) return send(res, 404, { error: 'not_found' });
  try {
    const data = await route();
    if (data === null) return send(res, 503, { error: 'not_ready' });
    send(res, 200, data);
  } catch (error) {
    console.error('[agent]', error);
    send(res, 500, { error: 'collector_failed', message: error instanceof Error ? error.message : String(error) });
  }
});

await collector.start();
server.listen(port, host, () => console.log(`[agent] luistert op http://${host}:${port} (${mode})`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    collector.stop();
    server.close(() => process.exit(0));
  });
}
