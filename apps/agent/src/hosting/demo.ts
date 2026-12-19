import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { ContainerAction, ContainerInfo, LogChunk, LogLine } from '@rawendos/shared';
import { composeFile, exists, HostingError } from './files';
import type { Log } from './jobs';
import { projectName, type ComposeCommand, type Runtime } from './runtime';

/**
 * NAGEBOOTST Docker en Caddy, alleen om te ontwikkelen op een laptop.
 * Uploaden, backups en terugzetten gebeuren wel echt, in apps/agent/.demo.
 */

const MB = 1024 ** 2;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface DemoContainer extends ContainerInfo {
  baseCpu: number;
  baseMem: number;
}

const base = (name: string, image: string, ports: string[], cpu: number, mem: number, project: string | null = null): DemoContainer => ({
  id: Math.random().toString(16).slice(2, 14),
  name,
  image,
  state: 'running',
  status: 'Up 6 days',
  ports,
  cpu,
  memory: mem * MB,
  memoryLimit: 16 * 1024 * MB,
  project,
  createdAt: Date.now() - 6 * 86_400_000,
  baseCpu: cpu,
  baseMem: mem * MB,
});

const sampleLog = [
  'GET / 200 3ms',
  'GET /assets/index.js 200 1ms',
  'GET /api/health 200 0ms',
  'Verbinding met database gelukt',
  'POST /api/login 401 12ms',
  'GET /favicon.ico 304 0ms',
  'Taak "opruimen" uitgevoerd in 41 ms',
  'waarschuwing: trage query (812 ms)',
];

export class DemoRuntime implements Runtime {
  readonly source = 'demo' as const;
  private readonly list: DemoContainer[] = [
    base('caddy', 'caddy:2', ['80->80/tcp', '443->443/tcp'], 0.4, 38),
    base('jellyfin', 'jellyfin/jellyfin:latest', ['8096->8096/tcp'], 6.5, 612),
    base('vaultwarden', 'vaultwarden/server:latest', ['8081->80/tcp'], 0.2, 44),
    base('uptime-kuma', 'louislam/uptime-kuma:1', ['3001->3001/tcp'], 1.1, 128),
    base('postgres', 'postgres:16', ['5432->5432/tcp'], 0.8, 165),
    base('duckdns', 'lscr.io/linuxserver/duckdns', [], 0, 12),
    { ...base('pihole', 'pihole/pihole:latest', ['53->53/udp', '8053->80/tcp'], 0, 0), state: 'exited', status: 'Exited (0) 2 days ago', cpu: null, memory: null },
  ];

  async containers(): Promise<ContainerInfo[]> {
    return this.list.map(({ baseCpu, baseMem, ...c }) =>
      c.state === 'running'
        ? { ...c, cpu: Math.max(0, baseCpu + (Math.random() - 0.5) * baseCpu * 0.8), memory: Math.round(baseMem * (0.95 + Math.random() * 0.1)) }
        : { ...c, cpu: null, memory: null },
    );
  }

  private find(name: string) {
    const c = this.list.find((x) => x.name === name);
    if (!c) throw new HostingError('Container niet gevonden.', 404, 'not_found');
    return c;
  }

  async containerAction(name: string, action: ContainerAction) {
    const c = this.find(name);
    await wait(500);
    if (action === 'stop') Object.assign(c, { state: 'exited', status: 'Exited (0) zojuist' });
    else Object.assign(c, { state: 'running', status: 'Up zojuist' });
  }

  async containerLogs(name: string, opts: { since?: number; tail: number }): Promise<LogChunk> {
    const c = this.find(name);
    const until = Date.now();
    if (c.state !== 'running') return { lines: [], until };
    const count = opts.since ? Math.floor(Math.random() * 3) : Math.min(opts.tail, 120);
    const lines: LogLine[] = Array.from({ length: count }, (_, i) => {
      const t = opts.since ? until - Math.random() * (until - opts.since) : until - (count - i) * 37_000;
      const text = sampleLog[Math.floor(Math.random() * sampleLog.length)]!;
      return { t, text: `[demo] ${text}`, stream: text.startsWith('waarschuwing') ? 'stderr' : 'stdout' };
    });
    return { lines: lines.sort((a, b) => (a.t ?? 0) - (b.t ?? 0)), until };
  }

  composeProject(dir: string) {
    return projectName(basename(dir));
  }

