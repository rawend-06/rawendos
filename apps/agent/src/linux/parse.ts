/**
 * Pure functies die de tekst van Linux-bestanden (/proc, /sys) omzetten naar getallen.
 * Geen bestandstoegang hier, zodat alles met voorbeeldtekst te testen is.
 */

// ---------------------------------------------------------------- /proc/stat

export interface CpuTimes {
  idle: number;
  total: number;
}

/** Geeft [totaal, kern0, kern1, ...] terug. */
export function parseProcStat(text: string): CpuTimes[] {
  const result: CpuTimes[] = [];
  for (const line of text.split('\n')) {
    if (!/^cpu\d*\s/.test(line)) continue;
    const values = line.trim().split(/\s+/).slice(1).map(Number);
    // user nice system idle iowait irq softirq steal (guest telt al mee in user)
    const [user = 0, nice = 0, system = 0, idle = 0, iowait = 0, irq = 0, softirq = 0, steal = 0] = values;
    result.push({ idle: idle + iowait, total: user + nice + system + idle + iowait + irq + softirq + steal });
  }
  return result;
}

/** Gebruik in procent tussen twee metingen. */
export function cpuUsage(prev: CpuTimes | undefined, next: CpuTimes | undefined): number {
  if (!prev || !next) return 0;
  const total = next.total - prev.total;
  const idle = next.idle - prev.idle;
  if (total <= 0) return 0;
  return clamp(((total - idle) / total) * 100, 0, 100);
}

// ---------------------------------------------------------------- /proc/meminfo

export function parseMeminfo(text: string) {
  const kb = (key: string) => {
    const match = text.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'));
    return match ? Number(match[1]) * 1024 : 0;
  };
  const total = kb('MemTotal');
  // MemAvailable bestaat sinds kernel 3.14; anders benaderen met free + cache.
  const available = text.includes('MemAvailable:') ? kb('MemAvailable') : kb('MemFree') + kb('Buffers') + kb('Cached');
  const swapTotal = kb('SwapTotal');
  return {
    total,
    available,
    used: Math.max(0, total - available),
    swapTotal,
    swapUsed: Math.max(0, swapTotal - kb('SwapFree')),
  };
}

// ---------------------------------------------------------------- /proc/loadavg, /proc/uptime

export function parseLoadavg(text: string): [number, number, number] {
  const [a = 0, b = 0, c = 0] = text.trim().split(/\s+/).slice(0, 3).map(Number);
  return [a, b, c];
}

export const parseUptime = (text: string) => Number(text.trim().split(/\s+/)[0]) || 0;

// ---------------------------------------------------------------- /proc/net/dev

export interface NetCounters {
  name: string;
  rx: number;
  tx: number;
}

export function parseNetDev(text: string): NetCounters[] {
  const result: NetCounters[] = [];
  for (const line of text.split('\n').slice(2)) {
    const match = line.match(/^\s*([^:\s]+):\s*(.*)$/);
    if (!match) continue;
    const fields = match[2]!.trim().split(/\s+/).map(Number);
    result.push({ name: match[1]!, rx: fields[0] ?? 0, tx: fields[8] ?? 0 });
  }
  return result;
}

/** Netwerkkaarten van Docker, bruggen, VPN-tunnels en loopback tellen niet mee in het totaal. */
export const isVirtualInterface = (name: string) =>
  name === 'lo' || /^(veth|docker|br-|virbr|vnet|cni|flannel|kube|tun|tap|wg|tailscale|zt)/.test(name);

// ---------------------------------------------------------------- /proc/diskstats

export interface DiskCounters {
  name: string;
  readBytes: number;
  writeBytes: number;
}

/** Alleen hele schijven (geen partities), zodat niets dubbel telt. */
export const isWholeDisk = (name: string) => /^(sd[a-z]+|hd[a-z]+|vd[a-z]+|xvd[a-z]+|nvme\d+n\d+|mmcblk\d+)$/.test(name);

