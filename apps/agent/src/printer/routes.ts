import { localHostSchema, printerSetupSchema, printOptionsSchema } from '@rawendos/shared';
import { HostingError } from '../hosting/files';
import type { Route } from '../hosting/routes';
import { check, routeBuilder } from '../routing';
import type { PrinterProvider } from './provider';

export function printerRoutes(p: PrinterProvider): Route[] {
  const r = routeBuilder;
  return [
    r('GET', '/v1/printer', () => p.status()),
    r('GET', '/v1/printer/known', () => p.known()),
    r('PUT', '/v1/printer', async (req) => p.setup(check(printerSetupSchema, await req.json()))),
    r('POST', '/v1/printer/test', async (req) => p.test(check(localHostSchema, (await req.json<{ host?: unknown }>()).host))),
    r('POST', '/v1/printer/restart', async () => {
      await p.restart();
      return { ok: true };
    }),
    r('POST', '/v1/printer/testpage', () => p.printTestPage()),

    r('POST', '/v1/printer/files', ({ url, raw }) => {
      const name = url.searchParams.get('name');
      if (!name) throw new HostingError('Naam ontbreekt.', 400, 'bad_request');
      return p.files.add(name, raw);
    }),
    r('GET', '/v1/printer/files/:p', ({ params: [id] }) => p.files.stream(id!)),
    r('DELETE', '/v1/printer/files/:p', async ({ params: [id] }) => {
      await p.files.remove(id!);
      return { ok: true };
    }),
    r('POST', '/v1/printer/files/:p/print', async (req) => {
      const body = await req.json<{ title?: unknown; options?: unknown }>();
      return p.print(req.params[0]!, typeof body.title === 'string' ? body.title : 'RawendOS', check(printOptionsSchema, body.options));
    }),
    r('POST', '/v1/printer/jobs', async (req) => {
      const { ids } = await req.json<{ ids?: unknown }>();
      return p.jobs(Array.isArray(ids) ? ids.filter((i): i is string => typeof i === 'string').slice(0, 200) : []);
    }),
    r('DELETE', '/v1/printer/jobs/:p', async ({ params: [id] }) => {
      await p.cancel(id!);
      return { ok: true };
    }),
  ];
}
