import type { BlockedInfo, BlockedPacket, FirewallRule, FirewallRuleInput, FirewallStatus, Listener, NetworkInfo, PingResult, ScanResult, SpeedResult } from '@rawendos/shared';
import { HostingError } from '../hosting/files';
import { summarizeBlocked } from './parse';
import type { NetworkProvider } from './provider';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const around = (v: number, spread: number) => Math.round((v + (Math.random() - 0.5) * spread) * 10) / 10;

const toRule = (r: FirewallRuleInput): FirewallRule => {
  const to = `${r.port}${r.proto === 'any' ? '' : `/${r.proto}`}`;
  return { id: [r.action, 'in', to, r.from].join('|'), action: r.action, direction: 'in', port: r.port, proto: r.proto, to, from: r.from, comment: r.comment, ipv6: r.from === 'any' };
};

/** NAGEBOOTST thuisnetwerk om op een laptop te ontwikkelen. Er gaat niets echt het netwerk op. */
export class DemoNetwork implements NetworkProvider {
  private enabled = true;
  private readonly woken = new Set<string>();
  private rules: FirewallRule[] = [
    toRule({ action: 'allow', port: '22', proto: 'tcp', from: '192.168.0.0/24', comment: 'SSH thuis' }),
    toRule({ action: 'allow', port: '80', proto: 'tcp', from: 'any', comment: 'Websites' }),
    toRule({ action: 'allow', port: '443', proto: 'tcp', from: 'any', comment: 'Websites (https)' }),
    toRule({ action: 'deny', port: '3306', proto: 'tcp', from: 'any', comment: '' }),
  ];
  private readonly packets: BlockedPacket[] = Array.from({ length: 84 }, (_, i) => ({
    t: Date.now() - (84 - i) * 16 * 60_000,
    src: ['203.0.113.24', '198.51.100.7', '203.0.113.99', '192.0.2.45'][Math.floor(Math.random() ** 2 * 4)]!,
    port: [23, 22, 3389, 8080, 5900, 445][Math.floor(Math.random() ** 1.5 * 6)]!,
    proto: 'tcp',
    iface: 'enp3s0',
  }));

  async info(): Promise<NetworkInfo> {
    return { source: 'demo', publicIp: '203.0.113.10', localIp: '192.168.0.10', gateway: '192.168.0.1', iface: 'enp3s0', mac: '00:1b:21:aa:bb:cc', linkSpeed: 1000, dns: ['192.168.0.1'] };
  }

  async ping(): Promise<PingResult> {
    return { gateway: Math.max(0.2, around(0.6, 0.5)), internet: around(11, 5), loss: Math.random() < 0.04 ? 20 : 0 };
  }

  async speedtest(): Promise<SpeedResult> {
    await wait(4000);
    return { down: around(462, 60), up: around(38, 6), ping: around(12, 3) };
  }

  async scan(): Promise<ScanResult> {
    await wait(1500);
    const h = (n: number, mac: string, hostname: string | null, vendor: string | null) => ({ ip: `192.168.0.${n}`, mac, hostname, vendor });
    return {
      source: 'demo',
      subnet: '192.168.0.0/24',
      hosts: [
        h(1, '00:11:22:00:00:01', 'modem', 'Technicolor'),
        h(10, '00:1b:21:aa:bb:cc', 'thuisserver', 'Intel'),
        h(21, '00:11:22:00:00:21', 'laptop', 'Intel'),
        h(34, 'da:a1:19:00:00:34', 'iPhone', null),
        h(35, '00:11:22:00:00:35', null, 'Samsung'),
        h(40, '00:11:22:00:00:40', 'shellyplug-s', 'Shelly'),
        h(50, '00:11:22:00:00:50', 'BRW00112200', 'Brother'),
        ...[...this.woken].map((mac, i) => h(80 + i, mac, null, null)),
      ],
    };
  }

  /** In de demo "start" het toestel echt op: de volgende scan ziet het. */
  async wake(mac: string) {
    this.woken.add(mac);
  }

  async listeners(): Promise<Listener[]> {
    const l = (port: number, process: string, container: string | null = null, localOnly = false, proto: 'tcp' | 'udp' = 'tcp'): Listener => ({
      proto,
      port,
      addresses: [localOnly ? '127.0.0.1' : '0.0.0.0'],
      localOnly,
      process,
      container,
    });
    return [
      l(22, 'sshd'),
      l(53, 'systemd-resolve', null, true, 'udp'),
      l(80, 'docker-proxy', 'caddy'),
      l(443, 'docker-proxy', 'caddy'),
      l(4000, 'node', null, true),
      l(4100, 'node', null, true),
      l(8096, 'docker-proxy', 'jellyfin'),
      l(41641, 'tailscaled', null, false, 'udp'),
    ];
  }

  async firewall(): Promise<FirewallStatus> {
    return { source: 'demo', available: true, reason: null, enabled: this.enabled, defaultIn: 'deny', defaultOut: 'allow', rules: [...this.rules], sshPorts: [22] };
  }
  async setFirewall(enabled: boolean) {
    this.enabled = enabled;
    return this.firewall();
  }
  async addRule(input: FirewallRuleInput) {
    const rule = toRule(input);
    this.rules = [...this.rules.filter((r) => r.id !== rule.id), rule];
    return this.firewall();
  }
  async removeRule(id: string) {
    if (!this.rules.some((r) => r.id === id)) throw new HostingError('Deze regel bestaat niet (meer).', 404, 'rule_gone');
    this.rules = this.rules.filter((r) => r.id !== id);
    return this.firewall();
  }
  async blocked(): Promise<BlockedInfo> {
    const since = Date.now() - 24 * 3600_000;
    return summarizeBlocked(this.packets.filter((p) => p.t! > since), since, 'demo');
  }
  async readMeter() {
    return around(62, 14);
  }
}
