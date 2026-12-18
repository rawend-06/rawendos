import { createWriteStream } from 'node:fs';
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform, type Readable } from 'node:stream';
import yauzl from 'yauzl';
import type { BackupInfo, Framework, SiteKind } from '@rawendos/shared';

/** Mappen die nooit mee gaan bij uploaden, backups of terugzetten. */
export const SKIP_DIRS = new Set(['node_modules', '.git', '__MACOSX', '.DS_Store']);
const COMPOSE_FILES = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml'];

export class HostingError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code = 'hosting_error',
  ) {
    super(message);
  }
}

/** Geeft het pad terug als het binnen `root` ligt, anders een fout. Beschermt tegen ../ en absolute paden. */
export function inside(root: string, ...parts: string[]) {
  const full = resolve(root, ...parts);
  const rel = relative(root, full);
  if (rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && !/^[a-zA-Z]:/.test(rel))) return full;
  throw new HostingError('Pad buiten de toegestane map.', 400, 'bad_path');
}

export const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

/** Relatief pad met / als scheidingsteken, ook op Windows. */
const toPosix = (path: string) => path.split(sep).join('/');

/** Staat dit relatieve pad onder een beschermd pad? */
export const isProtected = (rel: string, protectedPaths: string[]) => protectedPaths.some((p) => rel === p || rel.startsWith(`${p.replace(/\/+$/, '')}/`));

// ---------------------------------------------------------------- herkennen wat voor site het is

interface Detected {
  kind: SiteKind;
  framework: Framework | null;
  publicDir: string | null;
}

export async function detect(dir: string): Promise<Detected> {
  for (const file of COMPOSE_FILES) if (await exists(join(dir, file))) return { kind: 'compose', framework: null, publicDir: null };

  const pkgPath = join(dir, 'package.json');
  if (await exists(pkgPath)) {
    try {
      const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      if (pkg.scripts?.build) {
        const deps = { ...pkg.dependencies, ...pkg.devDependencies };
        const framework: Framework = deps['@angular/core'] ? 'angular' : deps.vue ? 'vue' : deps.react ? 'react' : deps.vite ? 'vite' : 'other';
        return { kind: 'build', framework, publicDir: await findBuildOutput(dir) };
      }
    } catch {
      // kapotte package.json: behandel als gewone site
    }
  }

  for (const candidate of ['.', 'public', 'dist', 'build']) {
    if (await exists(join(dir, candidate, 'index.html'))) return { kind: 'static', framework: null, publicDir: candidate };
  }
  return { kind: 'static', framework: null, publicDir: '.' };
}

/** Waar de gebouwde site staat: dist, build, of dist/<project>/browser bij Angular. */
export async function findBuildOutput(dir: string): Promise<string | null> {
  for (const candidate of ['dist', 'build', 'out']) {
    const base = join(dir, candidate);
    if (await exists(join(base, 'index.html'))) return candidate;
    if (candidate === 'dist' && (await exists(base))) {
      for (const sub of await readdir(base, { withFileTypes: true })) {
        if (!sub.isDirectory()) continue;
        if (await exists(join(base, sub.name, 'browser', 'index.html'))) return `dist/${sub.name}/browser`;
        if (await exists(join(base, sub.name, 'index.html'))) return `dist/${sub.name}`;
      }
    }
  }
  return null;
}

export function composeFile(dir: string) {
  return Promise.all(COMPOSE_FILES.map(async (f) => ((await exists(join(dir, f))) ? f : null))).then((found) => found.find(Boolean) ?? null);
}

// ---------------------------------------------------------------- grootte

export async function dirSize(dir: string, depthLimit = 12): Promise<number> {
  let total = 0;
  const walk = async (path: string, depth: number) => {
    if (depth > depthLimit) return;
    let entries;
    try {
      entries = await readdir(path, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) await walk(full, depth + 1);
      else if (entry.isFile()) total += (await stat(full).catch(() => ({ size: 0 }))).size;
    }
  };
  await walk(dir, 0);
  return total;
}

// ---------------------------------------------------------------- zip uitpakken

/** Schrijft de upload naar een tijdelijk bestand en stopt als die te groot wordt. */
export async function saveUpload(body: Readable, target: string, maxBytes: number) {
  await mkdir(dirname(target), { recursive: true });
  let received = 0;
  // Te groot: de rest wel ontvangen maar niet bewaren. Afbreken zou de verbinding verbreken, zonder uitleg.
  const guard = new Transform({
    transform(chunk: Buffer, _enc, done) {
      received += chunk.length;
      if (received > maxBytes) done();
      else done(null, chunk);
    },
  });
  await pipeline(body, guard, createWriteStream(target));
  if (received > maxBytes) throw new HostingError(`De upload is groter dan ${Math.round(maxBytes / 1024 / 1024)} MB.`, 413, 'too_large');
  return received;
}

/**
 * Pakt een zip veilig uit: geen paden buiten de doelmap, geen symlinks,
 * node_modules en .git worden overgeslagen, en er is een grens aan aantal en grootte.
 */
