import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { localHostSchema, printerSetupSchema, printOptionsSchema } from '@rawendos/shared';
import { isAdmin } from '../auth/plugin';
import type { ConfirmStore } from '../auth/confirm';
import { badRequest, parse } from '../lib/http';
import type { ShareStore } from '../share/store';
import type { PrinterService } from './service';

const idParams = z.object({ id: z.string().uuid() });

/** Afdrukken mag iedereen; de printer instellen en herstarten alleen de beheerder. */
export function printerRoutes(app: FastifyInstance, deps: { printer: PrinterService; shares: ShareStore; confirm: ConfirmStore }) {
  const { printer, shares, confirm } = deps;
  const viewer = (req: FastifyRequest) => ({ id: req.auth!.user.id, admin: isAdmin(req) });
  const admin = { config: { admin: true } };
  const uploadLimit = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };

  app.get('/api/printer', () => printer.agent.printer());

  app.get('/api/printer/known', admin, () => printer.agent.knownPrinters());
  app.put('/api/printer', admin, (req) => printer.agent.setupPrinter(parse(printerSetupSchema, req.body)));
  app.post('/api/printer/test', admin, (req) => printer.agent.testPrinter(parse(z.object({ host: localHostSchema }), req.body).host));
  app.post('/api/printer/restart', admin, (req) => {
    confirm.require(req);
    return printer.agent.restartPrinter();
  });

  // ---------------------------------------------------------------- bestanden

  app.post('/api/printer/files', uploadLimit, (req) => {
    const { name } = parse(z.object({ name: z.string().min(1).max(1000) }), req.query);
    if (!req.body || typeof (req.body as Readable).pipe !== 'function') throw badRequest('Stuur het bestand als upload.');
    return printer.addFile(viewer(req).id, name, req.body as Readable);
  });

  /** Iets afdrukken dat al bij Delen staat. */
  app.post('/api/printer/files/from-share/:id', uploadLimit, (req) => {
    const file = shares.get(viewer(req).id, parse(idParams, req.params).id);
    return printer.addFile(viewer(req).id, file.name, shares.stream(file));
  });

  app.get('/api/printer/files/:id', (req) => printer.file(viewer(req).id, parse(idParams, req.params).id));

  /** Afdrukvoorbeeld: een pdf of een foto. */
  app.get('/api/printer/files/:id/preview', async (req, reply) => {
    const file = printer.file(viewer(req).id, parse(idParams, req.params).id);
    const res = await printer.agent.printPreview(file.id);
    const type = res.headers.get('content-type') ?? 'application/octet-stream';
    const pdf = type === 'application/pdf';
    const length = res.headers.get('content-length');
    if (length) reply.header('Content-Length', length);
    return reply
      .header('Content-Type', pdf || /^image\/(png|jpeg|gif)$/.test(type) ? type : 'application/octet-stream')
      .header('Content-Disposition', 'inline')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'private, no-store')
      .header('Content-Security-Policy', pdf ? "default-src 'none'; frame-ancestors 'self'" : "sandbox; default-src 'none'")
      .send(Readable.fromWeb(res.body as never));
  });

  app.delete('/api/printer/files/:id', async (req) => {
    await printer.discard(viewer(req).id, parse(idParams, req.params).id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- opdrachten

  const printLimit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

  app.get('/api/printer/jobs', (req) => printer.jobs(viewer(req)));
  app.post('/api/printer/jobs', printLimit, (req) => {
    const { fileId, options } = parse(z.object({ fileId: z.string().uuid(), options: printOptionsSchema }), req.body);
    return printer.print(viewer(req), fileId, options);
  });
  app.post('/api/printer/testpage', printLimit, (req) => printer.testPage(viewer(req)));
  app.post('/api/printer/jobs/:id/reprint', printLimit, (req) => printer.reprint(viewer(req), parse(idParams, req.params).id));
  app.delete('/api/printer/jobs/:id', (req) => printer.cancel(viewer(req), parse(idParams, req.params).id));
  app.delete('/api/printer/jobs', (req) => {
    printer.clearHistory(viewer(req));
    return { ok: true };
  });
}
