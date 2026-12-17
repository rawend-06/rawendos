import { describe, expect, it } from 'vitest';
import {
  cpuUsage,
  isVirtualInterface,
  isWholeDisk,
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
} from '../src/linux/parse';

describe('/proc/stat', () => {
  const a = 'cpu  100 0 100 800 0 0 0 0 0 0\ncpu0 50 0 50 400 0 0 0 0 0 0\ncpu1 50 0 50 400 0 0 0 0 0 0\nintr 123\n';
  const b = 'cpu  200 0 200 1400 0 0 0 0 0 0\ncpu0 150 0 50 400 0 0 0 0 0 0\ncpu1 50 0 150 900 0 0 0 0 0 0\n';

  it('leest totaal en kernen', () => {
    const times = parseProcStat(a);
    expect(times).toHaveLength(3);
    expect(times[0]).toEqual({ idle: 800, total: 1000 });
  });

  it('berekent gebruik tussen twee metingen', () => {
    const [prev, next] = [parseProcStat(a), parseProcStat(b)];
    expect(cpuUsage(prev[0], next[0])).toBe(25);
    expect(cpuUsage(prev[1], next[1])).toBe(100);
    expect(cpuUsage(prev[2], next[2])).toBeCloseTo(16.67, 1);
    expect(cpuUsage(undefined, next[0])).toBe(0);
  });
});

describe('/proc/meminfo', () => {
  it('gebruikt MemAvailable', () => {
    const m = parseMeminfo('MemTotal:       16000000 kB\nMemFree:  1000000 kB\nMemAvailable:   6000000 kB\nSwapTotal: 2000000 kB\nSwapFree: 1500000 kB\n');
    expect(m.total).toBe(16000000 * 1024);
    expect(m.used).toBe(10000000 * 1024);
    expect(m.swapUsed).toBe(500000 * 1024);
  });

  it('valt terug op free + cache bij oude kernels', () => {
    const m = parseMeminfo('MemTotal: 1000 kB\nMemFree: 200 kB\nBuffers: 100 kB\nCached: 300 kB\n');
    expect(m.available).toBe(600 * 1024);
  });
});

describe('kleine bestanden', () => {
  it('loadavg en uptime', () => {
    expect(parseLoadavg('0.52 0.38 0.30 2/812 12345\n')).toEqual([0.52, 0.38, 0.3]);
    expect(parseUptime('532001.12 4000000.00\n')).toBe(532001.12);
  });
});

describe('/proc/net/dev', () => {
  const text = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo:  1000      10    0    0    0     0          0         0     1000      10    0    0    0     0       0          0
enp3s0: 5000000   4000    0    0    0     0          0        12  2000000    3000    0    0    0     0       0          0
docker0: 300 3 0 0 0 0 0 0 400 4 0 0 0 0 0 0`;

  it('leest ontvangen en verzonden bytes', () => {
    expect(parseNetDev(text)).toEqual([
      { name: 'lo', rx: 1000, tx: 1000 },
      { name: 'enp3s0', rx: 5000000, tx: 2000000 },
      { name: 'docker0', rx: 300, tx: 400 },
    ]);
  });

  it('herkent virtuele netwerkkaarten', () => {
    expect(['lo', 'docker0', 'veth12ab', 'br-1234', 'tailscale0', 'wg0'].every(isVirtualInterface)).toBe(true);
    expect(['enp3s0', 'eth0', 'wlan0', 'eno1'].some(isVirtualInterface)).toBe(false);
  });
});

describe('/proc/diskstats', () => {
  it('telt alleen hele schijven', () => {
    const text = `   8       0 sda 100 0 2000 0 50 0 4000 0 0 0 0
   8       1 sda1 90 0 1800 0 40 0 3000 0 0 0 0
 259       0 nvme0n1 10 0 100 0 5 0 200 0 0 0 0
 259       1 nvme0n1p1 10 0 100 0 5 0 200 0 0 0 0
   7       0 loop0 1 0 8 0 0 0 0 0 0 0 0`;
    expect(parseDiskstats(text)).toEqual([
      { name: 'sda', readBytes: 2000 * 512, writeBytes: 4000 * 512 },
      { name: 'nvme0n1', readBytes: 100 * 512, writeBytes: 200 * 512 },
    ]);
    expect(isWholeDisk('mmcblk0')).toBe(true);
    expect(isWholeDisk('mmcblk0p1')).toBe(false);
  });
});

describe('/proc/mounts', () => {
  it('houdt echte bestandssystemen over, zonder dubbels', () => {
    const text = `sysfs /sys sysfs rw 0 0
/dev/nvme0n1p2 / ext4 rw,relatime 0 0
/dev/nvme0n1p1 /boot/efi vfat rw 0 0
/dev/sda1 /mnt/mijn\\040schijf ext4 rw 0 0
/dev/sda1 /var/lib/docker/volumes ext4 rw 0 0
/dev/loop3 /snap/core/123 squashfs ro 0 0
tmpfs /run tmpfs rw 0 0`;
    expect(parseMounts(text)).toEqual([
      { device: '/dev/nvme0n1p2', mount: '/', type: 'ext4' },
      { device: '/dev/sda1', mount: '/mnt/mijn schijf', type: 'ext4' },
    ]);
  });
});

describe('temperatuur', () => {
  it('kiest de package-sensor van de processor', () => {
    expect(
      pickCpuTemp([
        { chip: 'nvme', label: 'Composite', celsius: 40 },
        { chip: 'coretemp', label: 'Core 0', celsius: 50 },
        { chip: 'coretemp', label: 'Package id 0', celsius: 52 },
      ]),
    ).toBe(52);
  });

  it('neemt anders de warmste kern, of null zonder processorsensor', () => {
    expect(pickCpuTemp([{ chip: 'k10temp', label: '', celsius: 61 }, { chip: 'k10temp', label: 'x', celsius: 58 }])).toBe(61);
    expect(pickCpuTemp([{ chip: 'nvme', label: 'Composite', celsius: 40 }])).toBeNull();
  });
});

describe('processen', () => {
  it('leest stat met spaties en haakjes in de naam', () => {
    const text = '1234 (Web Content (x)) S 1 1234 1234 0 -1 4194560 100 0 0 0 250 50 0 0 20 0 10 0 9000 100000 2500 18446744073709551615';
    expect(parsePidStat(text)).toEqual({ pid: 1234, name: 'Web Content (x)', state: 'S', ticks: 300, rssPages: 2500 });
  });

  it('zet uid om naar gebruikersnaam', () => {
    const users = parsePasswd('root:x:0:0:root:/root:/bin/bash\njan:x:1000:1000::/home/jan:/bin/bash\n');
    expect(users.get(1000)).toBe('jan');
    expect(parseStatusUid('Name:\tbash\nUid:\t1000\t1000\t1000\t1000\n')).toBe(1000);
  });
});
