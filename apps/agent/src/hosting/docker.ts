import { execFile, spawn } from 'node:child_process';
import { basename } from 'node:path';
import { promisify } from 'node:util';
import type { ContainerAction, ContainerInfo, LogChunk, LogLine } from '@rawendos/shared';
import type { HostingConfig } from './config';
import { HostingError } from './files';
import type { Log } from './jobs';
import { normalizeState, projectName, type ComposeCommand, type Mount, type Runtime } from './runtime';

const run = promisify(execFile);

/** Leest "12.3MiB" of "1.9GiB" uit docker stats. */
export function parseSize(text: string): number | null {
  const m = /^([\d.]+)\s*([KMGT]?i?B)$/i.exec(text.trim());
  if (!m) return null;
  const units: Record<string, number> = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3, TIB: 1024 ** 4 };
  return Math.round(Number(m[1]) * (units[m[2]!.toUpperCase()] ?? 1));
}

/** Regels van `docker logs --timestamps`: "2026-12-17T18:05:01.123456789Z bericht". */
export function parseLogLines(text: string, stream?: LogLine['stream']): LogLine[] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.length)
    .map((line) => {
      const m = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\s(.*)$/.exec(line);
      if (!m) return { t: null, text: line, stream };
      // Compose zet "dienst-1  | " ervoor; dat laten we staan, het zegt van welke container het komt.
      return { t: Date.parse(m[1]!), text: m[2]!, stream };
    });
}

const mergeLogs = (a: LogLine[], b: LogLine[]) => [...a, ...b].sort((x, y) => (x.t ?? 0) - (y.t ?? 0));

