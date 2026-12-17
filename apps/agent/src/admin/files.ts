import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, cp, lstat, mkdir, readdir, readFile, readlink, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import type { DirListing, FileContent, FileEntry, FileRoot, FileSearchResult, FileType, TrashItem } from '@rawendos/shared';
import { dirSize, exists, HostingError } from '../hosting/files';

const MAX_READ = 2 * 1024 * 1024;
const SKIP_SEARCH = new Set(['node_modules', '.git', '.cache', 'proc', 'sys']);

/** Een antwoord dat geen JSON is maar een bestand (downloaden). */
export class FileStream {
  constructor(
    readonly stream: Readable,
    readonly size: number,
    readonly name: string,
    readonly type: string,
  ) {}
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json',
};
export const mimeOf = (name: string) => MIME[extname(name).toLowerCase()] ?? 'application/octet-stream';

const typeOf = (s: { isDirectory(): boolean; isFile(): boolean; isSymbolicLink(): boolean }): FileType =>
  s.isSymbolicLink() ? 'link' : s.isDirectory() ? 'dir' : s.isFile() ? 'file' : 'other';

/**
 * Bestandsbeheer binnen vaste hoofdmappen (standaard de thuismap).
 * Elk pad wordt eerst volledig opgelost (ook symlinks) en moet binnen een hoofdmap liggen.
 * Verwijderen gaat naar een eigen prullenbak, nooit meteen weg.
 */
export class FileManager {
  private realRoots: string[] = [];

  constructor(
    private readonly rootPaths: string[],
    private readonly trashDir: string,
    readonly source: 'linux' | 'demo',
  ) {}

  async init() {
    await mkdir(this.trashDir, { recursive: true });
    this.realRoots = [];
    for (const root of this.rootPaths) {
      await mkdir(root, { recursive: true }).catch(() => {});
      this.realRoots.push(await realpath(root).catch(() => resolve(root)));
    }
  }

  roots(): FileRoot[] {
    return this.realRoots.map((path) => ({ path, label: path === '/' ? 'Hele server' : basename(path) || path }));
  }

