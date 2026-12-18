import { describe, expect, it } from 'vitest';
import { firewallRuleInputSchema, isPrivateHost, macSchema, ruleCovers } from '@rawendos/shared';
import {
  magicPacket,
  parseBlocked,
  parseDefaultRoute,
  parseListeners,
  parseNeighbours,
  parseOui,
  parsePing,
  parseUfwAdded,
  parseUfwDefaults,
  parseUfwNumbered,
  parseWatts,
  subnetHosts,
  summarizeBlocked,
  ufwAddArgs,
} from '../src/network/parse';

describe('netwerk lezen', () => {
  it('vindt de modem in /proc/net/route', () => {
    const text =
      'Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\nwlan0\t00000000\t0100A8C0\t0003\t0\t0\t600\t00000000\nenp3s0\t00000000\t0100A8C0\t0003\t0\t0\t100\t00000000\nenp3s0\t0000A8C0\t00000000\t0001\t0\t0\t100\t00FFFFFF\n';
    expect(parseDefaultRoute(text)).toEqual({ iface: 'enp3s0', gateway: '192.168.0.1' });
    expect(parseDefaultRoute('Iface\n')).toBeNull();
  });

  it('rekent het netwerk uit en beperkt grote netwerken', () => {
    const a = subnetHosts('192.168.0.10/24');
    expect(a).toMatchObject({ subnet: '192.168.0.0/24', broadcast: '192.168.0.255' });
    expect(a.hosts).toHaveLength(254);
    expect(a.hosts[0]).toBe('192.168.0.1');
    expect(subnetHosts('10.1.2.3/8').subnet).toBe('10.1.2.0/24');
    expect(subnetHosts('192.168.5.9/22').broadcast).toBe('192.168.7.255');
  });

  it('telt enkel toestellen die nu antwoorden', () => {
    const json = JSON.stringify([
      { dst: '192.168.0.5', lladdr: 'AA:BB:CC:00:00:05', state: ['REACHABLE'] },
      { dst: '192.168.0.6', lladdr: 'aa:bb:cc:00:00:06', state: ['STALE'] },
      { dst: '192.168.0.7', state: ['FAILED'] },
      { dst: 'fe80::1', lladdr: 'aa:bb:cc:00:00:08', state: ['REACHABLE'] },
    ]);
    expect(parseNeighbours(json)).toEqual([{ ip: '192.168.0.5', mac: 'aa:bb:cc:00:00:05' }]);
    expect(parseNeighbours('')).toEqual([]);
  });

  it('leest ping, ook zonder antwoord', () => {
    expect(parsePing('5 packets transmitted, 4 received, 20% packet loss, time 804ms\nrtt min/avg/max/mdev = 9.1/11.25/14.0/1.2 ms')).toEqual({ ms: 11.25, loss: 20 });
    expect(parsePing('5 packets transmitted, 0 received, 100% packet loss, time 4ms')).toEqual({ ms: null, loss: 100 });
  });

  it('maakt een magisch pakketje voor Wake-on-LAN', () => {
    const p = magicPacket('00:1a:2b:3c:4d:5e');
    expect(p).toHaveLength(102);
    expect(p.subarray(0, 6).toString('hex')).toBe('ffffffffffff');
    expect(p.subarray(96).toString('hex')).toBe('001a2b3c4d5e');
    expect(macSchema.parse('00-1A-2B-3C-4D-5E')).toBe('00:1a:2b:3c:4d:5e');
    expect(macSchema.safeParse('ff:ff:ff:ff:ff:ff').success).toBe(false);
  });

  it('kent merken uit de IEEE-lijst', () => {
    expect(parseOui('00-1B-21   (hex)\t\tIntel Corporate\n001B21     (base 16)\t\tIntel Corporate\n').get('001b21')).toBe('Intel Corporate');
  });
});

describe('luisterende poorten', () => {
  it('voegt IPv4 en IPv6 samen en herkent containers', () => {
    const text = [
      'udp   UNCONN 0 0 127.0.0.53%lo:53 0.0.0.0:* users:(("systemd-resolve",pid=1,fd=1))',
      'tcp   LISTEN 0 4096 0.0.0.0:8096 0.0.0.0:* users:(("docker-proxy",pid=2,fd=4))',
      'tcp   LISTEN 0 4096 [::]:8096 [::]:* users:(("docker-proxy",pid=3,fd=4))',
      'tcp   LISTEN 0 128 *:22 *:*',
    ].join('\n');
    const list = parseListeners(text, [{ name: 'jellyfin', ports: ['8096->8096/tcp'] }]);
    expect(list.map((l) => l.port)).toEqual([22, 53, 8096]);
    expect(list[1]).toMatchObject({ localOnly: true, process: 'systemd-resolve' });
    expect(list[2]).toMatchObject({ container: 'jellyfin', addresses: ['0.0.0.0', '::'], localOnly: false });
  });
});

