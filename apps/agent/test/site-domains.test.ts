import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ContainerInfo, RouteInput } from '@rawendos/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountedPath, ownSites } from '../src/hosting/caddy';
import type { HostingConfig } from '../src/hosting/config';
import { DemoRuntime } from '../src/hosting/demo';
import { exists } from '../src/hosting/files';
import type { Mount } from '../src/hosting/runtime';
import { HostingService } from '../src/hosting/service';

class TestRuntime extends DemoRuntime {
  list2: Partial<ContainerInfo>[] = [];
  mounts: Mount[] | null = null;
  caddyfile: string | null = null;
  override async containers() {
    return this.list2 as ContainerInfo[];
  }
  override async caddyMounts() {
    return this.mounts as null;
  }
  override async caddyConfig() {
    return this.caddyfile as null;
  }
}

let root: string;
let config: HostingConfig;
let runtime: TestRuntime;
let service: HostingService;

const put = async (path: string, text = '') => {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
};
const caddy = (name: string) => readFile(join(config.caddyDir, `site-${name}.caddy`), 'utf8');
const serve = (domain: string, kind: RouteInput['kind'] = 'static', port: number | null = null): RouteInput => ({ domain, mode: 'serve', kind, port });

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'rawendos-domein-')));
  config = {
    sitesDir: join(root, 'home/sites'), homeDir: join(root, 'home'), dataDir: join(root, 'home/.rawendos'), extraRoots: [join(root, 'www')], panelDir: null,
    caddyDir: join(root, 'caddy'), caddyInline: null, caddySitesRoot: '/srv/sites', upstreamHost: '172.17.0.1', caddyContainer: 'caddy', caddyfile: '/etc/caddy/Caddyfile',
    uid: null, gid: null, maxUpload: 1024 * 1024, keepBackups: 2,
  };
  runtime = new TestRuntime();
  service = new HostingService(config, runtime);
  await service.init();
});
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('projecten zoeken', () => {
  it('kijkt dieper, op gewone plaatsen en in Docker, maar niet bij RawendOS en winkel-apps', async () => {
    await put('home/sites/blog/index.html');
    await put('home/code/web/shop/package.json', '{"scripts":{"build":"vite build"}}');
    await put('home/code/web/shop/packages/ui/package.json', '{}');
    await put('home/api/package.json', '{"scripts":{"start":"node ."}}');
    await put('www/oud/public/index.html');
    await put('elders/diep/in/de/server/cloud/compose.yaml', 'services: {}');
    await put('home/rawendos/package.json', '{"name":"rawendos","scripts":{"build":"x"}}');
    await put('home/apps/app-jellyfin/docker-compose.yml');
    await put('home/node_modules/x/index.html');
    runtime.list2 = [{ name: 'cloud-1', dir: join(root, 'elders/diep/in/de/server/cloud'), ports: [] }, { name: 'weg-1', dir: join(root, 'bestaat/niet'), ports: [] }];

    const found = await service.projects();
    expect(found.map((p) => [p.name, p.kind, !!p.problem])).toEqual([['blog', 'static', false], ['cloud', 'compose', false], ['oud', 'static', false], ['shop', 'build', false], ['api', 'static', true]]);
    await expect(service.link('api', join(root, 'home/api'))).rejects.toThrow(/docker-compose/);
    expect((await service.link('cloud', join(root, 'elders/diep/in/de/server/cloud'))).containers).toHaveLength(1);
  });
});

describe('eigen Caddyfile', () => {
  it('leest domeinen, ook met opties, fragmenten en ons eigen blok ertussen', () => {
    const text = `{
  email ik@example.com
}
(gedeeld) {
  encode gzip
}
a.example.com, https://www.a.example.com:443 { # mijn site
  handle /api/* {
    reverse_proxy localhost:3000
  }
  root * /srv/a
}
:8080 {
  respond "hoi"
}
# >>> RawendOS (automatisch, niet zelf aanpassen)
b.example.com {
  file_server
}
# <<< RawendOS
c.example.com {
  reverse_proxy cloud-1:80
}`;
    expect(ownSites(text).map((s) => s.domains)).toEqual([['a.example.com', 'www.a.example.com'], ['c.example.com']]);
    expect(ownSites('d.example.com\nreverse_proxy localhost:1234')).toEqual([{ domains: ['d.example.com'], body: 'reverse_proxy localhost:1234' }]);
    expect(ownSites('')).toEqual([]);
  });

  it('laat een domein dat er al staat met rust in plaats van Caddy te breken', async () => {
    await put('home/sites/cloud/compose.yaml');
    const dir = join(config.sitesDir, 'cloud');
    runtime.list2 = [{ name: 'cloud-1', dir, ports: ['8090->80/tcp'] }];
    runtime.caddyfile = 'cloud.example.com {\n  reverse_proxy 172.17.0.1:8090\n}\nander.example.com {\n  reverse_proxy 172.17.0.1:9999\n}';
    expect(await service.hints('cloud')).toEqual({ ports: [{ port: 8090, container: 'cloud-1', local: false }], domains: ['cloud.example.com'] });
    expect(await service.route('cloud', serve('cloud.example.com', 'compose'))).toMatchObject({ external: true });
    await expect(caddy('cloud')).rejects.toThrow();
    await expect(service.route('cloud', { ...serve('cloud.example.com', 'compose'), mode: 'maintenance' })).rejects.toThrow(/eigen Caddyfile/);
  });
});

