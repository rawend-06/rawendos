import { Readable } from 'node:stream';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import WebSocket from 'ws';
import { z } from 'zod';
import {
  absolutePathSchema,
  chmodSchema,
  createFileSchema,
  fileNameSchema,
  maintenanceTasks,
  moveFileSchema,
  pathOnlySchema,
  prefKeys,
  prefSchemas,
  terminalTargetSchema,
  writeFileSchema,
  type PrefKey,
} from '@rawendos/shared';
import type { ConfirmStore } from '../auth/confirm';
import { forbidden, HttpError, parse } from '../lib/http';
import type { AgentClient } from '../metrics/agent-client';

/** Deze bestanden mogen in de browser zelf getoond worden; de rest altijd als download. */
const INLINE = /^(image\/(png|jpeg|gif|webp|avif|x-icon)|application\/pdf|video\/(mp4|webm)|audio\/mpeg|text\/plain)/;

const noAgent = () => new HttpError(503, 'agent_missing', 'Er is geen agent ingesteld voor deze server.');

/**
 * Bestanden, prullenbak, terminal, onderhoud en voorkeuren.
 * Alles hier is alleen voor de beheerder (zie ADMIN_PREFIXES); gevoelige stappen vragen
 * daarbovenop een recente bevestiging van je wachtwoord.
 */
