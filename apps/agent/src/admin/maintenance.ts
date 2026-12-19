import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { HealthItem, HealthReport, LogChunk, LogLine, MaintenanceTask, MetricsSnapshot, PackageUpdate, UpdatesInfo } from '@rawendos/shared';
import { exists, HostingError } from '../hosting/files';
import type { Jobs, Log } from '../hosting/jobs';
import type { Runtime } from '../hosting/runtime';

const run = promisify(execFile);

/** "nginx/jammy-updates 1.24.0-2 amd64 [upgradable from: 1.24.0-1]" */
export function parseAptUpgradable(text: string): PackageUpdate[] {
  return text
    .split('\n')
    .map((line) => /^([^/\s]+)\/\S+\s+(\S+)\s+\S+(?:\s+\[upgradable from:\s*([^\]]+)\])?/.exec(line.trim()))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ name: m[1]!, to: m[2]!, from: m[3]?.trim() ?? null }));
}

/** journalctl -o short-iso: "2026-12-17T10:00:00+0100 host dienst[12]: bericht" */
export function parseJournal(text: string): LogLine[] {
  return text
    .split('\n')
    .filter((l) => l.trim() && !l.startsWith('-- '))
    .map((line) => {
      const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:[+-]\d{2}:?\d{2}|Z))\s+\S+\s+(.*)$/.exec(line);
      return m ? { t: Date.parse(m[1]!.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')), text: m[2]! } : { t: null, text: line };
    });
}

export interface Maintenance {
  health(snapshot: MetricsSnapshot | null): Promise<HealthReport>;
  updates(): Promise<UpdatesInfo>;
  logs(opts: { errorsOnly: boolean; since?: number; tail: number }): Promise<LogChunk>;
  start(task: MaintenanceTask): ReturnType<Jobs['start']>;
}

const pct = (used: number, size: number) => (size > 0 ? Math.round((used / size) * 100) : 0);

/** Wat voor iedere server geldt: schijven en geheugen uit de laatste meting. */
function baseChecks(s: MetricsSnapshot | null): HealthItem[] {
  if (!s) return [{ id: 'metrics', label: 'Metingen', status: 'unknown', detail: 'Nog geen meting van de server.' }];
  const full = s.filesystems.map((f) => ({ f, p: pct(f.used, f.size) })).sort((a, b) => b.p - a.p)[0];
  const mem = pct(s.memory.used, s.memory.total);
  return [
    {
      id: 'disk',
      label: 'Schijfruimte',
      status: !full ? 'unknown' : full.p >= 95 ? 'error' : full.p >= 85 ? 'warning' : 'ok',
      detail: full ? `Volste schijf ${full.f.mount}: ${full.p}% gebruikt.` : 'Geen schijven gevonden.',
    },
    { id: 'memory', label: 'Werkgeheugen', status: mem >= 95 ? 'error' : mem >= 85 ? 'warning' : 'ok', detail: `${mem}% in gebruik.` },
  ];
}

async function containerChecks(runtime: Runtime, caddyName: string): Promise<HealthItem[]> {
  try {
    const list = await runtime.containers();
    const caddy = list.find((c) => c.name === caddyName);
    const cloud = list.find((c) => /opencloud/i.test(c.name) || /opencloud/i.test(c.image));
    const broken = list.filter((c) => c.state === 'dead' || c.state === 'restarting');
    const items: HealthItem[] = [
      { id: 'docker', label: 'Docker', status: 'ok', detail: `${list.filter((c) => c.state === 'running').length} containers draaien.` },
      { id: 'caddy', label: 'Caddy (websites)', status: caddy?.state === 'running' ? 'ok' : 'error', detail: caddy ? caddy.status : `Geen container "${caddyName}" gevonden.` },
      {
        id: 'opencloud',
        label: 'OpenCloud',
        status: !cloud ? 'unknown' : cloud.state === 'running' ? 'ok' : 'error',
        detail: cloud ? `${cloud.name}: ${cloud.status}` : 'Niet geïnstalleerd op deze server.',
      },
    ];
    if (broken.length) items.push({ id: 'containers', label: 'Containers met problemen', status: 'warning', detail: broken.map((c) => c.name).join(', ') });
    return items;
  } catch {
    return [{ id: 'docker', label: 'Docker', status: 'error', detail: 'Docker antwoordt niet.' }];
  }
}

// ---------------------------------------------------------------- echte server

export class LinuxMaintenance implements Maintenance {
  constructor(
    private readonly jobs: Jobs,
    private readonly runtime: Runtime,
    private readonly caddyName: string,
  ) {}

  private async canSudo() {
    return run('sudo', ['-n', '-l', '/usr/bin/apt-get'], { timeout: 5000 }).then(
      () => true,
      () => false,
    );
  }

