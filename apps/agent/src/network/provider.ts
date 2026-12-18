import type { BlockedInfo, FirewallRuleInput, FirewallStatus, Listener, MeterKind, NetworkInfo, PingResult, ScanResult, SpeedResult } from '@rawendos/shared';

/** Alles rond het thuisnetwerk. Twee uitvoeringen: de echte server en een nagebootste (demo). */
export interface NetworkProvider {
  info(): Promise<NetworkInfo>;
  ping(): Promise<PingResult>;
  speedtest(): Promise<SpeedResult>;
  scan(): Promise<ScanResult>;
  wake(mac: string): Promise<void>;
  listeners(): Promise<Listener[]>;
  firewall(): Promise<FirewallStatus>;
  setFirewall(enabled: boolean): Promise<FirewallStatus>;
  addRule(rule: FirewallRuleInput): Promise<FirewallStatus>;
  removeRule(id: string): Promise<FirewallStatus>;
  blocked(): Promise<BlockedInfo>;
  /** Huidig verbruik van een slimme stekker in watt. */
  readMeter(kind: Extract<MeterKind, 'shelly' | 'tasmota'>, host: string): Promise<number>;
}
