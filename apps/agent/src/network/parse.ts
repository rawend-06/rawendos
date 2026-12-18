import type { BlockedInfo, BlockedPacket, FirewallRule, FirewallRuleInput, Listener, MeterKind } from '@rawendos/shared';

/** Pure functies: tekst van Linux-opdrachten omzetten. Geen toegang tot het systeem, dus goed te testen. */

// ---------------------------------------------------------------- adressen

/** /proc/net/route: het standaardpad, met het adres als omgekeerd hexgetal. */
export function parseDefaultRoute(text: string): { iface: string; gateway: string } | null {
  const best = text
    .split('\n')
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((c) => c.length > 7 && c[1] === '00000000' && c[7] === '00000000' && c[2] !== '00000000')
    .sort((a, b) => Number(a[6]) - Number(b[6]))[0];
  if (!best) return null;
  const hex = best[2]!;
  return { iface: best[0]!, gateway: [6, 4, 2, 0].map((i) => parseInt(hex.slice(i, i + 2), 16)).join('.') };
}

const toInt = (ip: string) => ip.split('.').reduce((n, p) => n * 256 + Number(p), 0);
const toIp = (n: number) => [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join('.');

/** Alle adressen in een netwerk. Grotere netwerken dan /22 worden beperkt tot de /24 rond het eigen adres. */
export function subnetHosts(cidr: string): { subnet: string; broadcast: string; hosts: string[] } {
  const [ip, bits] = cidr.split('/') as [string, string];
  const prefix = Number(bits) >= 22 ? Number(bits) : 24;
  const size = 2 ** (32 - prefix);
  const start = Math.floor(toInt(ip) / size) * size;
  const hosts = size <= 2 ? [] : Array.from({ length: size - 2 }, (_, i) => toIp(start + i + 1));
  return { subnet: `${toIp(start)}/${prefix}`, broadcast: toIp(start + size - 1), hosts };
}

/** `ip -j neigh show dev X`: enkel wat nu echt antwoordt. */
export function parseNeighbours(json: string): { ip: string; mac: string }[] {
  const rows = JSON.parse(json.trim() || '[]') as { dst?: string; lladdr?: string; state?: string[] }[];
  return rows
    .filter((r) => r.dst && r.lladdr && !r.dst.includes(':') && r.state?.includes('REACHABLE'))
    .map((r) => ({ ip: r.dst!, mac: r.lladdr!.toLowerCase() }));
}

/** Merk per eerste helft van het MAC-adres, uit de lijst van de IEEE ("AABBCC     (base 16)    Merk"). */
export function parseOui(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of text.matchAll(/^([0-9A-F]{6})\s+\(base 16\)\s+(.+?)\s*$/gm)) map.set(m[1]!.toLowerCase(), m[2]!);
  return map;
}

export function magicPacket(mac: string): Buffer {
  const bytes = Buffer.from(mac.replace(/[^0-9a-f]/gi, ''), 'hex');
  if (bytes.length !== 6) throw new Error('Ongeldig MAC-adres.');
  return Buffer.concat([Buffer.alloc(6, 0xff), ...Array.from({ length: 16 }, () => bytes)]);
}

export function parsePing(text: string): { ms: number | null; loss: number } {
  const loss = Number(/([\d.]+)% packet loss/.exec(text)?.[1] ?? 100);
  const avg = /=\s*[\d.]+\/([\d.]+)\//.exec(text)?.[1];
  return { ms: avg ? Number(avg) : null, loss };
}

// ---------------------------------------------------------------- luisterende poorten

/** Poorten op de server zelf uit "8080->80/tcp" of "127.0.0.1:8000-8002->8000-8002/tcp". */
export function publishedPorts(ports: string[]): { port: number; proto: string }[] {
  return ports.flatMap((p) => {
    const m = /(?:^|:)(\d+)(?:-(\d+))?->.*\/(tcp|udp)$/.exec(p);
    if (!m) return [];
    const from = Number(m[1]);
    const to = Math.min(Number(m[2] ?? from), from + 200);
    return Array.from({ length: to - from + 1 }, (_, i) => ({ port: from + i, proto: m[3]! }));
  });
}

