import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { statfs } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { BlockDevice, FilesystemUsage, MetricsSnapshot, NetworkCard, ProcessInfo, ProcessList, SystemInfo } from '@rawendos/shared';
import { SAMPLE_INTERVAL, type Collector } from '../collector';
import {
  cpuUsage,
  isVirtualInterface,
  lsblkMount,
  lsblkRotational,
  parseDiskstats,
  parseLoadavg,
  parseMeminfo,
  parseMounts,
  parseNetDev,
  parsePasswd,
  parsePidStat,
  parseProcStat,
  parseStatusUid,
  parseUptime,
  pickCpuTemp,
  round,
  type CpuTimes,
  type DiskCounters,
  type HwmonReading,
  type LsblkDevice,
  type NetCounters,
} from './parse';

const run = promisify(execFile);

/** Leest de echte server uit. `root` laat toe om /proc en /sys van een andere map te lezen (bv. in een container). */
export class LinuxCollector implements Collector {
  private timer: NodeJS.Timeout | null = null;
  private latest: MetricsSnapshot | null = null;
  private prev: { time: number; cpu: CpuTimes[]; net: NetCounters[]; disk: DiskCounters[] } | null = null;
  private lastProcSample: { time: number; ticks: Map<number, number> } | null = null;
  private users: Map<number, string> | null = null;
  private readonly pageSize = 4096;
  private readonly clockTicks = 100;

  constructor(private readonly root = '/') {}

  private p(...parts: string[]) {
    return path.join(this.root, ...parts);
  }

  private read(...parts: string[]) {
    return fs.readFile(this.p(...parts), 'utf8');
  }