describe('firewall (ufw)', () => {
  const numbered = `Status: active

     To                         Action      From
     --                         ------      ----
[ 1] 22/tcp                     ALLOW IN    192.168.0.0/24             # SSH thuis
[ 2] 80,443/tcp                 ALLOW IN    Anywhere
[ 3] Nginx Full                 ALLOW IN    Anywhere
[ 4] 25                         DENY OUT    Anywhere                   (out)
[10] 80,443/tcp (v6)            ALLOW IN    Anywhere (v6)
`;

  it('leest regels en voegt de IPv6-versie samen', () => {
    const rules = parseUfwNumbered(numbered);
    expect(rules).toHaveLength(4);
    expect(rules[0]).toMatchObject({ action: 'allow', port: '22', proto: 'tcp', from: '192.168.0.0/24', comment: 'SSH thuis' });
    expect(rules[1]).toMatchObject({ port: '80,443', from: 'any', ipv6: true, numbers: [2, 10] });
    expect(rules[2]).toMatchObject({ port: null, to: 'Nginx Full' });
    expect(rules[3]).toMatchObject({ direction: 'out', from: 'any' });
    expect(ruleCovers(rules[1]!, 443, 'tcp')).toBe(true);
    expect(ruleCovers(rules[1]!, 443, 'udp')).toBe(false);
  });

  it('leest klaarstaande regels als de firewall uit staat', () => {
    const rules = parseUfwAdded(
      "Added user rules (see 'ufw status' for running firewall):\nufw allow 22/tcp comment 'SSH van thuis'\nufw limit from 10.0.0.0/8 to any port 8000:8010 proto tcp\n",
    );
    expect(rules).toHaveLength(2);
    expect(rules[0]).toMatchObject({ action: 'allow', port: '22', proto: 'tcp', from: 'any', comment: 'SSH van thuis' });
    expect(rules[1]).toMatchObject({ action: 'limit', port: '8000:8010', from: '10.0.0.0/8' });
    expect(ruleCovers(rules[1]!, 8005, 'tcp')).toBe(true);
    expect(parseUfwDefaults('Status: active\nLogging: on (low)\nDefault: deny (incoming), allow (outgoing), disabled (routed)')).toEqual({ enabled: true, defaultIn: 'deny', defaultOut: 'allow' });
    expect(parseUfwDefaults('Status: inactive').enabled).toBe(false);
  });

  it('bouwt argumenten en weigert rare invoer', () => {
    const rule = { action: 'allow', port: '443', proto: 'tcp', from: 'any', comment: 'Web' } as const;
    expect(ufwAddArgs(rule)).toEqual(['allow', 'from', 'any', 'to', 'any', 'port', '443', 'proto', 'tcp', 'comment', 'Web']);
    expect(ufwAddArgs({ ...rule, action: 'deny' }).slice(0, 2)).toEqual(['prepend', 'deny']);
    const ok = (patch: object) => firewallRuleInputSchema.safeParse({ ...rule, ...patch }).success;
    expect(ok({})).toBe(true);
    for (const patch of [{ port: '0' }, { port: '70000' }, { port: '90:80' }, { port: '80;id' }, { from: 'evil.com' }, { from: '300.1.1.1' }, { comment: "x' y" }, { port: '1:9', proto: 'any' }]) {
      expect(ok(patch)).toBe(false);
    }
  });

  it('vat tegengehouden verkeer samen', () => {
    const line = (src: string, port: number) => ({ t: 1, text: `kernel: [UFW BLOCK] IN=enp3s0 OUT= MAC=aa SRC=${src} DST=192.168.0.10 LEN=40 PROTO=TCP SPT=5555 DPT=${port} WINDOW=1` });
    const info = summarizeBlocked(parseBlocked([line('1.2.3.4', 23), line('1.2.3.4', 22), line('5.6.7.8', 23), { t: 1, text: 'iets anders' }]), 0, 'linux');
    expect(info.total).toBe(3);
    expect(info.topSources[0]).toEqual({ src: '1.2.3.4', count: 2, ports: [23, 22] });
    expect(info.topPorts[0]).toEqual({ port: 23, proto: 'tcp', count: 2 });
  });
});

describe('stroommeters', () => {
  it('leest Shelly (oud en nieuw) en Tasmota', () => {
    expect(parseWatts('shelly', { meters: [{ power: 12.5 }, { power: 3 }] })).toBe(15.5);
    expect(parseWatts('shelly', { 'switch:0': { apower: 61.2 }, sys: {} })).toBe(61.2);
    expect(parseWatts('shelly', { 'em:0': { total_act_power: 420 } })).toBe(420);
    expect(parseWatts('tasmota', { StatusSNS: { ENERGY: { Power: 48 } } })).toBe(48);
    expect(parseWatts('tasmota', {})).toBeNull();
  });

  it('laat alleen adressen in het eigen netwerk toe', () => {
    for (const host of ['192.168.0.40', '10.0.0.2', '172.20.1.1', 'shelly-tv.local']) expect(isPrivateHost(host)).toBe(true);
    for (const host of ['8.8.8.8', '127.0.0.1', '169.254.169.254', '172.32.0.1', 'example.com', '192.168.0.1/24', '192.168.0.1:80']) expect(isPrivateHost(host)).toBe(false);
  });
});
