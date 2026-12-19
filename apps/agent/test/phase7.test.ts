import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Panel } from '../src/admin/panel';
import { CaddySites, renderPanel, replaceBlock } from '../src/hosting/caddy';
import { hostingConfig, type HostingConfig } from '../src/hosting/config';
import type { Runtime } from '../src/hosting/runtime';

const MINE = 'portfolio.duckdns.org {\n\troot * /srv/portfolio\n\tfile_server\n}\n';
let root: string;
let config: HostingConfig;
let fail: boolean;
let reloads: number;
let caddy: CaddySites;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'rawendos-caddy-'));
  await mkdir(join(root, 'data', 'caddy'), { recursive: true });
  await writeFile(join(root, 'Caddyfile'), MINE);
  config = { ...hostingConfig('demo'), dataDir: join(root, 'data'), caddyDir: join(root, 'data', 'caddy'), caddyInline: join(root, 'Caddyfile'), upstreamHost: '172.18.0.1' };
  fail = false;
  reloads = 0;
  const runtime = { reloadCaddy: async () => { reloads++; if (fail) throw new Error('kapot'); } } as unknown as Runtime;
  caddy = new CaddySites(config, runtime);
});
afterEach(() => rm(root, { recursive: true, force: true }));

const file = () => readFile(join(root, 'Caddyfile'), 'utf8');

describe('RawendOS in de Caddyfile', () => {
  it('zet een eigen blok onderaan en laat de rest staan', async () => {
    await caddy.applyPanel(renderPanel('paneel.example.com', 4000, config), () => {});
    expect(await file()).toBe(`${MINE}\n# >>> RawendOS (automatisch, niet zelf aanpassen)\npaneel.example.com {\n\treverse_proxy 172.18.0.1:4000 {\n\t\tflush_interval -1\n\t}\n}\n# <<< RawendOS\n`);
    expect(await readFile(join(root, 'data', 'Caddyfile.voor-rawendos'), 'utf8')).toBe(MINE);

    await caddy.apply('blog', 'blog.duckdns.org {\n}\n', () => {});
    expect((await file()).match(/>>> RawendOS/g)).toHaveLength(1);
    expect(await file()).toContain('blog.duckdns.org');
    await caddy.apply('blog', null, () => {});
    expect(await file()).not.toContain('blog.duckdns.org');
    expect(reloads).toBe(3);
  });

  it('zet alles terug als Caddy de instelling weigert', async () => {
    fail = true;
    await expect(caddy.applyPanel(renderPanel('paneel.example.com', 4000, config), () => {})).rejects.toThrow('kapot');
    expect(await file()).toBe(MINE);
  });

  it('bewaart wat je onder het blok schreef en weigert een half blok', () => {
    const withBlock = replaceBlock(MINE, 'a.be {\n}') + '\nlater.be {\n}\n';
    const next = replaceBlock(withBlock, 'b.be {\n}');
    expect(next).toContain('later.be');
    expect(next).not.toContain('a.be {');
    expect(replaceBlock(next, '')).toBe(`${MINE}\nlater.be {\n}\n`);
    expect(() => replaceBlock('# >>> RawendOS (automatisch, niet zelf aanpassen)\nx', 'y')).toThrow();
  });

  it('weigert een domein of poort met rommel', () => {
    expect(() => renderPanel('x.be {\n evil', 4000, config)).toThrow();
    expect(() => renderPanel('x.be', NaN, config)).toThrow();
  });

  it('zegt eerlijk dat bijwerken niet kan zonder installatie', async () => {
    expect((await new Panel(null).info()).installed).toBe(false);
    await expect(new Panel(null).update()).rejects.toThrow('install.sh');
  });
});
