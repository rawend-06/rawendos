import { z } from 'zod';
import { domainSchema } from './hosting';
import type { MetricsSource } from './metrics';

/** Fase 5: thuisnetwerk, toestellen, firewall en energie. Alleen voor de beheerder. */

// ---------------------------------------------------------------- netwerk

export interface NetworkInfo {
  source: MetricsSource;
  publicIp: string | null;
  localIp: string | null;
  /** Adres van de modem of router. */
  gateway: string | null;
  iface: string | null;
  mac: string | null;
  /** Linksnelheid in Mbit/s. */
  linkSpeed: number | null;
  dns: string[];
}

export interface PingResult {
  /** Gemiddelde tijd in ms; null = geen antwoord. */
  gateway: number | null;
  internet: number | null;
  /** Pakketverlies naar internet in procent. */
  loss: number;
}
export interface PingPoint extends PingResult {
  t: number;
}

export interface SpeedResult {
  /** Mbit/s. */
  down: number;
  up: number;
  /** ms */
  ping: number;
}
export interface SpeedTest extends SpeedResult {
  id: number;
  t: number;
  source: MetricsSource;
}
export interface SpeedTestState {
  running: boolean;
  error: string | null;
  /** Nieuwste eerst. */
  tests: SpeedTest[];
}

export interface TrafficDay {
  day: string;
  rx: number;
  tx: number;
}

const mbit = z.number().positive('Vul een snelheid groter dan 0 in').max(100_000).nullable().default(null);
export const networkSettingsSchema = z.object({
  provider: z.string().trim().max(40).default(''),
  /** Wat je betaalt bij je provider, in Mbit/s. */
  down: mbit,
  up: mbit,
  /** Extra domeinen om te controleren, naast die van je websites. */
  domains: z.array(domainSchema).max(20).default(['paneel.example.com']),
});
export type NetworkSettings = z.infer<typeof networkSettingsSchema>;

export interface NetworkOverview {
  info: NetworkInfo;
  settings: NetworkSettings;
  ping: PingPoint | null;
  /** Verlies over het laatste uur, in procent; null zonder metingen. */
  lossHour: number | null;
  online: boolean | null;
  today: TrafficDay;
  month: { rx: number; tx: number };
  /** Laatste 30 dagen, oudste eerst. */
  days: TrafficDay[];
}

export interface WatchedDomain {
  domain: string;
  /** Naam van de website, of null bij een los domein. */
  site: string | null;
}

export interface Listener {
  proto: 'tcp' | 'udp';
  port: number;
  addresses: string[];
  /** Alleen op de server zelf bereikbaar (127.0.0.1). */
  localOnly: boolean;
  process: string | null;
  /** Container die deze poort openzet. Docker gaat langs ufw heen. */
  container: string | null;
}

// ---------------------------------------------------------------- toestellen

export const macSchema = z
  .string()
  .trim()
  .regex(/^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i, 'Een MAC-adres ziet eruit als 00:1a:2b:3c:4d:5e')
  .transform((m) => m.toLowerCase().replaceAll('-', ':'))
  .refine((m) => m !== '00:00:00:00:00:00' && (parseInt(m.slice(0, 2), 16) & 1) === 0, 'Dit is geen adres van één toestel');

export const deviceKinds = ['computer', 'laptop', 'phone', 'tablet', 'tv', 'printer', 'router', 'server', 'console', 'speaker', 'camera', 'smart', 'other'] as const;
export type DeviceKind = (typeof deviceKinds)[number];

/** Wat de agent vindt bij een scan. */
export interface ScannedHost {
  ip: string;
  mac: string;
  hostname: string | null;
  vendor: string | null;
}
export interface ScanResult {
  source: MetricsSource;
  subnet: string;
  hosts: ScannedHost[];
}

export interface Device {
  mac: string;
  ip: string | null;
  hostname: string | null;
  vendor: string | null;
  /** Naam die jij gaf. */
  name: string | null;
  kind: DeviceKind;
  /** Aanzetten op afstand tonen bij dit toestel. */
  wol: boolean;
  /** Nog niet bekeken sinds het voor het eerst gezien werd. */
  isNew: boolean;
  online: boolean;
  /** Wisselend privé-adres (gsm's doen dit per netwerk). */
  randomMac: boolean;
  firstSeen: number;
  lastSeen: number | null;
}
export interface DeviceList {
  source: MetricsSource | null;
  scanning: boolean;
  lastScan: number | null;
  error: string | null;
  subnet: string | null;
  devices: Device[];
}