  /** Image en poorten van een dienst, met de waarden uit .env ingevuld (eenvoudig, genoeg voor de demo). */
  private async details(dir: string, service: string) {
    const file = await composeFile(dir);
    const text = file ? await readFile(join(dir, file), 'utf8') : '';
    const env = Object.fromEntries([...(await readFile(join(dir, '.env'), 'utf8').catch(() => '')).matchAll(/^([A-Z_]+)='?(.*?)'?$/gm)].map((m) => [m[1]!, m[2]!]));
    const block = (text.split(new RegExp(`^ {2}${service}:\\s*$`, 'm'))[1] ?? '').split(/^ {0,2}\S/m)[0]!.replace(/\$\{([A-Z_]+)\}/g, (_, k: string) => env[k] ?? '');
    return {
      image: /^\s+image:\s*(\S+)/m.exec(block)?.[1] ?? null,
      ports: [...block.matchAll(/^\s+- "(?:[\d.]+:)?(\d+):(\d+)(\/udp|\/tcp)?"/gm)].map((m) => `${m[1]}->${m[2]}${m[3] ?? '/tcp'}`),
    };
  }

  /** Leest de dienstnamen uit het compose-bestand (eenvoudig, genoeg voor de demo). */
  private async services(dir: string) {
    const file = await composeFile(dir);
    if (!file) return ['app'];
    const text = await readFile(join(dir, file), 'utf8');
    const block = (text.split(/^services:\s*$/m)[1] ?? '').split(/^volumes:/m)[0]!;
    const names = [...block.matchAll(/^ {2}([a-zA-Z0-9_-]+):\s*$/gm)].map((m) => m[1]!);
    return names.length ? names : ['app'];
  }

  async compose(dir: string, command: ComposeCommand, log: Log) {
    const project = this.composeProject(dir);
    const services = await this.services(dir);
    log(`[demo] docker compose ${command} (${project})`);
    await wait(700);
    if (command === 'pull') return log('[demo] Nieuwste versie gedownload');
    for (const service of services) {
      const name = `${project}-${service}-1`;
      let c = this.list.find((x) => x.name === name);
      if (command === 'down' || command === 'purge') {
        if (c) this.list.splice(this.list.indexOf(c), 1);
        log(`[demo] Container ${name} verwijderd`);
        continue;
      }
      if (!c) {
        const { image, ports } = await this.details(dir, service);
        c = base(name, image ?? `${project}-${service}`, ports, 1.5, 90, project);
        this.list.push(c);
        log(`[demo] Container ${name} aangemaakt`);
      }
      if (command === 'stop') Object.assign(c, { state: 'exited', status: 'Exited (0) zojuist' });
      else Object.assign(c, { state: 'running', status: 'Up zojuist' });
      log(`[demo] Container ${name} ${command === 'stop' ? 'gestopt' : 'draait'}`);
      await wait(250);
    }
  }

  async composeLogs(dir: string, opts: { since?: number; tail: number }): Promise<LogChunk> {
    const project = this.composeProject(dir);
    const running = this.list.filter((c) => c.project === project && c.state === 'running');
    if (!running.length) return { lines: [], until: Date.now() };
    const chunk = await this.containerLogs(running[0]!.name, opts);
    return { ...chunk, lines: chunk.lines.map((l) => ({ ...l, text: `${running[0]!.name}  | ${l.text}` })) };
  }

  async build(dir: string, log: Log) {
    log('[demo] npm install');
    await wait(900);
    log('[demo] added 214 packages in 3s');
    log('[demo] npm run build');
    await wait(900);
    const out = join(dir, 'dist');
    await mkdir(out, { recursive: true });
    const source = (await exists(join(dir, 'index.html'))) ? await readFile(join(dir, 'index.html'), 'utf8') : '<!doctype html><title>Gebouwd</title><h1>Gebouwd in de demo</h1>';
    await writeFile(join(out, 'index.html'), source);
    log('[demo] ✓ built in 1.2s (dist/index.html)');
  }

  // Niet te weten in de demo: dan telt de instelling van de sitesmap.
  async caddyMounts() {
    return null;
  }

  async caddyConfig() {
    return null;
  }

  async reloadCaddy(log: Log) {
    await wait(200);
    log('[demo] Caddy herladen (nagebootst).');
  }
}
