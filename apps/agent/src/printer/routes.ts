import { localHostSchema, printerSetupSchema, printOptionsSchema, scanOptionsSchema } from '@rawendos/shared';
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
    // Elke gebruiker heeft eigen bladen; de API geeft door wie het is.
    r('GET', '/v1/scanner', () => p.scans.info()),
    r('GET', '/v1/scans/:p', ({ params: [owner] }) => p.scans.draft(owner!)),
    r('POST', '/v1/scans/:p', async (req) => p.scans.start(req.params[0]!, check(scanOptionsSchema, await req.json()))),
    r('POST', '/v1/scans/:p/stop', ({ params: [owner] }) => {
      p.scans.stop(owner!);
      return { ok: true };
    }),
    r('DELETE', '/v1/scans/:p', async ({ params: [owner] }) => {
      await p.scans.clear(owner!);
      return { ok: true };
    }),
    r('GET', '/v1/scans/:p/pdf', ({ params: [owner] }) => p.scans.pdf(owner!)),
    r('GET', '/v1/scans/:p/pages/:p', ({ params: [owner, id] }) => p.scans.page(owner!, id!)),
    r('DELETE', '/v1/scans/:p/pages/:p', ({ params: [owner, id] }) => p.scans.removePage(owner!, id!)),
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
