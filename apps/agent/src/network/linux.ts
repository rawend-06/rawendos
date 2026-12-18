import { execFile } from 'node:child_process';
import dgram from 'node:dgram';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import os from 'node:os';
import { promisify } from 'node:util';
import { ruleCovers, type BlockedInfo, type FirewallRuleInput, type FirewallStatus, type Listener, type NetworkInfo, type PingResult, type ScanResult } from '@rawendos/shared';
import { parseJournal } from '../admin/maintenance';
import { exists, HostingError } from '../hosting/files';
import type { Runtime } from '../hosting/runtime';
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
  splitArgs,
  subnetHosts,
  summarizeBlocked,
  ufwAddArgs,
} from './parse';
import type { NetworkProvider } from './provider';
import { runSpeedtest } from './speedtest';

const run = promisify(execFile);
const UFW = '/usr/sbin/ufw';
const SS = '/usr/bin/ss';
const SS_ARGS = ['-H', '-tulnp'];
const OUI_FILES = ['/usr/share/ieee-data/oui.txt', '/var/lib/ieee-data/oui.txt'];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const env = { ...process.env, LANG: 'C', LC_ALL: 'C' };

export class LinuxNetwork implements NetworkProvider {
  private publicIp: { at: number; ip: string | null } = { at: 0, ip: null };
  private oui: Map<string, string> | null = null;
  private scanning: Promise<ScanResult> | null = null;
  private testing: ReturnType<typeof runSpeedtest> | null = null;
  /** ufw kan niet twee dingen tegelijk; wijzigingen gaan één voor één. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly runtime: Runtime) {}

  // ---------------------------------------------------------------- adressen

  private async route() {
    const route = parseDefaultRoute(await fs.readFile('/proc/net/route', 'utf8'));
    const address = route ? os.networkInterfaces()[route.iface]?.find((a) => a.family === 'IPv4') : undefined;
    return { route, address };
  }

  async info(): Promise<NetworkInfo> {
    const { route, address } = await this.route();
    const speed = route ? Number(await fs.readFile(`/sys/class/net/${route.iface}/speed`, 'utf8').catch(() => 'NaN')) : NaN;
    if (Date.now() - this.publicIp.at > (this.publicIp.ip ? 10 * 60_000 : 30_000)) {
      const ip = await fetch('https://1.1.1.1/cdn-cgi/trace', { signal: AbortSignal.timeout(4000) })
        .then((r) => r.text())
        .then((t) => /^ip=(\S+)$/m.exec(t)?.[1] ?? null)
        .catch(() => null);
      this.publicIp = { at: Date.now(), ip };
    }
    return {
      source: 'linux',
      publicIp: this.publicIp.ip,
      localIp: address?.address ?? null,
      gateway: route?.gateway ?? null,
      iface: route?.iface ?? null,
      mac: address?.mac ?? null,
      linkSpeed: speed > 0 ? speed : null,
      dns: dns.getServers(),
    };
  }

  async ping(): Promise<PingResult> {
    const { route } = await this.route();
    const one = async (host: string) => {
      // Zonder antwoord stopt ping met een foutcode, maar het verslag staat er wel.
      const { stdout } = await run('ping', ['-n', '-q', '-c', '5', '-i', '0.2', '-W', '1', host], { timeout: 12_000, env }).catch((e: { stdout?: string; code?: unknown }) => {
        if (e.code === 'ENOENT') throw new HostingError('Het programma "ping" ontbreekt (installeer iputils-ping).', 500, 'ping_missing');
        return { stdout: e.stdout ?? '' };
      });
      return parsePing(stdout);
    };
    const [gateway, internet] = await Promise.all([route ? one(route.gateway) : { ms: null, loss: 100 }, one('1.1.1.1')]);
    return { gateway: gateway.ms, internet: internet.ms, loss: internet.loss };
  }

  speedtest() {
    this.testing ??= runSpeedtest().finally(() => (this.testing = null));
    return this.testing;
  }

  // ---------------------------------------------------------------- toestellen

  scan() {
    this.scanning ??= this.doScan().finally(() => (this.scanning = null));
    return this.scanning;
  }

  private async doScan(): Promise<ScanResult> {
    const { route, address } = await this.route();
    if (!route || !address?.cidr) throw new HostingError('De server heeft geen verbinding met een netwerk.', 503, 'no_network');
    const { subnet, hosts } = subnetHosts(address.cidr);

    // Een leeg pakketje naar elk adres: de server vraagt dan zelf "wie is dit?" (ARP). Geen root nodig.
    const socket = dgram.createSocket('udp4');
    socket.on('error', () => {});
    for (const [i, host] of hosts.entries()) {
      socket.send(Buffer.alloc(1), 9, host, () => {});
      if (i % 64 === 63) await wait(40);
    }
    // Al bekende adressen controleert Linux pas na zo'n 5 seconden opnieuw; daarna is het antwoord betrouwbaar.
    await wait(9000);
    socket.close();

    const { stdout } = await run('ip', ['-j', 'neigh', 'show', 'dev', route.iface], { timeout: 5000 });
    const found = [...parseNeighbours(stdout), { ip: address.address, mac: address.mac }];
    const vendors = await this.vendors();
    const resolver = new dns.Resolver({ timeout: 1500, tries: 1 });
    resolver.setServers([route.gateway]);
    const nameOf = (ip: string) =>
      resolver.reverse(ip).then(
        (n) => n[0]?.replace(/\.(home|lan|local|localdomain)\.?$/i, '') ?? null,
        () => null,
      );
    return {
      source: 'linux',
      subnet,
      hosts: await Promise.all(
        found.map(async (h) => ({
          ...h,
          hostname: h.ip === address.address ? os.hostname() : await nameOf(h.ip),
          vendor: vendors.get(h.mac.replaceAll(':', '').slice(0, 6)) ?? null,
        })),
      ),
    };
  }

  private async vendors() {
    if (this.oui) return this.oui;
    for (const file of OUI_FILES) if (await exists(file)) return (this.oui = parseOui(await fs.readFile(file, 'utf8')));
    return new Map<string, string>();
  }

  async wake(mac: string) {
    const { address } = await this.route();
    const packet = magicPacket(mac);
    const targets = ['255.255.255.255', ...(address?.cidr ? [subnetHosts(address.cidr).broadcast] : [])];
    const socket = dgram.createSocket('udp4');
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('error', reject);
        socket.bind(0, address?.address, () => {
          socket.setBroadcast(true);
          resolve();
        });
      });
      // Drie keer: een netwerkkaart in slaapstand mist er soms een.
      for (let i = 0; i < 3; i++) {
        for (const target of targets) await new Promise<void>((resolve, reject) => socket.send(packet, 9, target, (e) => (e ? reject(e) : resolve())));
        await wait(100);
      }
    } finally {
      socket.close();
    }
  }

  // ---------------------------------------------------------------- poorten en firewall

  async listeners(): Promise<Listener[]> {
    // Met sudo zie je ook de namen van programma's van andere gebruikers.
    const { stdout } = await run('sudo', ['-n', SS, ...SS_ARGS], { timeout: 8000, env }).catch(() => run(SS, SS_ARGS, { timeout: 8000, env }));
    const containers = await this.runtime.containers().catch(() => []);
    return parseListeners(stdout, containers.filter((c) => c.state === 'running'));
  }

  private async ufw(args: string[]) {
    try {
      return (await run('sudo', ['-n', UFW, ...args], { timeout: 30_000, env })).stdout;
    } catch (error) {
      const text = String((error as { stderr?: string }).stderr ?? '').trim();
      if (/password is required|not allowed|no tty/i.test(text)) throw new HostingError('De agent mag de firewall niet bedienen. Zet de sudo-regel uit apps/agent/.env.example op de server.', 403, 'ufw_sudo');
      throw new HostingError(`ufw: ${text.split('\n').pop() || 'de opdracht mislukte'}`, 400, 'ufw_failed');
    }
  }

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn);
    this.queue = next.catch(() => {});
    return next;
  }

  async firewall(): Promise<FirewallStatus> {
    const empty: FirewallStatus = { source: 'linux', available: false, reason: null, enabled: false, defaultIn: null, defaultOut: null, rules: [], sshPorts: [] };
    if (!(await exists(UFW))) return { ...empty, reason: 'ufw staat niet op deze server. Installeer het met: sudo apt install ufw' };
    try {
      const status = parseUfwDefaults(await this.ufw(['status', 'verbose']));
      const rules = status.enabled ? parseUfwNumbered(await this.ufw(['status', 'numbered'])).map(({ numbers: _, ...r }) => r) : parseUfwAdded(await this.ufw(['show', 'added']));
      return { ...empty, available: true, ...status, rules, sshPorts: await this.sshPorts() };
    } catch (error) {
      return { ...empty, reason: (error as Error).message };
    }
  }

  private async sshPorts() {
    const list = await this.listeners().catch(() => [] as Listener[]);
    const ports = list.filter((l) => l.proto === 'tcp' && !l.localOnly && l.process === 'sshd').map((l) => l.port);
    return ports.length ? ports : [22];
  }

  setFirewall(enabled: boolean) {
    return this.locked(async () => {
      if (enabled) {
        // Nooit jezelf buitensluiten: zonder regel voor SSH komt die er eerst bij.
        const current = await this.firewall();
        if (!current.available) throw new HostingError(current.reason ?? 'De firewall is niet beschikbaar.', 409, 'ufw_unavailable');
        for (const port of current.sshPorts) {
          if (!current.rules.some((r) => (r.action === 'allow' || r.action === 'limit') && ruleCovers(r, port, 'tcp'))) {
            await this.ufw(ufwAddArgs({ action: 'allow', port: String(port), proto: 'tcp', from: 'any', comment: 'SSH' }));
          }
        }
        await this.ufw(['--force', 'enable']);
      } else await this.ufw(['disable']);
      return this.firewall();
    });
  }

  addRule(rule: FirewallRuleInput) {
    return this.locked(async () => {
      await this.ufw(ufwAddArgs(rule));
      return this.firewall();
    });
  }

  removeRule(id: string) {
    return this.locked(async () => {
      const gone = () => new HostingError('Deze regel bestaat niet (meer).', 404, 'rule_gone');
      if (id.startsWith('added:')) {
        if (!parseUfwAdded(await this.ufw(['show', 'added'])).some((r) => r.id === id)) throw gone();
        const words = splitArgs(id.slice(6)).slice(1);
        const comment = words.indexOf('comment');
        if (comment >= 0) words.splice(comment, 2);
        // "ufw route allow ..." wordt "ufw route delete allow ..."
        await this.ufw(words[0] === 'route' ? ['route', 'delete', ...words.slice(1)] : ['delete', ...words]);
      } else {
        // Nummers verschuiven: lees ze opnieuw en verwijder van achter naar voor.
        const rule = parseUfwNumbered(await this.ufw(['status', 'numbered'])).find((r) => r.id === id);
        if (!rule) throw gone();
        for (const n of rule.numbers.sort((a, b) => b - a)) await this.ufw(['--force', 'delete', String(n)]);
      }
      return this.firewall();
    });
  }

  async blocked(): Promise<BlockedInfo> {
    const since = Date.now() - 24 * 3600_000;
    const args = ['-k', '--no-pager', '-o', 'short-iso', '--since', `@${Math.floor(since / 1000)}`, '-n', '20000', '-g', 'UFW BLOCK'];
    const { stdout } = await run('journalctl', args, { timeout: 20_000, maxBuffer: 32 * 1024 * 1024 }).catch((e: { code?: unknown; stderr?: string }) => {
      // Code 1 zonder foutmelding = niets gevonden.
      if (e.code === 1 && !e.stderr?.trim()) return { stdout: '' };
      throw new HostingError('De logs van de firewall konden niet gelezen worden (zit de agent in de groep systemd-journal?).', 500, 'journal_failed');
    });
    return summarizeBlocked(parseBlocked(parseJournal(stdout)), since, 'linux');
  }

  // ---------------------------------------------------------------- stroom

  async readMeter(kind: 'shelly' | 'tasmota', host: string) {
    const get = async (path: string) => {
      // Niet doorsturen: het adres is gecontroleerd, een omleiding niet.
      const res = await fetch(`http://${host}${path}`, { signal: AbortSignal.timeout(4000), redirect: 'error' });
      if (res.status === 401) throw new HostingError('De stekker vraagt een wachtwoord; dat ondersteunt RawendOS niet.', 502, 'meter_auth');
      return res.ok ? ((await res.json()) as unknown) : null;
    };
    try {
      const data = kind === 'tasmota' ? await get('/cm?cmnd=Status%208') : ((await get('/rpc/Shelly.GetStatus')) ?? (await get('/status')));
      const watts = parseWatts(kind, data);
      if (watts === null) throw new HostingError('Dit toestel geeft geen verbruik door.', 502, 'meter_no_power');
      return Math.max(0, watts);
    } catch (error) {
      if (error instanceof HostingError) throw error;
      throw new HostingError('De stekker antwoordt niet. Klopt het adres?', 502, 'meter_offline');
    }
  }
}