  private rootOf(real: string) {
    return this.realRoots.find((root) => {
      const rel = relative(root, real);
      return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && !/^[a-zA-Z]:/.test(rel));
    });
  }

  /** Bestaand pad: volledig opgelost en binnen een hoofdmap. */
  private async existing(path: string) {
    const real = await realpath(resolve(path)).catch(() => null);
    if (!real) throw new HostingError('Dit bestand of deze map bestaat niet (meer).', 404, 'not_found');
    const root = this.rootOf(real);
    if (!root) throw new HostingError('Buiten de toegestane mappen.', 403, 'outside_root');
    return { real, root };
  }

  /** Nieuw pad: de map erboven moet bestaan en binnen een hoofdmap liggen. */
  private async fresh(dir: string, name: string) {
    if (!name || name.includes('/') || name.includes('\\') || name === '.' || name === '..' || name.includes('\0')) {
      throw new HostingError('Ongeldige naam.', 400, 'bad_name');
    }
    const { real } = await this.existing(dir);
    const target = join(real, name);
    if (await exists(target)) throw new HostingError(`"${name}" bestaat al.`, 409, 'exists');
    return target;
  }

  private async entry(path: string, name = basename(path)): Promise<FileEntry> {
    const s = await lstat(path);
    let type = typeOf(s);
    let size = s.size;
    let target: string | null = null;
    if (type === 'link') {
      target = await readlink(path).catch(() => null);
      // Een link naar een map gedraagt zich als map (als hij binnen de hoofdmappen blijft).
      const real = await realpath(path).catch(() => null);
      const linked = real ? await stat(real).catch(() => null) : null;
      if (linked?.isDirectory() && real && this.rootOf(real)) type = 'dir';
      else if (linked) size = linked.size;
    }
    return { name, path, type, size: type === 'dir' ? 0 : size, modifiedAt: s.mtimeMs, mode: (s.mode & 0o7777).toString(8).padStart(3, '0'), target, hidden: name.startsWith('.') };
  }

  async list(path: string): Promise<DirListing> {
    const { real, root } = await this.existing(path);
    const s = await stat(real);
    if (!s.isDirectory()) throw new HostingError('Dit is geen map.', 400, 'not_a_dir');
    const names = await readdir(real).catch(() => {
      throw new HostingError('Geen toegang tot deze map.', 403, 'no_access');
    });
    const entries = (await Promise.all(names.map((n) => this.entry(join(real, n), n).catch(() => null)))).filter((e): e is FileEntry => !!e);
    entries.sort((a, b) => Number(b.type === 'dir') - Number(a.type === 'dir') || a.name.localeCompare(b.name, 'nl', { numeric: true, sensitivity: 'base' }));
    return { source: this.source, path: real, root, parent: real === root ? null : dirname(real), entries };
  }

  async read(path: string): Promise<FileContent> {
    const { real } = await this.existing(path);
    const s = await stat(real);
    if (!s.isFile()) throw new HostingError('Dit is geen bestand.', 400, 'not_a_file');
    const base = { path: real, size: s.size, modifiedAt: s.mtimeMs };
    if (s.size > MAX_READ) return { ...base, content: '', binary: false, tooLarge: true };
    const data = await readFile(real).catch(() => {
      throw new HostingError('Geen toegang tot dit bestand.', 403, 'no_access');
    });
    // Een nul-byte in het begin = geen tekstbestand.
    if (data.subarray(0, 8000).includes(0)) return { ...base, content: '', binary: true, tooLarge: false };
    return { ...base, content: data.toString('utf8'), binary: false, tooLarge: false };
  }

  /** Opslaan. Is het bestand intussen elders gewijzigd, dan weigeren (geen werk overschrijven). */
  async write(path: string, content: string, expectedModifiedAt?: number) {
    const { real } = await this.existing(path);
    const s = await stat(real);
    if (!s.isFile()) throw new HostingError('Dit is geen bestand.', 400, 'not_a_file');
    if (expectedModifiedAt && Math.abs(s.mtimeMs - expectedModifiedAt) > 1) {
      throw new HostingError('Het bestand is intussen gewijzigd. Laad het opnieuw voor je opslaat.', 409, 'changed');
    }
    await writeFile(real, content).catch(() => {
      throw new HostingError('Geen schrijfrechten voor dit bestand.', 403, 'no_access');
    });
    return this.entry(real);
  }

  async create(dir: string, name: string, kind: 'file' | 'dir') {
    const target = await this.fresh(dir, name);
    if (kind === 'dir') await mkdir(target);
    else await writeFile(target, '', { flag: 'wx' });
    return this.entry(target);
  }

  /** Upload in een map; `relPath` mag submappen bevatten (map uploaden). */
  async upload(dir: string, relPath: string, body: Readable, maxBytes: number) {
    const parts = relPath.split('/').filter(Boolean);
    if (!parts.length || parts.some((p) => p === '..' || p === '.' || p.includes('\\') || p.includes('\0'))) throw new HostingError('Ongeldige naam.', 400, 'bad_name');
    const { real } = await this.existing(dir);
    const target = join(real, ...parts);
    if (!this.rootOf(dirname(target))) throw new HostingError('Buiten de toegestane mappen.', 403, 'outside_root');
    await mkdir(dirname(target), { recursive: true });
    // Pas de bovenliggende map na het aanmaken opnieuw controleren (symlinks).
    const parentReal = await realpath(dirname(target));
    if (!this.rootOf(parentReal)) throw new HostingError('Buiten de toegestane mappen.', 403, 'outside_root');
    const finalPath = join(parentReal, basename(target));
    const temp = `${finalPath}.rawendos-upload-${randomUUID().slice(0, 8)}`;
    let received = 0;
    body.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (received > maxBytes) body.destroy(new HostingError(`Bestand groter dan ${Math.round(maxBytes / 1024 / 1024)} MB.`, 413, 'too_large'));
    });
    try {
      await pipeline(body, createWriteStream(temp));
      await rename(temp, finalPath);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
    return this.entry(finalPath);
  }

  async download(path: string) {
    const { real } = await this.existing(path);
    const s = await stat(real);
    if (!s.isFile()) throw new HostingError('Alleen bestanden kunnen gedownload worden.', 400, 'not_a_file');
    const name = basename(real);
    return new FileStream(createReadStream(real), s.size, name, mimeOf(name));
  }

  async move(from: string, to: string) {
    const { real } = await this.existing(from);
    if (this.realRoots.includes(real)) throw new HostingError('Een hoofdmap kan je niet verplaatsen.', 400, 'is_root');
    const target = await this.fresh(dirname(resolve(to)), basename(resolve(to)));
    if (target.startsWith(`${real}${sep}`)) throw new HostingError('Een map kan niet in zichzelf.', 400, 'into_itself');
    await rename(real, target).catch(async (e: NodeJS.ErrnoException) => {
      if (e.code !== 'EXDEV') throw new HostingError('Verplaatsen mislukt (geen rechten?).', 403, 'no_access');
      await cp(real, target, { recursive: true });
      await rm(real, { recursive: true, force: true });
    });
    return this.entry(target);
  }

  async chmod(path: string, mode: string) {
    if (!/^[0-7]{3,4}$/.test(mode)) throw new HostingError('Ongeldige rechten.', 400, 'bad_mode');
    const { real } = await this.existing(path);
    await chmod(real, Number.parseInt(mode, 8)).catch(() => {
      throw new HostingError('Rechten aanpassen mislukt: alleen de eigenaar mag dit.', 403, 'no_access');
    });
    return this.entry(real);
  }

  // ---------------------------------------------------------------- zoeken

  async search(dir: string, query: string): Promise<FileSearchResult> {
    const { real } = await this.existing(dir);
    const q = query.trim().toLowerCase();
    if (!q) return { entries: [], truncated: false };
    const found: FileEntry[] = [];
    let visited = 0;
    let truncated = false;
    const queue: { path: string; depth: number }[] = [{ path: real, depth: 0 }];
    while (queue.length) {
      const { path, depth } = queue.shift()!;
      let items;
      try {
        items = await readdir(path, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const item of items) {
        if (++visited > 30_000 || found.length >= 200) {
          truncated = true;
          queue.length = 0;
          break;
        }
        const full = join(path, item.name);
        if (item.name.toLowerCase().includes(q)) found.push(await this.entry(full, item.name).catch(() => null as never));
        if (item.isDirectory() && depth < 8 && !SKIP_SEARCH.has(item.name)) queue.push({ path: full, depth: depth + 1 });
      }
    }
    return { entries: found.filter(Boolean), truncated };
  }

  // ---------------------------------------------------------------- prullenbak

  async trash(path: string): Promise<TrashItem> {
    const { real } = await this.existing(path);
    if (this.realRoots.includes(real)) throw new HostingError('Een hoofdmap kan je niet verwijderen.', 400, 'is_root');
    const info = await this.entry(real);
    const id = randomUUID();
    const dir = join(this.trashDir, id);
    await mkdir(dir);
    const target = join(dir, basename(real));
    await rename(real, target).catch(async (e: NodeJS.ErrnoException) => {
      if (e.code !== 'EXDEV') {
        await rm(dir, { recursive: true, force: true });
        throw new HostingError('Verwijderen mislukt (geen rechten?).', 403, 'no_access');
      }
      await cp(real, target, { recursive: true, verbatimSymlinks: true });
      await rm(real, { recursive: true, force: true });
    });
    const item: TrashItem = { id, name: basename(real), originalPath: real, deletedAt: Date.now(), size: info.type === 'dir' ? await dirSize(target) : info.size, type: info.type };
    await writeFile(join(dir, '.rawendos-trash.json'), JSON.stringify(item));
    return item;
  }

  async trashList(): Promise<TrashItem[]> {
    const out: TrashItem[] = [];
    for (const id of await readdir(this.trashDir).catch(() => [] as string[])) {
      try {
        out.push(JSON.parse(await readFile(join(this.trashDir, id, '.rawendos-trash.json'), 'utf8')) as TrashItem);
      } catch {
        // half verwijderd: overslaan
      }
    }
    return out.sort((a, b) => b.deletedAt - a.deletedAt);
  }

  private trashPath(id: string) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new HostingError('Onbekend item.', 404, 'not_found');
    return join(this.trashDir, id);
  }

  /** Terug naar de oude plek; bestaat daar al iets, dan met "(teruggezet)" in de naam. */
  async restore(id: string) {
    const dir = this.trashPath(id);
    const item = JSON.parse(await readFile(join(dir, '.rawendos-trash.json'), 'utf8').catch(() => {
      throw new HostingError('Dit item staat niet meer in de prullenbak.', 404, 'not_found');
    })) as TrashItem;
    const parent = dirname(item.originalPath);
    await mkdir(parent, { recursive: true });
    const { real } = await this.existing(parent);
    let target = join(real, item.name);
    if (await exists(target)) {
      const ext = extname(item.name);
      target = join(real, `${basename(item.name, ext)} (teruggezet)${ext}`);
    }
    if (await exists(target)) throw new HostingError('Er staat al een bestand met die naam.', 409, 'exists');
    await rename(join(dir, item.name), target).catch(async () => {
      await cp(join(dir, item.name), target, { recursive: true, verbatimSymlinks: true });
    });
    await rm(dir, { recursive: true, force: true });
    return this.entry(target);
  }

  async purge(id: string) {
    await rm(this.trashPath(id), { recursive: true, force: true });
  }

  async emptyTrash() {
    const items = await this.trashList();
    for (const id of await readdir(this.trashDir).catch(() => [] as string[])) await rm(join(this.trashDir, id), { recursive: true, force: true });
    return { removed: items.length };
  }
}