export async function extractZip(zipPath: string, dest: string, limits = { files: 50_000, bytes: 4 * 1024 ** 3 }) {
  await mkdir(dest, { recursive: true });
  const zip = await new Promise<yauzl.ZipFile>((ok, fail) => yauzl.open(zipPath, { lazyEntries: true, decodeStrings: true }, (err, z) => (err || !z ? fail(err ?? new Error('zip')) : ok(z))));
  let files = 0;
  let bytes = 0;

  await new Promise<void>((done, fail) => {
    zip.on('error', fail);
    zip.on('end', done);
    zip.on('entry', (entry: yauzl.Entry) => {
      const name = entry.fileName.replace(/\\/g, '/');
      const parts = name.split('/').filter(Boolean);
      const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
      if (!parts.length || parts.some((p) => SKIP_DIRS.has(p)) || mode === 0o120000) return zip.readEntry();
      if (++files > limits.files) return fail(new HostingError('De zip bevat te veel bestanden.', 413, 'too_many_files'));
      bytes += entry.uncompressedSize;
      if (bytes > limits.bytes) return fail(new HostingError('De zip is uitgepakt te groot.', 413, 'too_large'));

      let target: string;
      try {
        target = inside(dest, ...parts);
      } catch (error) {
        return fail(error);
      }
      if (name.endsWith('/')) {
        mkdir(target, { recursive: true }).then(() => zip.readEntry(), fail);
        return;
      }
      zip.openReadStream(entry, (err, stream) => {
        if (err || !stream) return fail(err ?? new Error('zip'));
        mkdir(dirname(target), { recursive: true })
          .then(() => pipeline(stream, createWriteStream(target)))
          .then(() => zip.readEntry(), fail);
      });
    });
    zip.readEntry();
  });
  zip.close();

  // Zit alles in één map (bv. "mijnsite/index.html")? Dan is die map de site.
  const top = (await readdir(dest, { withFileTypes: true })).filter((e) => !e.name.startsWith('.') || e.name === '.env');
  if (top.length === 1 && top[0]!.isDirectory()) return { root: join(dest, top[0]!.name), files };
  return { root: dest, files };
}

// ---------------------------------------------------------------- kopiëren met bescherming

/** Kopieert `from` over `to`. Beschermde paden die al bestaan worden niet overschreven. */
export async function syncInto(from: string, to: string, protectedPaths: string[]) {
  let copied = 0;
  let kept = 0;
  const walk = async (dir: string) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const src = join(dir, entry.name);
      const rel = toPosix(relative(from, src));
      const dest = join(to, ...rel.split('/'));
      if (isProtected(rel, protectedPaths) && (await exists(dest))) {
        kept++;
        continue;
      }
      if (entry.isDirectory()) {
        await mkdir(dest, { recursive: true });
        await walk(src);
      } else if (entry.isFile()) {
        await mkdir(dirname(dest), { recursive: true });
        await cp(src, dest, { force: true });
        copied++;
      }
    }
  };
  await mkdir(to, { recursive: true });
  await walk(from);
  return { copied, kept };
}

/** Maakt een map leeg, behalve beschermde paden en node_modules. */
export async function clearExcept(dir: string, protectedPaths: string[]) {
  if (!(await exists(dir))) return;
  for (const entry of await readdir(dir)) {
    if (entry === 'node_modules' || isProtected(entry, protectedPaths)) continue;
    await rm(join(dir, entry), { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- backups

export class Backups {
  constructor(
    private readonly root: string,
    private readonly keep: number,
  ) {}

  private dir(site: string) {
    return inside(this.root, site);
  }

  async list(site: string): Promise<BackupInfo[]> {
    const dir = this.dir(site);
    if (!(await exists(dir))) return [];
    const out: BackupInfo[] = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      try {
        const meta = JSON.parse(await readFile(join(dir, entry.name, '.rawendos-backup.json'), 'utf8')) as Omit<BackupInfo, 'id'>;
        out.push({ id: entry.name, ...meta });
      } catch {
        // geen geldige backup
      }
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  async create(site: string, from: string, reason: BackupInfo['reason']): Promise<BackupInfo | null> {
    if (!(await exists(from)) || (await readdir(from)).length === 0) return null;
    const createdAt = Date.now();
    const id = new Date(createdAt).toISOString().replace(/[:.]/g, '-');
    const target = inside(this.dir(site), id);
    await cp(from, target, { recursive: true, filter: (src) => !src.split(sep).some((p) => SKIP_DIRS.has(p)) });
    const size = await dirSize(target);
    await writeFile(join(target, '.rawendos-backup.json'), JSON.stringify({ createdAt, size, reason }));
    await this.prune(site);
    return { id, createdAt, size, reason };
  }

  path(site: string, id: string) {
    if (!/^[\w-]+$/.test(id)) throw new HostingError('Onbekende backup.', 404, 'not_found');
    return inside(this.dir(site), id);
  }

  /** Verwijderde site: hele map apart zetten, zodat je ze nog kan terughalen. */
  async archive(site: string, from: string) {
    const target = inside(this.root, '_verwijderd', `${site}-${Date.now()}`);
    await mkdir(dirname(target), { recursive: true });
    await rename(from, target).catch(async () => {
      await cp(from, target, { recursive: true });
      await rm(from, { recursive: true, force: true });
    });
    return target;
  }

  private async prune(site: string) {
    const all = await this.list(site);
    for (const old of all.filter((b) => b.reason !== 'delete').slice(this.keep)) {
      await rm(inside(this.dir(site), old.id), { recursive: true, force: true });
    }
  }
}