  async start() {
    await this.sample();
    this.timer = setInterval(() => void this.sample().catch((e) => console.error('[agent] meten mislukt:', e)), SAMPLE_INTERVAL);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  snapshot() {
    return this.latest;
  }

  private async sample() {
    const now = Date.now();
    const [stat, meminfo, loadavg, uptime, netdev, diskstats, mounts, temps] = await Promise.all([
      this.read('proc/stat'),
      this.read('proc/meminfo'),
      this.read('proc/loadavg'),
      this.read('proc/uptime'),
      this.read('proc/net/dev'),
      this.read('proc/diskstats').catch(() => ''),
      this.read('proc/mounts'),
      this.readTemperatures(),
    ]);

    const cpu = parseProcStat(stat);
    const net = parseNetDev(netdev);
    const disk = parseDiskstats(diskstats);
    const prev = this.prev;
    const seconds = prev ? (now - prev.time) / 1000 : 0;
    const rate = (a: number, b: number) => (seconds > 0 ? Math.max(0, (a - b) / seconds) : 0);

    const interfaces = net.map((n) => {
      const before = prev?.net.find((p) => p.name === n.name);
      return {
        name: n.name,
        rxPerSec: before ? rate(n.rx, before.rx) : 0,
        txPerSec: before ? rate(n.tx, before.tx) : 0,
        rxTotal: n.rx,
        txTotal: n.tx,
        virtual: isVirtualInterface(n.name),
      };
    });
    const physical = interfaces.filter((i) => !isVirtualInterface(i.name));

    let readPerSec = 0;
    let writePerSec = 0;
    for (const d of disk) {
      const before = prev?.disk.find((p) => p.name === d.name);
      if (!before) continue;
      readPerSec += rate(d.readBytes, before.readBytes);
      writePerSec += rate(d.writeBytes, before.writeBytes);
    }

    this.prev = { time: now, cpu, net, disk };

    this.latest = {
      source: 'linux',
      time: now,
      uptime: parseUptime(uptime),
      cpu: {
        usage: round(cpuUsage(prev?.cpu[0], cpu[0])),
        cores: cpu.slice(1).map((c, i) => round(cpuUsage(prev?.cpu[i + 1], c))),
        load: parseLoadavg(loadavg),
      },
      memory: parseMeminfo(meminfo),
      cpuTemp: pickCpuTemp(temps),
      temperatures: temps.map((t) => ({ label: `${t.chip} ${t.label}`.trim(), celsius: t.celsius })),
      network: {
        rxPerSec: physical.reduce((s, i) => s + i.rxPerSec, 0),
        txPerSec: physical.reduce((s, i) => s + i.txPerSec, 0),
        interfaces,
      },
      disk: { readPerSec, writePerSec },
      filesystems: await this.filesystems(mounts),
    };
  }

  private async readTemperatures(): Promise<HwmonReading[]> {
    const readings: HwmonReading[] = [];
    const base = this.p('sys/class/hwmon');
    const dirs = await fs.readdir(base).catch(() => [] as string[]);
    for (const dir of dirs) {
      const chip = (await fs.readFile(path.join(base, dir, 'name'), 'utf8').catch(() => dir)).trim();
      const files = await fs.readdir(path.join(base, dir)).catch(() => [] as string[]);
      for (const file of files.filter((f) => /^temp\d+_input$/.test(f))) {
        const raw = Number(await fs.readFile(path.join(base, dir, file), 'utf8').catch(() => 'NaN'));
        if (!Number.isFinite(raw) || raw <= 0) continue;
        const label = (await fs.readFile(path.join(base, dir, file.replace('_input', '_label')), 'utf8').catch(() => '')).trim();
        readings.push({ chip, label, celsius: round(raw / 1000) });
      }
    }
    if (readings.length === 0) {
      // Bv. Raspberry Pi: alleen thermal zones.
      const zones = await fs.readdir(this.p('sys/class/thermal')).catch(() => [] as string[]);
      for (const zone of zones.filter((z) => z.startsWith('thermal_zone'))) {
        const raw = Number(await this.read('sys/class/thermal', zone, 'temp').catch(() => 'NaN'));
        const type = (await this.read('sys/class/thermal', zone, 'type').catch(() => zone)).trim();
        if (Number.isFinite(raw) && raw > 0) readings.push({ chip: type, label: '', celsius: round(raw / 1000) });
      }
    }
    return readings;
  }

  private async filesystems(mountsText: string): Promise<FilesystemUsage[]> {
    const result: FilesystemUsage[] = [];
    for (const m of parseMounts(mountsText)) {
      try {
        const s = await statfs(this.root === '/' ? m.mount : this.p(m.mount));
        const size = s.blocks * s.bsize;
        const free = s.bavail * s.bsize;
        if (size <= 0) continue;
        result.push({ mount: m.mount, device: m.device, type: m.type, size, free, used: size - s.bfree * s.bsize });
      } catch {
        /* bv. netwerkschijf die niet antwoordt */
      }
    }
    return result;
  }

  // ---------------------------------------------------------------- systeeminfo

  async system(): Promise<SystemInfo> {
    const osRelease = await this.read('etc/os-release').catch(() => '');
    const pretty = osRelease.match(/^PRETTY_NAME="?([^"\n]+)"?/m)?.[1] ?? `${os.type()} ${os.release()}`;
    const cpuinfo = await this.read('proc/cpuinfo').catch(() => '');
    const coreIds = new Set(cpuinfo.match(/^core id\s*:\s*\d+/gm) ?? []);
    const physicalIds = new Set(cpuinfo.match(/^physical id\s*:\s*\d+/gm) ?? []);
    const threads = os.cpus().length;
    const cores = coreIds.size ? coreIds.size * Math.max(1, physicalIds.size) : threads;
    const uptime = parseUptime(await this.read('proc/uptime'));

    return {
      source: 'linux',
      hostname: (await this.read('etc/hostname').catch(() => os.hostname())).trim() || os.hostname(),
      os: pretty,
      kernel: os.release(),
      arch: os.arch(),
      cpuModel: os.cpus()[0]?.model.trim() ?? 'Onbekend',
      cpuCores: cores,
      cpuThreads: threads,
      memoryTotal: os.totalmem(),
      bootTime: Date.now() - uptime * 1000,
      networkCards: await this.networkCards(),
    };
  }

  private async networkCards(): Promise<NetworkCard[]> {
    const ifaces = os.networkInterfaces();
    const names = await fs.readdir(this.p('sys/class/net')).catch(() => Object.keys(ifaces));
    const cards: NetworkCard[] = [];
    for (const name of names) {
      const addrs = ifaces[name] ?? [];
      const speedRaw = Number(await this.read('sys/class/net', name, 'speed').catch(() => 'NaN'));
      const state = (await this.read('sys/class/net', name, 'operstate').catch(() => 'unknown')).trim();
      const mac = addrs.find((a) => a.mac && a.mac !== '00:00:00:00:00:00')?.mac ?? null;
      cards.push({
        name,
        mac,
        addresses: addrs.map((a) => `${a.address}/${a.cidr?.split('/')[1] ?? ''}`.replace(/\/$/, '')),
        speed: Number.isFinite(speedRaw) && speedRaw > 0 ? speedRaw : null,
        up: state === 'up' || (state === 'unknown' && addrs.length > 0),
        virtual: isVirtualInterface(name),
      });
    }
    return cards.sort((a, b) => Number(a.virtual) - Number(b.virtual) || a.name.localeCompare(b.name));
  }

