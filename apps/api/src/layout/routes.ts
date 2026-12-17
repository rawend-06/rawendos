import type Database from 'better-sqlite3';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isAdmin } from '../auth/plugin';
import { z } from 'zod';
import { layoutKeys, widgetLayoutSchema, type WidgetLayout } from '@rawendos/shared';
import { forbidden, parse } from '../lib/http';

const keyParams = z.object({ key: z.enum(layoutKeys) });

/** Indelingen van beheerpagina's zijn alleen voor de beheerder. */
const ADMIN_LAYOUTS = new Set<string>(['server']);

function parseKey(req: FastifyRequest) {
  const { key } = parse(keyParams, req.params);
  if (ADMIN_LAYOUTS.has(key) && !isAdmin(req)) throw forbidden('Alleen de beheerder kan dit zien of doen.');
  return key;
}

/** Indeling van widgets per gebruiker, zodat ze op gsm en laptop gelijk is. */
export function layoutRoutes(app: FastifyInstance, sqlite: Database.Database) {
  app.get('/api/layout/:key', async (req) => {
    const key = parseKey(req);
    const row = sqlite.prepare('SELECT value FROM user_layouts WHERE user_id = ? AND key = ?').get(req.auth!.user.id, key) as { value: string } | undefined;
    if (!row) return { layout: null };
    const parsed = widgetLayoutSchema.safeParse(JSON.parse(row.value));
    return { layout: parsed.success ? parsed.data : null };
  });

  app.put('/api/layout/:key', async (req) => {
    const key = parseKey(req);
    const layout: WidgetLayout = parse(widgetLayoutSchema, req.body);
    sqlite
      .prepare('INSERT INTO user_layouts (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value')
      .run(req.auth!.user.id, key, JSON.stringify(layout));
    return { layout };
  });

  app.delete('/api/layout/:key', async (req) => {
    const key = parseKey(req);
    sqlite.prepare('DELETE FROM user_layouts WHERE user_id = ? AND key = ?').run(req.auth!.user.id, key);
    return { layout: null };
  });
}