/** `ss -H -tulnp`. */
export function parseListeners(text: string, containers: { name: string; ports: string[] }[] = []): Listener[] {
  const owners = new Map<string, string>();
  for (const c of containers) for (const p of publishedPorts(c.ports)) owners.set(`${p.proto}:${p.port}`, c.name);

  const map = new Map<string, Listener>();
  for (const line of text.split('\n')) {
    const cols = line.trim().split(/\s+/);
    const proto = cols[0];
    const local = cols[4];
    if ((proto !== 'tcp' && proto !== 'udp') || !local) continue;
    const at = local.lastIndexOf(':');
    const port = Number(local.slice(at + 1));
    if (!Number.isInteger(port) || port <= 0) continue;
    const address = local.slice(0, at).replace(/^\[|\]$/g, '').replace(/%.*$/, '');
    const process = /\(\("([^"]+)"/.exec(line)?.[1] ?? null;
    const loopback = /^(127\.|::1$|::ffff:127\.)/.test(address);
    const key = `${proto}:${port}`;
    const found = map.get(key);
    if (found) {
      if (!found.addresses.includes(address)) found.addresses.push(address);
      found.localOnly &&= loopback;
      found.process ??= process;
    } else map.set(key, { proto, port, addresses: [address], localOnly: loopback, process, container: owners.get(key) ?? null });
  }
  return [...map.values()].sort((a, b) => a.port - b.port || a.proto.localeCompare(b.proto));
}

// ---------------------------------------------------------------- ufw

const V6 = / \(v6\)/g;

function target(to: string): Pick<FirewallRule, 'port' | 'proto'> {
  const m = /(?:^|\s)(\d[\d,:]*)(?:\/(tcp|udp))?(?:\s+on\s+\S+)?$/.exec(to);
  return m ? { port: m[1]!, proto: (m[2] as 'tcp' | 'udp' | undefined) ?? 'any' } : { port: null, proto: 'any' };
}

export interface NumberedRule extends FirewallRule {
  numbers: number[];
}

/** `ufw status numbered`; de IPv4- en IPv6-versie van dezelfde regel worden samengevoegd. */
export function parseUfwNumbered(text: string): NumberedRule[] {
  const map = new Map<string, NumberedRule>();
  for (const line of text.split('\n')) {
    const m = /^\[\s*(\d+)\]\s+(.+?)\s+(ALLOW|DENY|REJECT|LIMIT)(?:\s+(IN|OUT|FWD))?\s+(.+?)(?:\s+#\s?(.*))?$/.exec(line.trimEnd());
    if (!m) continue;
    const v6 = / \(v6\)/.test(m[2]!) || / \(v6\)/.test(m[5]!);
    const to = m[2]!.replace(V6, '').trim();
    const from = m[5]!.replace(/\s*\(out\)/, '').replace(V6, '').trim();
    const action = m[3]!.toLowerCase() as FirewallRule['action'];
    const direction = (m[4]?.toLowerCase() ?? 'in') as FirewallRule['direction'];
    const id = [action, direction, to, from].join('|');
    const found = map.get(id);
    if (found) {
      found.numbers.push(Number(m[1]));
      found.ipv6 ||= v6;
    } else {
      map.set(id, { id, action, direction, to, from: from === 'Anywhere' ? 'any' : from, comment: m[6]?.trim() ?? '', ipv6: v6, ...target(to), numbers: [Number(m[1])] });
    }
  }
  return [...map.values()];
}

/** Splitst een ufw-regel in woorden, met aanhalingstekens rond omschrijvingen en app-namen. */
export const splitArgs = (line: string) => [...line.matchAll(/'([^']*)'|"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);

/** `ufw show added`: regels die klaarstaan terwijl de firewall uit staat. */
export function parseUfwAdded(text: string): FirewallRule[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^ufw (route )?(allow|deny|reject|limit)\b/.test(l))
    .map((line) => {
      const words = splitArgs(line).slice(1);
      const take = (word: string) => {
        const i = words.indexOf(word);
        return i >= 0 ? words.splice(i, 2)[1] : undefined;
      };
      const comment = take('comment') ?? '';
      const fwd = words[0] === 'route';
      if (fwd) words.shift();
      const action = words.shift() as FirewallRule['action'];
      const direction = fwd ? 'fwd' : words.includes('out') ? 'out' : 'in';
      const proto = take('proto');
      const from = take('from') ?? 'any';
      const port = take('port');
      const dest = take('to');
      const rest = words.filter((w) => w !== 'in' && w !== 'out').join(' ');
      const to = port ? `${port}${proto ? `/${proto}` : ''}` : rest || dest || 'any';
      return { id: `added:${line}`, action, direction, to, from, comment, ipv6: false, ...target(to) };
    });
}

