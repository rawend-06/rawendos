import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pushSubscriptionSchema, type PushInfo } from '@rawendos/shared';
import { deviceLabel } from '../auth/device-label';
import { notFound, parse } from '../lib/http';
import type { PushService } from './push';
import type { NotificationService } from './service';

const idParams = z.object({ id: z.coerce.number().int().positive() });

/** Iedereen ziet en beheert alleen zijn eigen meldingen. */
export function notificationRoutes(app: FastifyInstance, service: NotificationService, push: PushService) {
  app.get('/api/notifications', async (req) => service.list(req.auth!.user.id));

  app.post('/api/notifications/:id/read', async (req) => {
    const { id } = parse(idParams, req.params);
    service.markRead(req.auth!.user.id, id);
    return { ok: true };
  });

  app.post('/api/notifications/read-all', async (req) => {
    service.markAllRead(req.auth!.user.id);
    return { ok: true };
  });

  app.delete('/api/notifications/:id', async (req) => {
    const { id } = parse(idParams, req.params);
    if (!service.remove(req.auth!.user.id, id)) throw notFound('Melding niet gevonden.');
    return { ok: true };
  });

  /** Testmelding: komt in de lijst en op elk toestel waar pushmeldingen aanstaan. */
  app.post('/api/notifications/test', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
    const devices = push.devices(req.auth!.user.id).length;
    service.create(req.auth!.user.id, { kind: 'test', level: 'success', title: 'Testmelding', body: 'Je meldingen werken.' });
    return { devices };
  });

  // ---------------------------------------------------------------- pushmeldingen

  app.get('/api/push', async (req): Promise<PushInfo> => ({ publicKey: push.publicKey, devices: push.devices(req.auth!.user.id) }));

  app.post('/api/push', async (req) => {
    push.subscribe(req.auth!.user.id, req.auth!.sessionId, deviceLabel(req.headers['user-agent'] ?? ''), parse(pushSubscriptionSchema, req.body));
    return { ok: true };
  });

  app.delete('/api/push/:id', async (req) => {
    if (!push.remove(req.auth!.user.id, parse(idParams, req.params).id)) throw notFound('Dit toestel krijgt al geen meldingen meer.');
    return { ok: true };
  });

  app.delete('/api/notifications', async (req) => {
    service.clear(req.auth!.user.id);
    return { ok: true };
  });
}