export const createDeviceSchema = z.object({
  mac: macSchema,
  name: z.string().trim().min(1, 'Geef het toestel een naam').max(60),
  kind: z.enum(deviceKinds).default('computer'),
  wol: z.boolean().default(true),
});
export const updateDeviceSchema = z.object({
  name: z.string().trim().max(60).nullable().optional(),
  kind: z.enum(deviceKinds).optional(),
  wol: z.boolean().optional(),
  isNew: z.literal(false).optional(),
});
export type CreateDeviceInput = z.input<typeof createDeviceSchema>;
export type UpdateDeviceInput = z.infer<typeof updateDeviceSchema>;

export const deviceTitle = (d: Pick<Device, 'name' | 'hostname' | 'vendor' | 'ip' | 'mac'>) =>
  d.name || d.hostname || (d.vendor ? `${d.vendor}-toestel` : null) || d.ip || d.mac;

// ---------------------------------------------------------------- firewall

export const firewallActions = ['allow', 'deny', 'limit'] as const;
export type FirewallAction = (typeof firewallActions)[number];

const ipv4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}(\/(3[0-2]|[12]?\d))?$/;
const ipv6 = /^(?=.*:)[0-9a-f:]{2,39}(\/(12[0-8]|1[01]\d|\d?\d))?$/i;

export const firewallRuleInputSchema = z
  .object({
    action: z.enum(firewallActions),
    port: z
      .string()
      .trim()
      .regex(/^\d{1,5}(:\d{1,5})?$/, 'Vul een poort in, bv. 443 of 8000:8010'),
    proto: z.enum(['tcp', 'udp', 'any']),
    /** 'any' of een IP-adres of netwerk, bv. 192.168.0.0/24. */
    from: z
      .string()
      .trim()
      .refine((v) => v === 'any' || ipv4.test(v) || ipv6.test(v), 'Vul een IP-adres of netwerk in, bv. 192.168.0.0/24'),
    comment: z
      .string()
      .trim()
      .max(60)
      .regex(/^[\p{L}\p{N} ._()+&/-]*$/u, 'Gebruik in de omschrijving alleen letters, cijfers en spaties')
      .default(''),
  })
  .refine((r) => {
    const [a, b] = r.port.split(':').map(Number);
    return a! >= 1 && a! <= 65535 && (b === undefined || (b > a! && b <= 65535));
  }, 'Poorten gaan van 1 tot 65535')
  .refine((r) => !r.port.includes(':') || r.proto !== 'any', 'Kies TCP of UDP bij een reeks poorten');
export type FirewallRuleInput = z.infer<typeof firewallRuleInputSchema>;

export interface FirewallRule {
  /** Vaste sleutel van de regel (niet het nummer, dat verschuift). */
  id: string;
  action: 'allow' | 'deny' | 'reject' | 'limit';
  direction: 'in' | 'out' | 'fwd';
  /** Poorten zoals ufw ze toont ("80,443", "8000:8010"), null = alles of een app-profiel. */
  port: string | null;
  proto: 'tcp' | 'udp' | 'any';
  /** Volledige tekst van het doel, bv. "Nginx Full". */
  to: string;
  from: string;
  comment: string;
  ipv6: boolean;
}

export interface FirewallStatus {
  source: MetricsSource;
  available: boolean;
  /** Waarom het niet beschikbaar is. */
  reason: string | null;
  enabled: boolean;
  defaultIn: string | null;
  defaultOut: string | null;
  rules: FirewallRule[];
  /** Poorten waarop SSH luistert. */
  sshPorts: number[];
}

export interface BlockedPacket {
  t: number | null;
  src: string;
  port: number | null;
  proto: string;
  iface: string | null;
}
export interface BlockedInfo {
  source: MetricsSource;
  /** Sinds wanneer er geteld is. */
  since: number;
  total: number;
  /** Nieuwste eerst. */
  recent: BlockedPacket[];
  topSources: { src: string; count: number; ports: number[] }[];
  topPorts: { port: number; proto: string; count: number }[];
}

/** Geldt deze regel voor een poort? (Alleen poorten, app-profielen kennen we niet.) */
export function ruleCovers(rule: Pick<FirewallRule, 'port' | 'proto' | 'direction'>, port: number, proto: 'tcp' | 'udp'): boolean {
  if (rule.direction !== 'in' || (rule.proto !== 'any' && rule.proto !== proto) || !rule.port) return false;
  return rule.port.split(',').some((part) => {
    const [a, b] = part.split(':').map(Number);
    return b === undefined ? a === port : port >= a! && port <= b;
  });
}