export function adminRoutes(app: FastifyInstance, deps: { agent: AgentClient | null; confirm: ConfirmStore; sqlite: Database.Database }) {
  const { confirm, sqlite } = deps;
  const agent = () => deps.agent ?? (() => { throw noAgent(); })();

  // ---------------------------------------------------------------- bestanden

  app.get('/api/files/roots', () => agent().fileRoots());

  app.get('/api/files/list', async (req) => agent().listDir(parse(pathOnlySchema, req.query).path));

  app.get('/api/files/read', async (req) => agent().readFile(parse(pathOnlySchema, req.query).path));

  app.get('/api/files/search', async (req) => {
    const { path, q } = parse(z.object({ path: absolutePathSchema, q: z.string().trim().min(1, 'Typ iets om te zoeken').max(100) }), req.query);
    return agent().searchFiles(path, q);
  });

  app.get('/api/files/download', async (req, reply) => {
    const { path, inline } = parse(pathOnlySchema.extend({ inline: z.enum(['0', '1']).default('0') }), req.query);
    const res = await agent().download(path);
    const type = res.headers.get('content-type') ?? 'application/octet-stream';
    const show = inline === '1' && INLINE.test(type);
    reply
      .header('Content-Type', type)
      .header('Content-Disposition', (res.headers.get('content-disposition') ?? 'attachment').replace(/^attachment/, show ? 'inline' : 'attachment'))
      .header('Cache-Control', 'no-store');
    // Een bestand van de server mag nooit scripts uitvoeren in RawendOS. (De pdf-lezer van de browser werkt niet in een sandbox.)
    // Een pdf mag wel in RawendOS zelf getoond worden (frame op dezelfde site).
    reply.header(
      'Content-Security-Policy',
      show && type === 'application/pdf' ? "default-src 'none'; frame-ancestors 'self'" : "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
    );
    const length = res.headers.get('content-length');
    if (length) reply.header('Content-Length', length);
    return reply.send(Readable.fromWeb(res.body as never));
  });

  app.put('/api/files/write', { bodyLimit: 6 * 1024 * 1024 }, async (req) => agent().writeFile(parse(writeFileSchema, req.body)));

  app.post('/api/files/create', async (req) => agent().createFile(parse(createFileSchema, req.body)));

  app.post('/api/files/move', async (req) => agent().moveFile(parse(moveFileSchema, req.body)));

  app.post('/api/files/chmod', async (req) => agent().chmodFile(parse(chmodSchema, req.body)));

  app.post('/api/files/trash', async (req) => agent().trashFile(parse(pathOnlySchema, req.body).path));

  app.post('/api/files/upload', async (req) => {
    const { dir, name } = parse(z.object({ dir: absolutePathSchema, name: z.string().min(1).max(1024) }), req.query);
    // Bij een map uploaden mag de naam submappen bevatten; elk stukje moet een geldige naam zijn.
    for (const part of name.split('/')) parse(fileNameSchema, part);
    if (!req.body || typeof (req.body as Readable).pipe !== 'function') throw new HttpError(400, 'bad_request', 'Stuur het bestand als upload.');
    return agent().uploadFile(dir, name, req.body as Readable);
  });

  // ---------------------------------------------------------------- prullenbak

  const trashId = z.object({ id: z.string().uuid() });
  app.get('/api/trash', () => agent().trash());
  app.post('/api/trash/:id/restore', async (req) => agent().restoreTrash(parse(trashId, req.params).id));
  app.delete('/api/trash/:id', async (req) => {
    confirm.require(req);
    return agent().purgeTrash(parse(trashId, req.params).id);
  });
  app.delete('/api/trash', async (req) => {
    confirm.require(req);
    return agent().emptyTrash();
  });

  // ---------------------------------------------------------------- terminal

  const sessionId = z.object({ id: z.string().uuid() });
  app.get('/api/terminal/sessions', () => agent().terminals());

  app.post('/api/terminal/sessions', async (req) => {
    confirm.require(req);
    const body = parse(z.object({ target: terminalTargetSchema, cols: z.number().int().min(20).max(400).default(100), rows: z.number().int().min(5).max(200).default(30) }), req.body);
    return agent().openTerminal(body.target, body.cols, body.rows);
  });

  app.delete('/api/terminal/sessions/:id', async (req) => agent().closeTerminal(parse(sessionId, req.params).id));

  /** Live verbinding: de API zit ertussen, zodat de agent nooit van buitenaf bereikbaar is. */
  app.get('/api/terminal/sessions/:id/ws', { websocket: true }, (socket, req) => {
    const close = (reason: string) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ type: 'exit', reason }));
      socket.close();
    };
    // Alleen vanaf RawendOS zelf (geen andere website die je sessie misbruikt).
    const origin = req.headers.origin;
    let sameSite = false;
    try {
      sameSite = !!origin && new URL(origin).host === req.headers.host;
    } catch {
      sameSite = false;
    }
    if (!sameSite) return close('Verbinding geweigerd.');
    if (!req.auth || !confirm.confirmedUntil(req.auth.sessionId)) return close('confirm_required');
    if (!deps.agent) return close('Er is geen agent ingesteld voor deze server.');
    const parsed = sessionId.safeParse(req.params);
    if (!parsed.success) return close('Onbekende terminal.');

    const { url, headers } = deps.agent.terminalSocket(parsed.data.id);
    const upstream = new WebSocket(url, { headers });
    const pending: string[] = [];
    const sid = req.auth.sessionId;

    upstream.on('open', () => {
      for (const m of pending.splice(0)) upstream.send(m);
    });
    upstream.on('message', (data) => socket.readyState === socket.OPEN && socket.send(String(data)));
    upstream.on('close', () => socket.close());
    upstream.on('error', () => close('De agent antwoordt niet.'));

    socket.on('message', (data) => {
      const text = String(data);
      // Typen in de terminal verlengt je bevestiging; is die verlopen, dan stopt de verbinding.
      if (!confirm.confirmedUntil(sid)) return close('confirm_required');
      if (text.includes('"input"')) confirm.touch(sid);
      if (upstream.readyState === WebSocket.OPEN) upstream.send(text);
      else if (upstream.readyState === WebSocket.CONNECTING && pending.length < 100) pending.push(text);
    });
    socket.on('close', () => upstream.close());
  });

  // ---------------------------------------------------------------- onderhoud (onder /api/system, dus alleen beheerder)

  app.get('/api/system/maintenance/health', () => agent().health());
  app.get('/api/system/maintenance/updates', () => agent().updates());
  app.get('/api/system/maintenance/logs', async (req) => {
    const q = parse(z.object({ errors: z.enum(['0', '1']).default('0'), since: z.coerce.number().int().positive().optional(), tail: z.coerce.number().int().min(10).max(2000).default(300) }), req.query);
    return agent().systemLogs(q.errors === '1', q.since, q.tail);
  });
  app.post('/api/system/maintenance/:task', async (req) => {
    const { task } = parse(z.object({ task: z.enum(maintenanceTasks) }), req.params);
    if (task === 'reboot') confirm.require(req);
    return agent().maintenance(task);
  });

  app.get('/api/system/panel', () => agent().panel());
  app.post('/api/system/panel/update', async (req) => {
    confirm.require(req);
    return agent().updatePanel();
  });

  // ---------------------------------------------------------------- voorkeuren

  /** Alle huidige voorkeuren horen bij beheeronderdelen. */
  const ADMIN_PREFS = new Set<PrefKey>(['files.favorites', 'terminal.commands', 'terminal.fontSize']);
  const prefKey = (raw: unknown) => {
    const { key } = parse(z.object({ key: z.enum(prefKeys as [PrefKey, ...PrefKey[]]) }), raw);
    return key;
  };

  app.get('/api/prefs/:key', async (req) => {
    const key = prefKey(req.params);
    if (ADMIN_PREFS.has(key) && req.auth!.user.role !== 'admin') throw forbidden('Alleen de beheerder kan dit zien of doen.');
    const row = sqlite.prepare('SELECT value FROM user_prefs WHERE user_id = ? AND key = ?').get(req.auth!.user.id, key) as { value: string } | undefined;
    if (!row) return { value: null };
    const parsed = prefSchemas[key].safeParse(JSON.parse(row.value));
    return { value: parsed.success ? parsed.data : null };
  });

  app.put('/api/prefs/:key', async (req) => {
    const key = prefKey(req.params);
    if (ADMIN_PREFS.has(key) && req.auth!.user.role !== 'admin') throw forbidden('Alleen de beheerder kan dit zien of doen.');
    const value = parse(z.object({ value: prefSchemas[key] }), req.body).value;
    sqlite
      .prepare('INSERT INTO user_prefs (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value')
      .run(req.auth!.user.id, key, JSON.stringify(value));
    return { value };
  });
}
