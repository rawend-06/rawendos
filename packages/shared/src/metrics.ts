import { z } from 'zod';

/**
 * Gegevens over de server. De agent levert ze, de API geeft ze door aan de app.
 * `source` zegt altijd waar ze vandaan komen: 'linux' = echte server, 'demo' = nagebootst.
 */
export type MetricsSource = 'linux' | 'demo';

export interface CpuMetrics {
  /** Totaal gebruik in procent (0-100). */
  usage: number;
  /** Gebruik per kern in procent. */
  cores: number[];
  load: [number, number, number];
}

export interface MemoryMetrics {
  total: number;
  used: number;
  available: number;
  swapTotal: number;
  swapUsed: number;
}

export interface TemperatureSensor {
  label: string;
  celsius: number;
}

export interface NetworkInterfaceRate {
  name: string;
  rxPerSec: number;
  txPerSec: number;
  rxTotal: number;
  txTotal: number;
  /** Geen echte netwerkkaart (Docker, VPN, ...). */
  virtual?: boolean;
}

export interface FilesystemUsage {
  mount: string;
  device: string;
  type: string;
  size: number;
  used: number;
  free: number;
}

export interface MetricsSnapshot {
  source: MetricsSource;
  time: number;
  uptime: number;
  cpu: CpuMetrics;
  memory: MemoryMetrics;
  /** Processortemperatuur in °C (null als er geen sensor is). */
  cpuTemp: number | null;
  temperatures: TemperatureSensor[];
  network: {
    rxPerSec: number;
    txPerSec: number;
    interfaces: NetworkInterfaceRate[];
  };
  disk: {
    readPerSec: number;
    writePerSec: number;
  };
  filesystems: FilesystemUsage[];
}

export interface NetworkCard {
  name: string;
  mac: string | null;
  addresses: string[];
  /** Linksnelheid in Mbit/s, als bekend. */
  speed: number | null;
  up: boolean;
  virtual: boolean;
}

export interface SystemInfo {
  source: MetricsSource;
  hostname: string;
  os: string;
  kernel: string;
  arch: string;
  cpuModel: string;
  cpuCores: number;
  cpuThreads: number;
  memoryTotal: number;
  bootTime: number;
  networkCards: NetworkCard[];
}

export interface BlockDevice {
  name: string;
  path: string;
  kind: 'disk' | 'part' | 'other';
  size: number;
  model: string | null;
  /** SSD, HDD of onbekend. */
  media: 'ssd' | 'hdd' | 'unknown';
  transport: string | null;
  fsType: string | null;
  mount: string | null;
  used: number | null;
  free: number | null;
  /** Alleen bij schijven: ruimte die niet in een partitie zit. */
  unallocated: number | null;
  children: BlockDevice[];
}

export interface ProcessInfo {
  pid: number;
  name: string;
  command: string;
  user: string;
  cpu: number;
  memory: number;
  state: string;
}

export interface ProcessList {
  source: MetricsSource;
  time: number;
  total: number;
  processes: ProcessInfo[];
}

// ---------------------------------------------------------------- geschiedenis

export const historyRanges = ['5m', '1h', '24h', '7d'] as const;
export type HistoryRange = (typeof historyRanges)[number];

export interface HistoryPoint {
  t: number;
  cpu: number;
  mem: number;
  temp: number | null;
  rx: number;
  tx: number;
  read: number;
  write: number;
}

export interface MetricsHistory {
  range: HistoryRange;
  points: HistoryPoint[];
}

/** Wat de live-stream (SSE) als status meegeeft. */
export interface AgentStatus {
  online: boolean;
  source: MetricsSource | null;
  error: string | null;
}

// ---------------------------------------------------------------- meldingen

export type NotificationLevel = 'info' | 'success' | 'warning' | 'danger';

export interface AppNotification {
  id: number;
  kind: string;
  level: NotificationLevel;
  title: string;
  body: string;
  createdAt: number;
  readAt: number | null;
}

// ---------------------------------------------------------------- widgets

export const dashboardWidgetIds = ['server', 'network', 'disks', 'quick', 'system'] as const;
export const serverWidgetIds = ['cpu', 'memory', 'temperature', 'network', 'diskio', 'cores', 'system', 'disks', 'processes', 'maintenance'] as const;

export const widgetSizeSchema = z.enum(['normal', 'wide']);
export type WidgetSize = z.infer<typeof widgetSizeSchema>;

export const widgetLayoutSchema = z.object({
  widgets: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        visible: z.boolean(),
        size: widgetSizeSchema,
      }),
    )
    .max(50),
});
export type WidgetLayout = z.infer<typeof widgetLayoutSchema>;

export const layoutKeys = ['dashboard', 'server'] as const;
export type LayoutKey = (typeof layoutKeys)[number];