/**
 * Zou deze wijziging SSH of je websites (en dus RawendOS zelf) afsluiten?
 * Geeft de waarschuwing terug, of null als het veilig is.
 */
export function lockoutRisk(status: FirewallStatus, change: { add: FirewallRuleInput } | { remove: string }): string | null {
  const important = [...status.sshPorts.map((port) => ({ port, what: `SSH (poort ${port})` })), { port: 80, what: 'je websites (poort 80)' }, { port: 443, what: 'je websites en RawendOS (poort 443)' }];
  const opens = (r: FirewallRule) => r.action === 'allow' || r.action === 'limit';
  let hit: typeof important = [];
  if ('add' in change) {
    if (change.add.action === 'deny') hit = important.filter((i) => ruleCovers({ ...change.add, direction: 'in' }, i.port, 'tcp'));
  } else {
    const rule = status.rules.find((r) => r.id === change.remove);
    if (rule && opens(rule) && status.defaultIn !== 'allow') {
      const rest = status.rules.filter((r) => r !== rule && opens(r));
      hit = important.filter((i) => ruleCovers(rule, i.port, 'tcp') && !rest.some((r) => ruleCovers(r, i.port, 'tcp')));
    }
  }
  return hit.length ? `Hiermee sluit je ${hit.map((i) => i.what).join(' en ')} mogelijk af. Doe dit alleen als je nog op een andere manier bij je server kan.` : null;
}

// ---------------------------------------------------------------- energie

/** Alleen adressen in je eigen netwerk. */
export function isPrivateHost(host: string): boolean {
  if (/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.(local|lan|home)$/.test(host)) return true;
  if (!ipv4.test(host) || host.includes('/')) return false;
  const [a, b] = host.split('.').map(Number) as [number, number];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export const localHostSchema = z.string().trim().toLowerCase().refine(isPrivateHost, 'Vul het lokale adres in, bv. 192.168.0.40');

export const meterKinds = ['estimate', 'shelly', 'tasmota', 'fixed'] as const;
export type MeterKind = (typeof meterKinds)[number];

const watts = z.number().min(0).max(20_000).nullable().default(null);
export const meterInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Geef een naam').max(60),
    kind: z.enum(meterKinds),
    host: localHostSchema.nullable().default(null),
    /** estimate: verbruik in rust; fixed: verbruik als het aan staat. */
    watts,
    /** estimate: verbruik onder volle belasting. */
    maxWatts: watts,
    /** fixed: uren per dag dat het aan staat. */
    hoursPerDay: z.number().min(0).max(24, 'Een dag heeft 24 uur').nullable().default(null),
    active: z.boolean().default(true),
  })
  .refine((m) => (m.kind !== 'shelly' && m.kind !== 'tasmota') || !!m.host, 'Vul het adres van de slimme stekker in')
  .refine((m) => (m.kind !== 'estimate' && m.kind !== 'fixed') || m.watts !== null, 'Vul het verbruik in watt in')
  .refine((m) => m.kind !== 'estimate' || (m.maxWatts !== null && m.maxWatts >= (m.watts ?? 0)), 'Het hoogste verbruik moet minstens zo groot zijn als het verbruik in rust')
  .refine((m) => m.kind !== 'fixed' || m.hoursPerDay !== null, 'Vul in hoeveel uur per dag het aan staat');
export type MeterInput = z.infer<typeof meterInputSchema>;

export interface EnergyMeter extends MeterInput {
  id: number;
  /** Laatste meting in watt. */
  now: number | null;
  error: string | null;
}

export const energySettingsSchema = z.object({
  /** Euro per kWh, alles inbegrepen. */
  price: z.number().min(0, 'De prijs kan niet negatief zijn').max(5, 'Vul de prijs per kWh in euro in, bv. 0,35'),
});
export type EnergySettings = z.infer<typeof energySettingsSchema>;

export const energyPeriods = ['day', 'week', 'month', 'year'] as const;
export type EnergyPeriod = (typeof energyPeriods)[number];

export interface EnergyReport {
  period: EnergyPeriod;
  /** Eerste en laatste dag van de periode. */
  from: string;
  to: string;
  price: number;
  nowWatts: number | null;
  /** kWh per uur ("HH"), dag (JJJJ-MM-DD) of maand (JJJJ-MM). */
  buckets: { key: string; kwh: number }[];
  total: number;
  /** Vorige periode, tot hetzelfde moment als de huidige. */
  previous: number;
  meters: (EnergyMeter & { kwh: number })[];
  /** Gemiddeld verbruik in watt over de uren die echt gemeten zijn (laatste 7 dagen). */
  averageWatts: number | null;
}
