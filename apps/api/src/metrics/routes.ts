import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { historyRanges, type AgentStatus, type AppNotification } from '@rawendos/shared';
import { isAdmin } from '../auth/plugin';
import { HttpError, parse } from '../lib/http';
import type { NotificationService } from '../notifications/service';
import type { AgentClient } from './agent-client';
import type { HubEvent, MetricsHub } from './hub';

const noAgent = () => new HttpError(503, 'agent_missing', 'Er is geen agent ingesteld voor deze server.');

export function metricsRoutes(app: FastifyInstance, deps: { hub: MetricsHub | null; agent: AgentClient | null; notifications: NotificationService }) {
  const { hub, agent, notifications } = deps;

  app.get('/api/metrics/current', async () => hub?.current() ?? { status: { online: false, source: null, error: 'Geen agent ingesteld.' } satisfies AgentStatus, snapshot: null });

  app.get('/api/metrics/history', async (req) => {
    const { range } = parse(z.object({ range: z.enum(historyRanges).default('1h') }), req.query);
    return { range, points: hub?.history(range) ?? [] };
  });

  /** Live-stroom (Server-Sent Events): metingen, status van de agent en nieuwe meldingen. */
  app.get('/api/stream', (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // Zet buffering uit bij proxy's zoals nginx; Caddy stuurt SSE meteen door.
      'X-Accel-Buffering': 'no',
    });

    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    res.write('retry: 3000\n\n');

    const userId = req.auth!.user.id;
    // Servergegevens alleen voor de beheerder; gebruikers krijgen enkel hun eigen meldingen.
    let offHub: (() => boolean) | undefined;
    if (isAdmin(req)) {
      const current = hub?.current();
      send('status', current?.status ?? { online: false, source: null, error: 'Geen agent ingesteld.' });
      if (current?.snapshot) send('snapshot', current.snapshot);
      offHub = hub?.subscribe((e: HubEvent) => send(e.type, e.data));
    }
    const offNotes = notifications.subscribe((to: number, n: AppNotification) => {
      if (to === userId) send('notification', n);
    });
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 15_000);

    const close = () => {
      clearInterval(heartbeat);
      offHub?.();
      offNotes();
    };
    req.raw.on('close', close);
    res.on('error', close);
  });

  app.get('/api/system', async () => {
    if (!agent) throw noAgent();
    return agent.system();
  });

  app.get('/api/system/disks', async () => {
    if (!agent) throw noAgent();
    return agent.disks();
  });

  app.get('/api/system/processes', async () => {
    if (!agent) throw noAgent();
    return agent.processes();
  });
}
