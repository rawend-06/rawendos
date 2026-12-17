import type { BlockDevice, MetricsSnapshot, ProcessList, SystemInfo } from '@rawendos/shared';

/**
 * Bron van systeemgegevens. Er zijn er twee:
 *  - LinuxCollector: leest de echte server uit (/proc, /sys, lsblk)
 *  - DemoCollector: nagebootste gegevens om op een laptop te ontwikkelen
 * Elke uitkomst draagt `source`, zodat de app demo-gegevens altijd als demo toont.
 */
export interface Collector {
  start(): Promise<void>;
  stop(): void;
  snapshot(): MetricsSnapshot | null;
  system(): Promise<SystemInfo>;
  disks(): Promise<BlockDevice[]>;
  processes(): Promise<ProcessList>;
}

/** Hoe vaak de agent meet (ms). */
export const SAMPLE_INTERVAL = 2000;
