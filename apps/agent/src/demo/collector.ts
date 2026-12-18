import type { BlockDevice, MetricsSnapshot, ProcessInfo, ProcessList, SystemInfo } from '@rawendos/shared';
import { SAMPLE_INTERVAL, type Collector } from '../collector';
import { clamp, round } from '../linux/parse';

/**
 * NAGEBOOTSTE GEGEVENS, alleen om te ontwikkelen op een laptop zonder Linux.
 * Alles wat hieruit komt heeft `source: 'demo'` en wordt in de app zo gemarkeerd.
 */

const GB = 1024 ** 3;
const TB = 1024 ** 4;
const CORES = 8;

/** Rustige willekeurige beweging rond een doel, met af en toe een piek. */
class Drift {
  constructor(
    private value: number,
    private readonly target: number,
    private readonly spread: number,
    private readonly min: number,
    private readonly max: number,
  ) {}
  next() {
    const pull = (this.target - this.value) * 0.08;
    const noise = (Math.random() - 0.5) * this.spread;
    const spike = Math.random() < 0.03 ? this.spread * 3 * Math.random() : 0;
    this.value = clamp(this.value + pull + noise + spike, this.min, this.max);
    return this.value;
  }
}

export class DemoCollector implements Collector {
  private timer: NodeJS.Timeout | null = null;
  private latest: MetricsSnapshot | null = null;
  private readonly started = Date.now() - 6 * 24 * 3600 * 1000;
  private cpu = new Drift(18, 18, 9, 2, 98);
  private cores = Array.from({ length: CORES }, () => new Drift(15, 15, 16, 0, 100));
  private mem = new Drift(9.2 * GB, 9.2 * GB, 0.25 * GB, 6 * GB, 14 * GB);
  private temp = new Drift(47, 47, 2.2, 38, 85);
  private rx = new Drift(1.8e6, 1.2e6, 1.4e6, 2e4, 9e7);
  private tx = new Drift(4e5, 3e5, 4e5, 1e4, 4e7);
  private read = new Drift(2e6, 1.5e6, 2.4e6, 0, 2e8);
  private write = new Drift(3e6, 2e6, 3e6, 0, 2e8);
  private rxTotal = 812 * GB;
  private txTotal = 143 * GB;