export function parseUfwDefaults(text: string) {
  const m = /^Default:\s*(\w+) \(incoming\),\s*(\w+) \(outgoing\)/m.exec(text);
  return { enabled: /^Status:\s*active/m.test(text), defaultIn: m?.[1] ?? null, defaultOut: m?.[2] ?? null };
}

/**
 * Argumenten voor `ufw`; er komt nooit een shell aan te pas. De eerste regel die past wint,
 * dus een blokkering komt vooraan (anders heeft ze naast een oudere "toestaan" geen effect).
 */
export function ufwAddArgs(r: FirewallRuleInput): string[] {
  const args: string[] = [...(r.action === 'deny' ? ['prepend'] : []), r.action, 'from', r.from, 'to', 'any', 'port', r.port];
  if (r.proto !== 'any') args.push('proto', r.proto);
  if (r.comment) args.push('comment', r.comment);
  return args;
}

export function parseBlocked(lines: { t: number | null; text: string }[]): BlockedPacket[] {
  return lines.flatMap(({ t, text }) => {
    if (!text.includes('[UFW BLOCK]')) return [];
    const get = (key: string) => new RegExp(`\\b${key}=(\\S+)`).exec(text)?.[1] ?? null;
    const src = get('SRC');
    if (!src) return [];
    const dpt = get('DPT');
    return [{ t, src, port: dpt ? Number(dpt) : null, proto: (get('PROTO') ?? '?').toLowerCase(), iface: get('IN') }];
  });
}

export function summarizeBlocked(packets: BlockedPacket[], since: number, source: BlockedInfo['source']): BlockedInfo {
  const sources = new Map<string, BlockedInfo['topSources'][number]>();
  const ports = new Map<string, BlockedInfo['topPorts'][number]>();
  for (const p of packets) {
    const s = sources.get(p.src) ?? { src: p.src, count: 0, ports: [] };
    s.count++;
    if (p.port !== null && !s.ports.includes(p.port) && s.ports.length < 8) s.ports.push(p.port);
    sources.set(p.src, s);
    if (p.port === null) continue;
    const key = `${p.proto}:${p.port}`;
    const e = ports.get(key) ?? { port: p.port, proto: p.proto, count: 0 };
    e.count++;
    ports.set(key, e);
  }
  const top = <T extends { count: number }>(m: Map<string, T>) => [...m.values()].sort((a, b) => b.count - a.count).slice(0, 8);
  return { source, since, total: packets.length, recent: packets.slice(-100).reverse(), topSources: top(sources), topPorts: top(ports) };
}

// ---------------------------------------------------------------- slimme stekkers

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});

const sum = (values: unknown[]) => {
  const nums = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  return nums.length ? nums.reduce((a, b) => a + b, 0) : null;
};

/** Vermogen in watt uit het antwoord van een Shelly (generatie 1 en 2+) of Tasmota. */
export function parseWatts(kind: Extract<MeterKind, 'shelly' | 'tasmota'>, data: unknown): number | null {
  const d = obj(data);
  if (kind === 'tasmota') {
    const power = obj(obj(d.StatusSNS).ENERGY).Power;
    return sum(Array.isArray(power) ? power : [power]);
  }
  const old = Array.isArray(d.emeters) && d.emeters.length ? d.emeters : d.meters;
  if (Array.isArray(old)) return sum(old.map((m) => obj(m).power));
  return sum(
    Object.entries(d).map(([key, v]) => {
      if (/^(switch|pm1|cover|light):\d+$/.test(key)) return obj(v).apower;
      if (/^em1:\d+$/.test(key)) return obj(v).act_power;
      if (/^em:\d+$/.test(key)) return obj(v).total_act_power;
      return undefined;
    }),
  );
}
