import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { zipSync, strToU8 } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderSite } from '../src/hosting/caddy';
import type { HostingConfig } from '../src/hosting/config';
import { DemoRuntime } from '../src/hosting/demo';
import { parseLogLines, parseSize } from '../src/hosting/docker';
import { detect, exists, extractZip, inside, isProtected, syncInto } from '../src/hosting/files';
import { HostingService } from '../src/hosting/service';

let root: string;
let config: HostingConfig;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'rawendos-hosting-'));
  config = {
    sitesDir: join(root, 'sites'),
    homeDir: join(root, 'home'),
    dataDir: join(root, 'data'),
    caddyDir: join(root, 'caddy'), caddyInline: null,
    caddySitesRoot: '/srv/sites',
    upstreamHost: '172.17.0.1',
    caddyContainer: 'caddy',
    caddyfile: '/etc/caddy/Caddyfile',
    uid: null,
    gid: null,
    maxUpload: 50 * 1024 * 1024,
    keepBackups: 2,
  };
});
afterEach(() => rm(root, { recursive: true, force: true }));

const zip = (files: Record<string, string>) => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))));

async function waitJob(service: HostingService, id: string) {
  for (let i = 0; i < 200; i++) {
    const job = service.jobs.get(id)!;
    if (job.state !== 'running') return job;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('taak liep niet af');
}

describe('paden', () => {
  it('weigert paden buiten de map', () => {
    expect(() => inside('/srv/sites', '..', 'etc')).toThrow();
    expect(() => inside('/srv/sites', '/etc/passwd')).toThrow();
    expect(inside('/srv/sites', 'a', 'b')).toContain('a');
  });

  it('herkent beschermde paden', () => {
    expect(isProtected('.env', ['.env'])).toBe(true);
    expect(isProtected('data/db.sqlite', ['data'])).toBe(true);
    expect(isProtected('database.js', ['data'])).toBe(false);
  });
});

describe('zip uitpakken', () => {
  it('pakt uit, slaat node_modules over en haalt een omhullende map weg', async () => {
    const file = join(root, 'a.zip');
    await writeFile(file, zip({ 'site/index.html': 'hoi', 'site/node_modules/x.js': 'nee', 'site/css/a.css': 'b' }));
    const { root: out, files } = await extractZip(file, join(root, 'out'));
    expect(files).toBe(2);
    expect(await readFile(join(out, 'index.html'), 'utf8')).toBe('hoi');
    expect(await exists(join(out, 'node_modules'))).toBe(false);
  });

  it('weigert een zip met ../ in een pad', async () => {
    const file = join(root, 'evil.zip');
    await writeFile(file, zip({ 'ok.txt': '1' }));
    // fflate normaliseert geen paden: maak er een met ../
    await writeFile(file, Buffer.from(zipSync({ '../../ontsnapt.txt': strToU8('x') })));
    await expect(extractZip(file, join(root, 'out2'))).rejects.toThrow();
    expect(await exists(join(root, 'ontsnapt.txt'))).toBe(false);
  });
});

describe('bijwerken met bescherming', () => {
  it('overschrijft .env en data niet', async () => {
    const from = join(root, 'new');
    const to = join(root, 'site');
    await mkdir(join(from, 'data'), { recursive: true });
    await mkdir(join(to, 'data'), { recursive: true });
    await writeFile(join(from, '.env'), 'NIEUW');
    await writeFile(join(from, 'data', 'db'), 'NIEUW');
    await writeFile(join(from, 'index.html'), 'nieuw');
    await writeFile(join(to, '.env'), 'OUD');
    await writeFile(join(to, 'data', 'db'), 'OUD');
    const result = await syncInto(from, to, ['.env', 'data']);
    expect(result.copied).toBe(1);
    expect(await readFile(join(to, '.env'), 'utf8')).toBe('OUD');
    expect(await readFile(join(to, 'data', 'db'), 'utf8')).toBe('OUD');
    expect(await readFile(join(to, 'index.html'), 'utf8')).toBe('nieuw');
  });
});

describe('soort site herkennen', () => {
  it('compose, build en static', async () => {
    const a = join(root, 'a');
    await mkdir(a);
    await writeFile(join(a, 'docker-compose.yml'), 'services: {}');
    expect((await detect(a)).kind).toBe('compose');

    const b = join(root, 'b');
    await mkdir(b);
    await writeFile(join(b, 'package.json'), JSON.stringify({ scripts: { build: 'vite build' }, dependencies: { vue: '3' } }));
    expect(await detect(b)).toMatchObject({ kind: 'build', framework: 'vue' });

    const c = join(root, 'c');
    await mkdir(join(c, 'public'), { recursive: true });
    await writeFile(join(c, 'public', 'index.html'), 'x');
    expect(await detect(c)).toMatchObject({ kind: 'static', publicDir: 'public' });
  });
});

describe('Caddy', () => {
  it('maakt een file_server voor een gewone site, met het pad zoals Caddy het ziet', () => {
    const text = renderSite({ domain: 'mijn.duckdns.org', mode: 'serve', kind: 'static', port: null }, join(config.sitesDir, 'mijn'), config);
    expect(text).toContain('mijn.duckdns.org {');
    expect(text).toContain('root * /srv/sites/mijn');
    expect(text).toContain('file_server');
  });

  it('proxyt een Docker-app naar haar poort', () => {
    const text = renderSite({ domain: 'app.duckdns.org', mode: 'serve', kind: 'compose', port: 8090 }, null, config);
    expect(text).toContain('reverse_proxy 172.17.0.1:8090');
  });

  it('weigert een vals domein', () => {
    expect(() => renderSite({ domain: 'x.org {\n respond hack', mode: 'serve', kind: 'compose', port: 1 }, null, config)).toThrow();
  });

  it('toont een onderhoudspagina', () => {
    expect(renderSite({ domain: 'a.duckdns.org', mode: 'maintenance', kind: 'static', port: null }, null, config)).toContain('503');
  });
});

describe('Docker-uitvoer', () => {
  it('leest groottes en logregels', () => {
    expect(parseSize('12.5MiB')).toBe(Math.round(12.5 * 1024 ** 2));
    expect(parseSize('1.5GB')).toBe(1.5e9);
    const [line] = parseLogLines('2026-12-17T10:00:00.000000000Z hallo');
    expect(line).toMatchObject({ text: 'hallo', t: Date.parse('2026-12-17T10:00:00Z') });
  });
});

describe('HostingService (demo-runtime)', () => {
  it('upload, backup, bescherming, domein en terugzetten', async () => {
    const service = new HostingService(config, new DemoRuntime());
    await service.init();

    let job = await service.deploy('portfolio', Readable.from(zip({ 'index.html': 'v1', '.env': 'GEHEIM' })), []);
    expect((await waitJob(service, job.id)).state).toBe('done');
    expect((await service.site('portfolio')).kind).toBe('static');

    await service.route('portfolio', { domain: 'portfolio.duckdns.org', mode: 'serve', kind: 'static', port: null });
    expect(await readFile(join(config.caddyDir, 'site-portfolio.caddy'), 'utf8')).toContain('portfolio.duckdns.org');

    job = await service.deploy('portfolio', Readable.from(zip({ 'index.html': 'v2', '.env': 'OVERSCHREVEN' })), []);
    expect((await waitJob(service, job.id)).state).toBe('done');
    const dir = join(config.sitesDir, 'portfolio');
    expect(await readFile(join(dir, 'index.html'), 'utf8')).toBe('v2');
    expect(await readFile(join(dir, '.env'), 'utf8')).toBe('GEHEIM');

    const backups = await service.backupsOf('portfolio');
    expect(backups).toHaveLength(1);
    job = await service.restore('portfolio', backups[0]!.id, []);
    expect((await waitJob(service, job.id)).state).toBe('done');
    expect(await readFile(join(dir, 'index.html'), 'utf8')).toBe('v1');

    job = await service.remove('portfolio', true);
    expect((await waitJob(service, job.id)).state).toBe('done');
    expect(await exists(dir)).toBe(false);
    expect(await exists(join(config.caddyDir, 'site-portfolio.caddy'))).toBe(false);
  });

  it('bouwt een Vite-site en weigert een tweede taak tegelijk', async () => {
    const service = new HostingService(config, new DemoRuntime());
    await service.init();
    const body = zip({ 'package.json': JSON.stringify({ scripts: { build: 'vite build' }, devDependencies: { vite: '7' } }), 'index.html': 'app' });
    const job = await service.deploy('app', Readable.from(body), []);
    await expect(service.deploy('app', Readable.from(body), [])).rejects.toThrow(/al een taak/);
    const done = await waitJob(service, job.id);
    expect(done.state).toBe('done');
    expect(await exists(join(config.sitesDir, 'app', 'dist', 'index.html'))).toBe(true);
  });

  it('weigert ongeldige namen', async () => {
    const service = new HostingService(config, new DemoRuntime());
    await service.init();
    await expect(service.site('../etc')).rejects.toThrow(/Ongeldige/);
  });
});
