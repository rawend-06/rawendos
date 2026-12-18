import { dbNameSchema, dbServerIdSchema, newDbSchema, querySchema } from '@rawendos/shared';
import type { Route } from '../hosting/routes';
import { check, routeBuilder as r } from '../routing';
import type { Databases } from './service';

export function databaseRoutes(db: Databases): Route[] {
  return [
    r('GET', '/v1/databases', () => db.list()),
    r('POST', '/v1/databases', async (req) => db.create(check(newDbSchema, await req.json()))),
    r('GET', '/v1/databases/tables', ({ url }) => db.tables(check(dbServerIdSchema, url.searchParams.get('server')), check(dbNameSchema, url.searchParams.get('database')))),
    r('POST', '/v1/databases/query', async (req) => db.query(check(querySchema, await req.json()))),
    r('GET', '/v1/databases/backups', () => db.backups()),
    r('POST', '/v1/databases/backups', async (req) => {
      const b = await req.json<{ server?: unknown; database?: unknown }>();
      return db.backup(check(dbServerIdSchema, b.server), check(dbNameSchema, b.database));
    }),
    r('GET', '/v1/databases/backups/:p', ({ params: [id] }) => db.download(id!)),
    r('DELETE', '/v1/databases/backups/:p', async ({ params: [id] }) => {
      await db.removeBackup(id!);
      return { ok: true };
    }),
  ];
}