  async health(snapshot: MetricsSnapshot | null): Promise<HealthReport> {
    const items = [...baseChecks(snapshot), ...(await containerChecks(this.runtime, this.caddyName))];

    const failed = await run('systemctl', ['--failed', '--no-legend', '--plain'], { timeout: 8000 }).then(
      (r) => r.stdout.split('\n').filter((l) => l.trim()).map((l) => l.trim().split(/\s+/)[0]!),
      () => null,
    );
    items.push(
      failed === null
        ? { id: 'services', label: 'Systeemdiensten', status: 'unknown', detail: 'systemctl niet beschikbaar.' }
        : { id: 'services', label: 'Systeemdiensten', status: failed.length ? 'error' : 'ok', detail: failed.length ? `Mislukt: ${failed.join(', ')}` : 'Alle diensten draaien.' },
    );

    const updates = await this.updates().catch(() => null);
    if (updates) {
      items.push({ id: 'updates', label: 'Systeemupdates', status: updates.packages.length ? 'warning' : 'ok', detail: updates.packages.length ? `${updates.packages.length} ${updates.packages.length === 1 ? 'update staat' : 'updates staan'} klaar. Dat is normaal; installeer ze af en toe.` : 'Alles is bijgewerkt.' });
      if (updates.rebootRequired) items.push({ id: 'reboot', label: 'Herstart nodig', status: 'warning', detail: 'Na de laatste updates moet de server herstarten.' });
    }
    return { source: 'linux', checkedAt: Date.now(), items };
  }

  async updates(): Promise<UpdatesInfo> {
    const { stdout } = await run('apt', ['list', '--upgradable'], { timeout: 30_000, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, LANG: 'C' } }).catch(() => ({ stdout: '' }));
    return { source: 'linux', packages: parseAptUpgradable(stdout), rebootRequired: await exists('/var/run/reboot-required'), canInstall: await this.canSudo() };
  }

  async logs({ errorsOnly, since, tail }: { errorsOnly: boolean; since?: number; tail: number }): Promise<LogChunk> {
    const until = Date.now();
    const args = ['--no-pager', '-o', 'short-iso', '-n', String(tail)];
    if (errorsOnly) args.push('-p', 'err');
    if (since) args.push('--since', `@${Math.floor(since / 1000)}`);
    const { stdout } = await run('journalctl', args, { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 }).catch(() => {
      throw new HostingError('De systeemlogs konden niet gelezen worden (zit de agent in de groep systemd-journal?).', 500, 'journal_failed');
    });
    return { lines: parseJournal(stdout).filter((l) => !since || (l.t ?? 0) > since), until };
  }

  start(task: MaintenanceTask) {
    return this.jobs.start('action', 'system', async (log) => {
      const sudo = await this.canSudo();
      if (task === 'updates') {
        if (!sudo) throw new HostingError('De agent mag geen updates installeren. Zie de uitleg bij sudo in .env.example.', 403, 'no_sudo');
        log('Pakketlijsten ophalen…', 'step');
        await stream(['sudo', '-n', 'apt-get', 'update'], log);
        log('Updates installeren…', 'step');
        await stream(['sudo', '-n', 'apt-get', '-y', '-o', 'Dpkg::Options::=--force-confold', 'upgrade'], log);
        if (await exists('/var/run/reboot-required')) log('Herstart nodig om alles af te ronden.', 'step');
      } else if (task === 'cleanup') {
        log('Ongebruikte Docker-gegevens opruimen…', 'step');
        await stream(['docker', 'system', 'prune', '-f'], log);
        if (sudo) {
          log('Overbodige pakketten verwijderen…', 'step');
          await stream(['sudo', '-n', 'apt-get', '-y', 'autoremove'], log);
          await stream(['sudo', '-n', 'apt-get', 'clean'], log);
          log('Systeemlogs ouder dan 14 dagen opruimen…', 'step');
          await stream(['sudo', '-n', 'journalctl', '--vacuum-time=14d'], log);
        } else {
          log('Pakketten en systeemlogs overgeslagen: de agent heeft daar geen rechten voor.');
        }
      } else {
        if (!sudo) throw new HostingError('De agent mag de server niet herstarten. Zie de uitleg bij sudo in .env.example.', 403, 'no_sudo');
        log('De server herstart nu. RawendOS is zo dadelijk terug.', 'step');
        // Even wachten zodat dit verslag nog bij de app raakt.
        setTimeout(() => void stream(['sudo', '-n', 'systemctl', 'reboot'], () => {}).catch(() => {}), 3000);
      }
    });
  }
}