describe('poort van een Docker-app', () => {
  beforeEach(() => put('home/sites/app/compose.yaml'));
  const ports = (...list: string[]) => (runtime.list2 = [{ name: 'iets-anders-1', project: 'andere-naam', dir: join(config.sitesDir, 'app'), ports: list }]);

  it('vindt de enige webpoort zelf', async () => {
    ports('8090->3000/tcp', '5432->5432/tcp', '53->53/udp', '9000/tcp');
    expect(await service.route('app', serve('app.example.com', 'compose'))).toMatchObject({ port: 8090, external: false });
    expect(await caddy('app')).toContain('reverse_proxy 172.17.0.1:8090');
  });

  it('zegt wat er scheelt als het niet kan', async () => {
    ports('8090->3000/tcp', '8091->3001/tcp');
    await expect(service.route('app', serve('app.example.com', 'compose'))).rejects.toThrow(/8090, 8091/);
    expect(await service.route('app', serve('app.example.com', 'compose', 8091))).toMatchObject({ port: 8091 });
    ports('127.0.0.1:8090->3000/tcp');
    for (const port of [null, 8090]) await expect(service.route('app', serve('app.example.com', 'compose', port))).rejects.toThrow(/172\.17\.0\.1:8090/);
    ports();
    await expect(service.route('app', serve('app.example.com', 'compose'))).rejects.toThrow(/geen open poort/);
    expect(await service.route('app', serve('app.example.com', 'compose', 3000))).toMatchObject({ port: 3000 });
  });
});

describe('mappen die Caddy niet ziet', () => {
  it('rekent het pad om via de koppelingen van de container', () => {
    const mounts = [{ source: join(root, 'home'), target: '/data' }, { source: join(root, 'home/sites'), target: '/srv/sites' }];
    expect(mountedPath(join(root, 'home/sites/blog/dist'), mounts)).toBe('/srv/sites/blog/dist');
    expect(mountedPath(join(root, 'home/code'), mounts)).toBe('/data/code');
    expect(mountedPath(join(root, 'home-2'), mounts)).toBeNull();
    expect(mountedPath(join(root, 'www'), mounts)).toBeNull();
  });

  it('zet een gekoppelde site klaar in de sitesmap, zonder geheimen', async () => {
    await put('home/portfolio/index.html', 'v1');
    await put('home/portfolio/.env', 'GEHEIM');
    await put('home/portfolio/node_modules/x.js');
    runtime.mounts = [{ source: config.sitesDir, target: '/srv/sites' }];
    await service.link('portfolio', join(root, 'home/portfolio'));
    await service.route('portfolio', serve('ik.example.com'));
    const copy = join(config.sitesDir, '.gepubliceerd/portfolio');
    expect(await caddy('portfolio')).toContain('root * /srv/sites/.gepubliceerd/portfolio');
    expect(await readFile(join(copy, 'index.html'), 'utf8')).toBe('v1');
    expect([await exists(join(copy, '.env')), await exists(join(copy, 'node_modules'))]).toEqual([false, false]);

    await put('home/portfolio/index.html', 'v2');
    await service.route('portfolio', serve('ik.example.com'));
    expect(await readFile(join(copy, 'index.html'), 'utf8')).toBe('v2');
    await service.route('portfolio', null);
    expect(await exists(copy)).toBe(false);
    expect(await exists(join(root, 'home/portfolio/index.html'))).toBe(true);
  });

  it('legt uit wat je moet doen als Caddy niets ziet', async () => {
    await put('home/sites/blog/index.html');
    runtime.mounts = [];
    await expect(service.route('blog', serve('blog.example.com'))).rejects.toThrow(/volumes/);
  });

  it('weigert RawendOS zelf en houdt een site die nog leeg is netjes open', async () => {
    await put('home/sites/rawendos/package.json', '{"name":"rawendos"}');
    await expect(service.route('rawendos', serve('os.example.com'))).rejects.toThrow(/RawendOS zelf/);
    runtime.mounts = [{ source: config.sitesDir, target: '/srv/sites' }];
    await service.route('nieuw', serve('nieuw.example.com'));
    expect(await caddy('nieuw')).toContain('Bijna klaar');
  });
});
