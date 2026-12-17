import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { notFound, parse } from '../lib/http';
import type { NotificationService } from './service';

const idParams = z.object({ id: z.coerce.number().int().positive() });

/** Iedereen ziet en beheert alleen zijn eigen meldingen. */
export function notificationRoutes(app: FastifyInstance, service: NotificationService) {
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

  app.delete('/api/notifications', async (req) => {
    service.clear(req.auth!.user.id);
    return { ok: true };
  });
}