function stream(command: string[], log: Log) {
  return new Promise<void>((done, fail) => {
    const child = spawn(command[0]!, command.slice(1), { env: { ...process.env, LANG: 'C', DEBIAN_FRONTEND: 'noninteractive' } });
    child.stdout.on('data', (d: Buffer) => log(d.toString()));
    child.stderr.on('data', (d: Buffer) => log(d.toString()));
    child.on('error', (e) => fail(new HostingError(`${command[0]} kon niet starten: ${e.message}`, 500, 'spawn_failed')));
    child.on('close', (code) => (code === 0 ? done() : fail(new HostingError(`${command.slice(0, 3).join(' ')} stopte met code ${code}.`, 500, 'command_failed'))));
  });
}

// ---------------------------------------------------------------- demo

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class DemoMaintenance implements Maintenance {
  private pending: PackageUpdate[] = [
    { name: 'openssl', from: '3.0.13-0ubuntu3.4', to: '3.0.13-0ubuntu3.5' },
    { name: 'docker-ce', from: '5:27.3.1-1', to: '5:27.4.0-1' },
    { name: 'linux-image-generic', from: '6.8.0.48.48', to: '6.8.0.49.49' },
  ];
  private reboot = false;

  constructor(
    private readonly jobs: Jobs,
    private readonly runtime: Runtime,
    private readonly caddyName: string,
  ) {}

  async health(snapshot: MetricsSnapshot | null): Promise<HealthReport> {
    const items = [...baseChecks(snapshot), ...(await containerChecks(this.runtime, this.caddyName))];
    items.push({ id: 'services', label: 'Systeemdiensten', status: 'ok', detail: 'Alle diensten draaien.' });
    items.push({ id: 'updates', label: 'Systeemupdates', status: this.pending.length ? 'warning' : 'ok', detail: this.pending.length ? `${this.pending.length} ${this.pending.length === 1 ? 'update staat' : 'updates staan'} klaar. Dat is normaal; installeer ze af en toe.` : 'Alles is bijgewerkt.' });
    if (this.reboot) items.push({ id: 'reboot', label: 'Herstart nodig', status: 'warning', detail: 'Na de laatste updates moet de server herstarten.' });
    return { source: 'demo', checkedAt: Date.now(), items };
  }

  async updates(): Promise<UpdatesInfo> {
    return { source: 'demo', packages: this.pending, rebootRequired: this.reboot, canInstall: true };
  }

  async logs({ errorsOnly, since, tail }: { errorsOnly: boolean; since?: number; tail: number }): Promise<LogChunk> {
    const until = Date.now();
    const sample = [
      { text: 'systemd[1]: Started Daily apt download activities.', err: false },
      { text: 'kernel: [UFW BLOCK] IN=eth0 SRC=203.0.113.7 DST=192.168.1.10 PROTO=TCP DPT=22', err: false },
      { text: 'dockerd[812]: level=error msg="Handler for GET /containers/pihole/json returned error: No such container"', err: true },
      { text: 'sshd[2210]: Accepted publickey for jan from 192.168.1.20 port 53122', err: false },
      { text: 'smartd[640]: Device: /dev/sdb, SMART Usage Attribute: 194 Temperature_Celsius changed from 38 to 39', err: false },
      { text: 'systemd[1]: opencloud-backup.service: Failed with result \'exit-code\'.', err: true },
    ].filter((s) => !errorsOnly || s.err);
    const count = since ? (Math.random() < 0.3 ? 1 : 0) : Math.min(tail, 60);
    const lines: LogLine[] = Array.from({ length: count }, (_, i) => {
      const s = sample[Math.floor(Math.random() * sample.length)]!;
      return { t: since ? until - 500 : until - (count - i) * 95_000, text: `[demo] ${s.text}`, stream: s.err ? 'stderr' : 'stdout' };
    });
    return { lines, until };
  }

  start(task: MaintenanceTask) {
    return this.jobs.start('action', 'system', async (log) => {
      if (task === 'updates') {
        log('[demo] apt-get update', 'step');
        await wait(700);
        for (const p of this.pending) {
          log(`[demo] ${p.name} bijwerken naar ${p.to}`);
          await wait(400);
        }
        this.reboot = this.pending.some((p) => p.name.startsWith('linux-image'));
        this.pending = [];
        if (this.reboot) log('[demo] Herstart nodig om alles af te ronden.', 'step');
      } else if (task === 'cleanup') {
        log('[demo] docker system prune -f', 'step');
        await wait(600);
        log('[demo] Total reclaimed space: 1.2GB');
        log('[demo] apt-get autoremove: 0 pakketten verwijderd');
      } else {
        log('[demo] De server zou nu herstarten (nagebootst: er gebeurt niets).', 'step');
        this.reboot = false;
      }
    });
  }
}