  async start() {
    this.tick();
    this.timer = setInterval(() => this.tick(), SAMPLE_INTERVAL);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  snapshot() {
    return this.latest;
  }

  private tick() {
    const cores = this.cores.map((c) => round(c.next()));
    const usage = round(this.cpu.next() * 0.6 + (cores.reduce((a, b) => a + b, 0) / CORES) * 0.4);
    const rx = this.rx.next();
    const tx = this.tx.next();
    this.rxTotal += rx * 2;
    this.txTotal += tx * 2;
    const used = this.mem.next();
    const cpuTemp = round(this.temp.next() + usage * 0.12);

    this.latest = {
      source: 'demo',
      time: Date.now(),
      uptime: (Date.now() - this.started) / 1000,
      cpu: { usage, cores, load: [round(usage / 25, 2), round(usage / 28, 2), round(usage / 30, 2)] },
      memory: { total: 16 * GB, used, available: 16 * GB - used, swapTotal: 4 * GB, swapUsed: 0.3 * GB },
      cpuTemp,
      temperatures: [
        { label: 'coretemp Package id 0', celsius: cpuTemp },
        { label: 'nvme Composite', celsius: round(cpuTemp - 8) },
        { label: 'drivetemp sda', celsius: 34 },
      ],
      network: {
        rxPerSec: rx,
        txPerSec: tx,
        interfaces: [
          { name: 'enp3s0', rxPerSec: rx, txPerSec: tx, rxTotal: this.rxTotal, txTotal: this.txTotal },
          { name: 'docker0', rxPerSec: rx * 0.1, txPerSec: tx * 0.1, rxTotal: 20 * GB, txTotal: 18 * GB, virtual: true },
        ],
      },
      disk: { readPerSec: this.read.next(), writePerSec: this.write.next() },
      filesystems: [
        { mount: '/', device: '/dev/nvme0n1p2', type: 'ext4', size: 468 * GB, used: 187 * GB, free: 257 * GB },
        { mount: '/mnt/nas', device: '/dev/sda1', type: 'ext4', size: 3.6 * TB, used: 3.31 * TB, free: 0.29 * TB },
      ],
    };
  }

  async system(): Promise<SystemInfo> {
    return {
      source: 'demo',
      hostname: 'thuisserver',
      os: 'Ubuntu 24.04.1 LTS',
      kernel: '6.8.0-49-generic',
      arch: 'x64',
      cpuModel: 'Intel(R) Core(TM) i5-10400 CPU @ 2.90GHz',
      cpuCores: 6,
      cpuThreads: CORES,
      memoryTotal: 16 * GB,
      bootTime: this.started,
      networkCards: [
        { name: 'enp3s0', mac: '00:1b:21:aa:bb:cc', addresses: ['192.168.0.10/24', 'fe80::21b:21ff:feaa:bbcc/64'], speed: 1000, up: true, virtual: false },
        { name: 'tailscale0', mac: null, addresses: ['100.101.102.103/32'], speed: null, up: true, virtual: true },
        { name: 'docker0', mac: '02:42:ac:11:00:01', addresses: ['172.17.0.1/16'], speed: null, up: true, virtual: true },
      ],
    };
  }

  async disks(): Promise<BlockDevice[]> {
    const part = (p: Partial<BlockDevice> & Pick<BlockDevice, 'name' | 'size'>): BlockDevice => ({
      path: `/dev/${p.name}`,
      kind: 'part',
      model: null,
      media: 'unknown',
      transport: null,
      fsType: null,
      mount: null,
      used: null,
      free: null,
      unallocated: null,
      children: [],
      ...p,
    });
    return [
      {
        ...part({ name: 'nvme0n1', size: 500 * GB }),
        kind: 'disk',
        model: 'Samsung SSD 980 500GB',
        media: 'ssd',
        transport: 'nvme',
        unallocated: 500 * GB - 1 * GB - 476 * GB,
        children: [
          part({ name: 'nvme0n1p1', size: 1 * GB, media: 'ssd', fsType: 'vfat', mount: '/boot/efi' }),
          part({ name: 'nvme0n1p2', size: 476 * GB, media: 'ssd', fsType: 'ext4', mount: '/', used: 187 * GB, free: 257 * GB }),
        ],
      },
      {
        ...part({ name: 'sda', size: 4 * TB }),
        kind: 'disk',
        model: 'WDC WD40EFZX (NAS)',
        media: 'hdd',
        transport: 'sata',
        unallocated: 0,
        children: [part({ name: 'sda1', size: 4 * TB, media: 'hdd', fsType: 'ext4', mount: '/mnt/nas', used: 3.31 * TB, free: 0.29 * TB })],
      },
    ];
  }

  async processes(): Promise<ProcessList> {
    const base: [string, string, string, number, number][] = [
      ['node', 'node /app/server.js', 'jan', 4, 180e6],
      ['caddy', 'caddy run --config /etc/caddy/Caddyfile', 'root', 1.2, 48e6],
      ['dockerd', '/usr/bin/dockerd -H fd://', 'root', 2.1, 95e6],
      ['containerd', '/usr/bin/containerd', 'root', 0.8, 52e6],
      ['postgres', 'postgres: checkpointer', 'postgres', 0.4, 140e6],
      ['jellyfin', '/usr/lib/jellyfin/bin/jellyfin', 'jellyfin', 6.5, 620e6],
      ['sshd', 'sshd: /usr/sbin/sshd -D', 'root', 0, 8e6],
      ['systemd', '/sbin/init', 'root', 0.1, 12e6],
      ['tailscaled', '/usr/sbin/tailscaled', 'root', 0.3, 38e6],
      ['cron', '/usr/sbin/cron -f', 'root', 0, 3e6],
      ['nginx', 'nginx: worker process', 'www-data', 0.2, 14e6],
      ['python3', 'python3 /opt/duckdns/update.py', 'jan', 0, 22e6],
    ];
    const processes: ProcessInfo[] = base.map(([name, command, user, cpu, memory], i) => ({
      pid: 100 + i * 137,
      name,
      command,
      user,
      cpu: round(Math.max(0, cpu + (Math.random() - 0.5) * cpu)),
      memory: memory * (0.95 + Math.random() * 0.1),
      state: 'S',
    }));
    return { source: 'demo', time: Date.now(), total: 214, processes: processes.sort((a, b) => b.cpu - a.cpu) };
  }
}