  // ---------------------------------------------------------------- schijven

  async disks(): Promise<BlockDevice[]> {
    const { stdout } = await run('lsblk', ['-J', '-b', '-o', 'NAME,PATH,TYPE,SIZE,ROTA,MOUNTPOINT,FSTYPE,MODEL,TRAN'], { timeout: 5000 });
    const parsed = JSON.parse(stdout) as { blockdevices: LsblkDevice[] };
    const usage = new Map((this.latest?.filesystems ?? []).map((f) => [f.mount, f]));

    const convert = (d: LsblkDevice, parentRotational?: boolean): BlockDevice => {
      const rotational = d.rota === undefined || d.rota === null ? parentRotational : lsblkRotational(d.rota);
      const mount = lsblkMount(d);
      const fs = mount ? usage.get(mount) : undefined;
      const children = (d.children ?? []).map((c) => convert(c, rotational));
      const size = Number(d.size) || 0;
      const kind = d.type === 'disk' ? 'disk' : d.type === 'part' ? 'part' : 'other';
      return {
        name: d.name,
        path: d.path ?? `/dev/${d.name}`,
        kind,
        size,
        model: d.model?.trim() || null,
        media: d.tran === 'nvme' || rotational === false ? 'ssd' : rotational ? 'hdd' : 'unknown',
        transport: d.tran ?? null,
        fsType: d.fstype ?? null,
        mount,
        used: fs?.used ?? null,
        free: fs?.free ?? null,
        unallocated: kind === 'disk' ? Math.max(0, size - children.reduce((s, c) => s + c.size, 0)) : null,
        children,
      };
    };

    // loop- en ram-toestellen (snaps, zram) zijn geen echte schijven.
    return parsed.blockdevices.filter((d) => !['loop', 'ram', 'zram'].some((p) => d.name.startsWith(p))).map((d) => convert(d));
  }

  // ---------------------------------------------------------------- processen

  async processes(): Promise<ProcessList> {
    // Zonder recente meting: twee keer meten om het processorgebruik te berekenen.
    if (!this.lastProcSample || Date.now() - this.lastProcSample.time > 10_000) {
      await this.readProcesses();
      await new Promise((r) => setTimeout(r, 500));
    }
    const list = await this.readProcesses();
    return { source: 'linux', time: Date.now(), total: list.length, processes: list.sort((a, b) => b.cpu - a.cpu || b.memory - a.memory).slice(0, 300) };
  }

  private async readProcesses(): Promise<ProcessInfo[]> {
    this.users ??= parsePasswd(await this.read('etc/passwd').catch(() => ''));
    const now = Date.now();
    const pids = (await fs.readdir(this.p('proc'))).filter((d) => /^\d+$/.test(d));
    const prev = this.lastProcSample;
    const seconds = prev ? (now - prev.time) / 1000 : 0;
    const ticks = new Map<number, number>();
    const result: ProcessInfo[] = [];

    await Promise.all(
      pids.map(async (pid) => {
        try {
          const [statText, statusText, cmdline] = await Promise.all([
            this.read('proc', pid, 'stat'),
            this.read('proc', pid, 'status'),
            this.read('proc', pid, 'cmdline').catch(() => ''),
          ]);
          const stat = parsePidStat(statText);
          if (!stat) return;
          ticks.set(stat.pid, stat.ticks);
          const before = prev?.ticks.get(stat.pid);
          const cpu = before !== undefined && seconds > 0 ? ((stat.ticks - before) / this.clockTicks / seconds) * 100 : 0;
          const uid = parseStatusUid(statusText);
          result.push({
            pid: stat.pid,
            name: stat.name,
            command: cmdline.replace(/\0/g, ' ').trim() || `[${stat.name}]`,
            user: this.users?.get(uid) ?? String(uid),
            cpu: round(Math.max(0, cpu)),
            memory: stat.rssPages * this.pageSize,
            state: stat.state,
          });
        } catch {
          /* proces is net gestopt */
        }
      }),
    );

    this.lastProcSample = { time: now, ticks };
    return result;
  }
}
