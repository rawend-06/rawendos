import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type Database from 'better-sqlite3';
import { cleanFileName, extensionOf, isShareLive, shareExpiry, type CreatedShareKey, type PublicShare, type SharedFile, type ShareKey, type ShareList, type UpdateShareInput } from '@rawendos/shared';
import { randomToken, sha256 } from '../auth/crypto';
import { HttpError, notFound } from '../lib/http';

interface Row {
  id: string;
  user_id: number;
  name: string;
  type: string;
  size: number;
  token: string;
  expires_at: number | null;
  stopped: number;
  views: number;
  downloads: number;
  last_viewed_at: number | null;
  created_at: number;
}

const toFile = (r: Row): SharedFile => ({
  id: r.id,
  name: r.name,
  type: r.type,
  size: r.size,
  token: r.token,
  expiresAt: r.expires_at,
  stopped: !!r.stopped,
  views: r.views,
  downloads: r.downloads,
  lastViewedAt: r.last_viewed_at,
  createdAt: r.created_at,
});

const types: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', heic: 'image/heic',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg',
  txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', log: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8', zip: 'application/zip',
};
/** Het type volgt uit de extensie, nooit uit wat de uploader zegt. */
export const typeOfName = (name: string) => types[extensionOf(name)] ?? 'application/octet-stream';

export interface ShareLimits {
  maxFile: number;
  quota: number;
}
const KEEP_FREE = 1024 ** 3;
const GB = (n: number) => (n >= 1024 ** 3 ? `${+(n / 1024 ** 3).toFixed(1)} GB` : `${Math.round(n / 1024 ** 2)} MB`).replace('.', ',');

/** Gedeelde bestanden: de inhoud staat in <dataDir>/shares/<id>, de rest in de database. */
export class ShareStore {
  constructor(
    private readonly sqlite: Database.Database,
    private readonly dir: string,
    private readonly limits: ShareLimits,
  ) {}

