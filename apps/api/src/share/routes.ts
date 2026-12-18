import type { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { clipTextSchema, shareKeySchema, updateShareSchema, type SharedFile } from '@rawendos/shared';
import { badRequest, HttpError, parse, unauthorized } from '../lib/http';
import type { ClipStore } from '../personal/stores';
import type { ShareStore } from './store';

const idParams = z.object({ id: z.string().uuid() });
const tokenParams = z.object({ token: z.string().regex(/^[\w-]{16,64}$/, 'Deze link klopt niet.') });
const inlineQuery = z.object({ inline: z.enum(['0', '1']).default('0') });
const user = (req: FastifyRequest) => req.auth!.user.id;

/** Wat de browser zelf mag tonen; de rest is altijd een download. */
const INLINE = /^(image\/(png|jpeg|gif|webp|avif)|application\/pdf|video\/(mp4|webm|quicktime)|audio\/|text\/(plain|csv))/;

/** "bytes=0-99": nodig om video's af te spelen op iPhone. Geeft null als er geen (geldige) reeks gevraagd is. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start > end || start >= size ? 'invalid' : { start, end };
}

export function shareRoutes(app: FastifyInstance, deps: { store: ShareStore; clips: ClipStore }) {
  const { store, clips } = deps;

  // ---------------------------------------------------------------- gedeeld klembord

  app.get('/api/clips', (req) => clips.list(user(req)));
  app.post('/api/clips', { bodyLimit: 1024 * 1024 }, (req) => clips.add(user(req), parse(z.object({ text: clipTextSchema }), req.body).text));
  app.delete('/api/clips/:id', (req) => {
    clips.remove(user(req), parse(idParams, req.params).id);
    return { ok: true };
  });
  app.delete('/api/clips', (req) => {
    clips.clear(user(req));
    return { ok: true };
  });

  // ---------------------------------------------------------------- mijn bestanden

  app.get('/api/shares', (req) => store.list(user(req)));

  app.post('/api/shares', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, (req) => {
    const { name } = parse(z.object({ name: z.string().min(1).max(1000) }), req.query);
    if (!req.body || typeof (req.body as Readable).pipe !== 'function') throw badRequest('Stuur het bestand als upload.');
    return store.add(user(req), name, req.body as Readable, Number(req.headers['content-length']) || 0);
  });

  app.patch('/api/shares/:id', (req) => store.update(user(req), parse(idParams, req.params).id, parse(updateShareSchema, req.body)));
  app.post('/api/shares/:id/renew', (req) => store.renew(user(req), parse(idParams, req.params).id));
  app.delete('/api/shares/:id', async (req) => {
    await store.remove(user(req), parse(idParams, req.params).id);
    return { ok: true };
  });

  app.get('/api/shares/:id/file', (req, reply) => sendFile(req, reply, store.get(user(req), parse(idParams, req.params).id)));

  // ---------------------------------------------------------------- deelsleutels voor de iPhone-opdracht

  app.get('/api/share-keys', (req) => store.keys(user(req)));
  app.post('/api/share-keys', (req) => store.createKey(user(req), parse(shareKeySchema, req.body).name));
  app.delete('/api/share-keys/:id', (req) => {
    store.removeKey(user(req), parse(z.object({ id: z.coerce.number().int().positive() }), req.params).id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- openbaar: iedereen met de link

  const open = { public: true, rateLimit: { max: 60, timeWindow: '1 minute' } };
  /** Je eigen bezoek telt niet mee bij "bekeken". */
  const isOwner = (req: FastifyRequest, userId: number) => req.auth?.user.id === userId;

  app.get('/api/public/share/:token', { config: open }, (req) => {
    const { file, info, userId } = store.byToken(parse(tokenParams, req.params).token);
    if (!isOwner(req, userId)) store.count(file.id, 'views');
    return info;
  });

  // Een video wordt in veel kleine stukjes opgehaald, dus deze grens ligt hoger.
  app.get('/api/public/share/:token/file', { config: { public: true, rateLimit: { max: 600, timeWindow: '1 minute' } } }, (req, reply) => {
    const { file, userId } = store.byToken(parse(tokenParams, req.params).token);
    const { inline } = parse(inlineQuery, req.query);
    // Enkel echte downloads tellen, en bij een hervatte download maar één keer.
    if (inline === '0' && !isOwner(req, userId) && !/^bytes=[1-9]/.test(req.headers.range ?? '')) store.count(file.id, 'downloads');
    return sendFile(req, reply, file);
  });

  /**
   * Voor de iPhone-opdracht (Opdrachten-app): een formulier met een of meer bestanden en/of `tekst`.
   * Met een deelsleutel kan je alleen iets toevoegen; niets lezen of wissen.
   */
  app.post('/api/public/drop', { config: { public: true, rateLimit: { max: 40, timeWindow: '1 minute' } } }, async (req, reply) => {
    const key = /^Bearer\s+(rwd_[\w-]{20,80})$/i.exec(req.headers.authorization?.trim() ?? '')?.[1];
    const userId = key ? store.userOfKey(key) : null;
    if (userId === null) throw unauthorized('Deze deelsleutel klopt niet (meer). Maak een nieuwe bij Delen.');
    const files: SharedFile[] = [];
    let texts = 0;
    const addText = (value: unknown) => {
      if (typeof value !== 'string' || !value.trim()) return;
      clips.add(userId, parse(clipTextSchema, value));
      texts++;
    };
    if (req.isMultipart()) {
      for await (const part of req.parts({ limits: { files: 50, fields: 10, fieldSize: 1024 * 1024, fileSize: Infinity } })) {
        if (part.type === 'file') files.push(await store.add(userId, part.filename || 'bestand', part.file));
        else if (part.fieldname === 'tekst') addText(part.value);
      }
    } else addText((req.body as { tekst?: unknown } | undefined)?.tekst);
    if (!files.length && !texts) throw badRequest('Er is niets ontvangen.');
    const urls = files.map((f) => `${req.protocol}://${req.host}/d/${f.token}`);
    reply.status(201);
    return { ok: true, message: files.length ? (files.length === 1 ? `${files[0]!.name} staat in RawendOS.` : `${files.length} bestanden staan in RawendOS.`) : 'Tekst staat op je gedeeld klembord.', url: urls.join('\n') };
  });

  function sendFile(req: FastifyRequest, reply: FastifyReply, file: SharedFile) {
    const { inline } = parse(inlineQuery, req.query);
    const show = inline === '1' && INLINE.test(file.type);
    const pdf = show && file.type === 'application/pdf';
    reply
      .header('Content-Type', show ? file.type : 'application/octet-stream')
      .header('Content-Disposition', `${show ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`)
      .header('X-Content-Type-Options', 'nosniff')
      .header('X-Robots-Tag', 'noindex')
      .header('Cache-Control', 'private, no-store')
      .header('Accept-Ranges', 'bytes')
      // Een bestand van iemand anders mag nooit scripts uitvoeren in RawendOS. (De pdf-lezer van de browser werkt niet in een sandbox.)
      .header('Content-Security-Policy', pdf ? "default-src 'none'; frame-ancestors 'self'" : "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'");
    const range = parseRange(req.headers.range, file.size);
    if (range === 'invalid') {
      reply.header('Content-Range', `bytes */${file.size}`);
      throw new HttpError(416, 'bad_range', 'Dit stuk van het bestand bestaat niet.');
    }
    if (range) reply.status(206).header('Content-Range', `bytes ${range.start}-${range.end}/${file.size}`);
    reply.header('Content-Length', range ? range.end - range.start + 1 : file.size);
    return reply.send(store.stream(file, range ?? undefined));
  }
}