/** Echte Docker-opdrachten. Alle argumenten gaan als lijst mee, nooit via een shell. */
export class DockerRuntime implements Runtime {
  readonly source = 'linux' as const;
  private stats = new Map<string, { cpu: number | null; memory: number | null; limit: number | null }>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly config: HostingConfig) {}

  /** docker stats duurt een paar seconden; daarom op de achtergrond bijhouden. */
  startStats() {
    const tick = async () => {
      try {
        const { stdout } = await run('docker', ['stats', '--no-stream', '--format', '{{json .}}'], { timeout: 20_000, maxBuffer: 8 * 1024 * 1024 });
        const next = new Map<string, { cpu: number | null; memory: number | null; limit: number | null }>();
        for (const line of stdout.split('\n').filter(Boolean)) {
          const s = JSON.parse(line) as { Name: string; CPUPerc: string; MemUsage: string };
          const [used, limit] = s.MemUsage.split('/').map((x) => parseSize(x));
          next.set(s.Name, { cpu: Number.parseFloat(s.CPUPerc) || 0, memory: used ?? null, limit: limit ?? null });
        }
        this.stats = next;
      } catch {
        // Docker niet bereikbaar: de lijst toont dan geen gebruik
      }
      this.timer = setTimeout(tick, 10_000);
    };
    void tick();
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
  }

  async containers(): Promise<ContainerInfo[]> {
    let stdout: string;
    try {
      ({ stdout } = await run('docker', ['ps', '-a', '--no-trunc', '--format', '{{json .}}'], { timeout: 15_000, maxBuffer: 8 * 1024 * 1024 }));
    } catch {
      throw new HostingError('Docker antwoordt niet op de server.', 503, 'docker_offline');
    }
    return stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const c = JSON.parse(line) as { ID: string; Names: string; Image: string; State: string; Status: string; Ports: string; Labels: string; CreatedAt: string };
        const project = /(?:^|,)com\.docker\.compose\.project=([^,]+)/.exec(c.Labels ?? '')?.[1] ?? null;
        const dir = /(?:^|,)com\.docker\.compose\.project\.working_dir=([^,]+)/.exec(c.Labels ?? '')?.[1] ?? null;
        const stat = this.stats.get(c.Names);
        return {
          id: c.ID.slice(0, 12),
          name: c.Names,
          image: c.Image,
          state: normalizeState(c.State),
          status: c.Status,
          ports: c.Ports ? [...new Set(c.Ports.split(', ').map((p) => p.replace(/^(0\.0\.0\.0|\[::\]):/, '')))] : [],
          cpu: stat?.cpu ?? null,
          memory: stat?.memory ?? null,
          memoryLimit: stat?.limit ?? null,
          project,
          dir,
          createdAt: Date.parse(c.CreatedAt.replace(/ [A-Z]+$/, '')) || 0,
        };
      });
  }

  async containerAction(name: string, action: ContainerAction) {
    await run('docker', [action, name], { timeout: 60_000 }).catch((e: { stderr?: string }) => {
      throw new HostingError(e.stderr?.trim() || `docker ${action} mislukte.`, 500, 'docker_failed');
    });
  }

  async containerLogs(name: string, opts: { since?: number; tail: number }): Promise<LogChunk> {
    const until = Date.now();
    const args = ['logs', '--timestamps', '--tail', String(opts.tail)];
    if (opts.since) args.push('--since', String(Math.floor(opts.since / 1000)));
    const { stdout, stderr } = await run('docker', [...args, name], { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 });
    return { lines: mergeLogs(parseLogLines(stdout, 'stdout'), parseLogLines(stderr, 'stderr')).filter((l) => !opts.since || (l.t ?? 0) > opts.since), until };
  }

  composeProject(dir: string) {
    return projectName(basename(dir));
  }

  compose(dir: string, command: ComposeCommand, log: Log) {
    const args = command === 'purge' ? ['compose', 'down', '--volumes', '--remove-orphans'] : ['compose', command];
    if (command === 'up') args.push('-d', '--build', '--remove-orphans');
    return this.stream('docker', args, dir, log);
  }

  async composeLogs(dir: string, opts: { since?: number; tail: number }): Promise<LogChunk> {
    const until = Date.now();
    const args = ['compose', 'logs', '--timestamps', '--no-color', '--tail', String(opts.tail)];
    if (opts.since) args.push('--since', String(Math.floor(opts.since / 1000)));
    const { stdout } = await run('docker', args, { cwd: dir, timeout: 15_000, maxBuffer: 16 * 1024 * 1024 });
    // compose zet de tijd na "dienst  | "; haal die eruit voor de tijd van de regel
    const lines = stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line): LogLine => {
        const m = /^(.*?\|\s)(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\s(.*)$/.exec(line);
        return m ? { t: Date.parse(m[2]!), text: `${m[1]}${m[3]}` } : { t: null, text: line };
      });
    return { lines: lines.filter((l) => !opts.since || (l.t ?? 0) > opts.since).sort((a, b) => (a.t ?? 0) - (b.t ?? 0)), until };
  }

  build(dir: string, log: Log) {
    // Vaste opdracht zonder invoer van buiten: npm ci als er een lockfile is, anders npm install.
    const script = 'if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi && npm run build';
    const args = ['run', '--rm', '-v', `${dir}:/app`, '-w', '/app', '-e', 'CI=1', '-e', 'HOME=/tmp'];
    if (this.config.uid !== null && this.config.gid !== null) args.push('--user', `${this.config.uid}:${this.config.gid}`);
    args.push('node:22-alpine', 'sh', '-c', script);
    return this.stream('docker', args, dir, log);
  }

  async caddyMounts(): Promise<Mount[] | null> {
    try {
      const { stdout } = await run('docker', ['inspect', '-f', '{{json .Mounts}}', this.config.caddyContainer], { timeout: 10_000 });
      return (JSON.parse(stdout) as { Type: string; Source: string; Destination: string }[]).filter((m) => m.Type === 'bind').map((m) => ({ source: m.Source, target: m.Destination }));
    } catch {
      return null;
    }
  }

  async caddyConfig() {
    return run('docker', ['exec', this.config.caddyContainer, 'cat', this.config.caddyfile], { timeout: 10_000, maxBuffer: 4 * 1024 * 1024 }).then(
      (r) => r.stdout,
      () => null,
    );
  }

  async reloadCaddy(log: Log) {
    const { caddyContainer, caddyfile } = this.config;
    try {
      await run('docker', ['exec', caddyContainer, 'caddy', 'reload', '--config', caddyfile, '--adapter', 'caddyfile'], { timeout: 60_000 });
      log('Caddy heeft de nieuwe instellingen geladen.');
    } catch (e) {
      const msg = (e as { stderr?: string }).stderr?.trim().split('\n').pop();
      throw new HostingError(`Caddy kon de instellingen niet laden${msg ? `: ${msg}` : '.'}`, 500, 'caddy_failed');
    }
  }

  private stream(cmd: string, args: string[], cwd: string, log: Log) {
    return new Promise<void>((done, fail) => {
      const child = spawn(cmd, args, { cwd, env: { ...process.env, DOCKER_CLI_HINTS: 'false' } });
      child.stdout.on('data', (d: Buffer) => log(d.toString()));
      child.stderr.on('data', (d: Buffer) => log(d.toString()));
      child.on('error', (e) => fail(new HostingError(`${cmd} kon niet starten: ${e.message}`, 500, 'spawn_failed')));
      child.on('close', (code) => (code === 0 ? done() : fail(new HostingError(`${cmd} ${args[0]} ${args[1] ?? ''} stopte met code ${code}.`, 500, 'command_failed'))));
    });
  }
}
