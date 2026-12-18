import { appActions, installAppSchema, type AppAction } from '@rawendos/shared';
import { HostingError } from '../hosting/files';
import type { Route } from '../hosting/routes';
import { check, routeBuilder as r } from '../routing';
import type { AppStore } from './service';

export function appRoutes(apps: AppStore): Route[] {
  return [
    r('GET', '/v1/apps', () => apps.list()),
    r('GET', '/v1/apps/:p/secrets', ({ params: [id] }) => apps.secrets(id!)),
    r('GET', '/v1/apps/:p/values', ({ params: [id] }) => apps.values(id!)),
    r('PUT', '/v1/apps/:p', async (req) => apps.install(req.params[0]!, check(installAppSchema, await req.json()))),
    r('POST', '/v1/apps/:p/:p', ({ params: [id, action] }) => {
      if (!appActions.includes(action as AppAction)) throw new HostingError('Onbekende actie.', 400, 'bad_action');
      return apps.action(id!, action as AppAction);
    }),
    r('DELETE', '/v1/apps/:p', ({ params: [id], url }) => apps.remove(id!, url.searchParams.get('purge') === '1')),
  ];
}