  private used(userId: number) {
    return (this.sqlite.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM shares WHERE user_id = ?').get(userId) as { n: number }).n;
  }

  list(userId: number): ShareList {
    const rows = this.sqlite.prepare('SELECT * FROM shares WHERE user_id = ? ORDER BY created_at DESC').all(userId) as Row[];
    return { files: rows.map(toFile), used: this.used(userId), quota: this.limits.quota, maxFile: this.limits.maxFile };
  }

  private row(userId: number, id: string) {
    const row = this.sqlite.prepare('SELECT * FROM shares WHERE id = ? AND user_id = ?').get(id, userId) as Row | undefined;
    if (!row) throw notFound('Dit bestand bestaat niet meer.');
    return row;
  }
  get = (userId: number, id: string) => toFile(this.row(userId, id));

  async add(userId: number, rawName: string, body: Readable, declared = 0): Promise<SharedFile> {
    const name = cleanFileName(rawName);
    await mkdir(this.dir, { recursive: true });
    const disk = await statfs(this.dir);
    const free = disk.bavail * disk.bsize - KEEP_FREE;
    const room = this.limits.quota - this.used(userId);
    const max = Math.min(this.limits.maxFile, room, free);
    const reason =
      max === free ? 'De schijf van de server is bijna vol.' : max === room ? `Je ruimte voor delen is op (${GB(this.limits.quota)}). Wis eerst wat bestanden.` : `Dit bestand is te groot (hooguit ${GB(this.limits.maxFile)}).`;

    if (declared > max) {
      body.resume();
      throw new HttpError(413, 'too_large', reason);
    }
    const id = randomUUID();
    const temp = join(this.dir, `${id}.bezig`);
    let size = 0;
    const guard = new Transform({
      transform(chunk: Buffer, _enc, done) {
        size += chunk.length;
        // Te groot: de rest wel ontvangen maar niet bewaren. Afbreken zou de verbinding verbreken, zonder uitleg voor de gebruiker.
        if (size > max) done();
        else done(null, chunk);
      },
    });
    try {
      await pipeline(body, guard, createWriteStream(temp));
      if (size > max) throw new HttpError(413, 'too_large', reason);
      if (!size) throw new HttpError(400, 'empty', 'Dit bestand is leeg.');
      // Twee uploads tegelijk kunnen samen over de grens gaan.
      if (this.used(userId) + size > this.limits.quota) throw new HttpError(413, 'too_large', `Je ruimte voor delen is op (${GB(this.limits.quota)}). Wis eerst wat bestanden.`);
      await rename(temp, join(this.dir, id));
    } catch (e) {
      await rm(temp, { force: true });
      throw e;
    }
    this.sqlite
      .prepare('INSERT INTO shares (id, user_id, name, type, size, token, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, userId, name, typeOfName(name), size, randomToken(16), shareExpiry('7d'), Date.now());
    return this.get(userId, id);
  }

  update(userId: number, id: string, input: UpdateShareInput): SharedFile {
    const row = this.row(userId, id);
    // Zonder extensie hernoemd? Dan de oude houden, zodat het bestand nog opent.
    const ext = extensionOf(row.name);
    const name = input.name === undefined ? row.name : extensionOf(input.name) || !ext ? input.name : cleanFileName(`${input.name}.${ext}`);
    const expires = input.expires ? shareExpiry(input.expires) : row.expires_at;
    const stopped = input.stopped ?? (input.expires ? false : !!row.stopped);
    this.sqlite.prepare('UPDATE shares SET name = ?, type = ?, expires_at = ?, stopped = ? WHERE id = ?').run(name, typeOfName(name), expires, stopped ? 1 : 0, id);
    return this.get(userId, id);
  }

  /** Nieuwe link: de oude werkt meteen niet meer en de tellers beginnen opnieuw. */
  renew(userId: number, id: string): SharedFile {
    const row = this.row(userId, id);
    const expires = row.expires_at !== null && row.expires_at < Date.now() ? shareExpiry('7d') : row.expires_at;
    this.sqlite.prepare('UPDATE shares SET token = ?, expires_at = ?, stopped = 0, views = 0, downloads = 0, last_viewed_at = NULL WHERE id = ?').run(randomToken(16), expires, id);
    return this.get(userId, id);
  }

  async remove(userId: number, id: string) {
    this.row(userId, id);
    this.sqlite.prepare('DELETE FROM shares WHERE id = ?').run(id);
    await rm(join(this.dir, id), { force: true });
  }

  stream(file: Pick<SharedFile, 'id'>, range?: { start: number; end: number }) {
    return createReadStream(join(this.dir, file.id), range);
  }

  // ---------------------------------------------------------------- via de link

  byToken(token: string): { file: SharedFile; info: PublicShare; userId: number } {
    const row = this.sqlite.prepare('SELECT s.*, u.display_name FROM shares s JOIN users u ON u.id = s.user_id WHERE s.token = ?').get(token) as (Row & { display_name: string }) | undefined;
    if (!row || !isShareLive(toFile(row))) throw notFound('Deze link werkt niet (meer). Vraag een nieuwe aan wie hem stuurde.');
    return { file: toFile(row), userId: row.user_id, info: { name: row.name, type: row.type, size: row.size, expiresAt: row.expires_at, sharedBy: row.display_name } };
  }

  count(id: string, what: 'views' | 'downloads') {
    this.sqlite.prepare(`UPDATE shares SET ${what} = ${what} + 1, last_viewed_at = ? WHERE id = ?`).run(Date.now(), id);
  }

  search(userId: number, q: string) {
    return (this.sqlite.prepare("SELECT * FROM shares WHERE user_id = ? AND name LIKE ? ESCAPE '\\' ORDER BY created_at DESC LIMIT 5").all(userId, `%${q.replace(/[\\%_]/g, '\\$&')}%`) as Row[]).map(toFile);
  }

  /** Ruimt inhoud op waar geen regel meer bij hoort (bv. van een verwijderde gebruiker of een afgebroken upload). */
  async sweep() {
    const known = new Set((this.sqlite.prepare('SELECT id FROM shares').all() as { id: string }[]).map((r) => r.id));
    for (const name of await readdir(this.dir).catch(() => [] as string[])) {
      if (known.has(name) || !/^[0-9a-f-]{36}(\.bezig)?$/.test(name)) continue;
      const path = join(this.dir, name);
      // Pas na een uur zonder wijziging: een upload die nog loopt blijft zo met rust.
      if (Date.now() - ((await stat(path).catch(() => null))?.mtimeMs ?? Date.now()) > 3600_000) await rm(path, { force: true });
    }
  }

  // ---------------------------------------------------------------- deelsleutels (iPhone)

  keys(userId: number): ShareKey[] {
    return this.sqlite.prepare('SELECT id, name, created_at AS createdAt, last_used_at AS lastUsedAt FROM share_keys WHERE user_id = ? ORDER BY id').all(userId) as ShareKey[];
  }

  createKey(userId: number, name: string): CreatedShareKey {
    if (this.keys(userId).length >= 10) throw new HttpError(409, 'conflict', 'Je hebt al 10 deelsleutels. Wis er eerst een.');
    const key = `rwd_${randomToken(24)}`;
    const { lastInsertRowid } = this.sqlite.prepare('INSERT INTO share_keys (user_id, name, hash, created_at) VALUES (?, ?, ?, ?)').run(userId, name, sha256(key), Date.now());
    return { ...this.keys(userId).find((k) => k.id === Number(lastInsertRowid))!, key };
  }

  removeKey(userId: number, id: number) {
    if (!this.sqlite.prepare('DELETE FROM share_keys WHERE id = ? AND user_id = ?').run(id, userId).changes) throw notFound('Deze sleutel bestaat niet meer.');
  }

  /** Gebruiker bij een deelsleutel, of null. */
  userOfKey(key: string): number | null {
    const row = this.sqlite.prepare('SELECT id, user_id FROM share_keys WHERE hash = ?').get(sha256(key)) as { id: number; user_id: number } | undefined;
    if (!row) return null;
    this.sqlite.prepare('UPDATE share_keys SET last_used_at = ? WHERE id = ?').run(Date.now(), row.id);
    return row.user_id;
  }
}