export function parseDiskstats(text: string): DiskCounters[] {
  const result: DiskCounters[] = [];
  for (const line of text.split('\n')) {
    const f = line.trim().split(/\s+/);
    const name = f[2];
    if (!name || !isWholeDisk(name)) continue;
    // velden: 6 = sectoren gelezen, 10 = sectoren geschreven (sector = 512 bytes)
    result.push({ name, readBytes: Number(f[5]) * 512, writeBytes: Number(f[9]) * 512 });
  }
  return result;
}

// ---------------------------------------------------------------- /proc/mounts

export interface MountEntry {
  device: string;
  mount: string;
  type: string;
}

const REAL_FS = new Set(['ext2', 'ext3', 'ext4', 'xfs', 'btrfs', 'vfat', 'exfat', 'ntfs', 'ntfs3', 'fuseblk', 'zfs', 'f2fs', 'nfs', 'nfs4', 'cifs', 'smb3']);

/** Echte bestandssystemen, elk toestel maar één keer (bind-mounts en snaps eruit). */
export function parseMounts(text: string): MountEntry[] {
  const seen = new Set<string>();
  const result: MountEntry[] = [];
  for (const line of text.split('\n')) {
    const [device, rawMount, type] = line.split(' ');
    if (!device || !rawMount || !type || !REAL_FS.has(type)) continue;
    const mount = rawMount.replace(/\\040/g, ' ');
    if (mount.startsWith('/snap/') || mount.startsWith('/var/lib/docker') || mount.startsWith('/boot/efi')) continue;
    if (seen.has(device)) continue;
    seen.add(device);
    result.push({ device, mount, type });
  }
  return result;
}

// ---------------------------------------------------------------- temperaturen

export interface HwmonReading {
  chip: string;
  label: string;
  celsius: number;
}

const CPU_CHIPS = ['coretemp', 'k10temp', 'zenpower', 'cpu_thermal', 'cpu-thermal', 'soc_thermal', 'x86_pkg_temp'];

/** Kiest de processortemperatuur uit alle sensoren. */
export function pickCpuTemp(readings: HwmonReading[]): number | null {
  const cpu = readings.filter((r) => CPU_CHIPS.includes(r.chip));
  const preferred = cpu.find((r) => /package|tctl|tdie/i.test(r.label));
  if (preferred) return preferred.celsius;
  if (cpu.length) return Math.max(...cpu.map((r) => r.celsius));
  return null;
}

// ---------------------------------------------------------------- processen

export interface ProcStat {
  pid: number;
  name: string;
  state: string;
  /** user + system tijd in klokticks */
  ticks: number;
  rssPages: number;
}

/** Leest /proc/[pid]/stat; de naam staat tussen haakjes en kan spaties bevatten. */
export function parsePidStat(text: string): ProcStat | null {
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 0 || close < 0) return null;
  const pid = Number(text.slice(0, open).trim());
  const name = text.slice(open + 1, close);
  const rest = text.slice(close + 2).split(' ');
  // rest[0] = state (veld 3), utime = veld 14, stime = veld 15, rss = veld 24
  return {
    pid,
    name,
    state: rest[0] ?? '?',
    ticks: Number(rest[11]) + Number(rest[12]),
    rssPages: Number(rest[21]),
  };
}

export function parsePasswd(text: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const line of text.split('\n')) {
    const [name, , uid] = line.split(':');
    if (name && uid) map.set(Number(uid), name);
  }
  return map;
}

export const parseStatusUid = (text: string) => {
  const match = text.match(/^Uid:\s+(\d+)/m);
  return match ? Number(match[1]) : -1;
};

// ---------------------------------------------------------------- lsblk

export interface LsblkDevice {
  name: string;
  path?: string;
  type: string;
  size: number | string;
  rota?: boolean | string | null;
  mountpoint?: string | null;
  mountpoints?: (string | null)[];
  fstype?: string | null;
  model?: string | null;
  tran?: string | null;
  children?: LsblkDevice[];
}

export function lsblkMount(d: LsblkDevice): string | null {
  if (d.mountpoint) return d.mountpoint;
  return d.mountpoints?.find((m): m is string => !!m) ?? null;
}

export const lsblkRotational = (v: LsblkDevice['rota']) => v === true || v === '1' || v === 'true';

// ----------------------------------------------------------------

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export const round = (value: number, digits = 1) => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};
