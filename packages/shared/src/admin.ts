import { notificationSettingsSchema } from './notifications';
import { z } from 'zod';
import { agendaSettingsSchema, expenseSettingsSchema, tomorrowSettingsSchema } from './personal';
import type { MetricsSource } from './metrics';

/**
 * Fase 3: bestanden, terminal en onderhoud van de server.
 * Alles hier is alleen voor de beheerder.
 */

// ---------------------------------------------------------------- bestanden

export type FileType = 'file' | 'dir' | 'link' | 'other';

export interface FileEntry {
  name: string;
  /** Absoluut pad op de server. */
  path: string;
  type: FileType;
  size: number;
  modifiedAt: number;
  /** Rechten als octaal getal, bv. "644". */
  mode: string;
  /** Waar een link naar wijst. */
  target: string | null;
  hidden: boolean;
}

export interface FileRoot {
  path: string;
  label: string;
}

export interface DirListing {
  source: MetricsSource;
  path: string;
  /** De hoofdmap waarin dit pad ligt. */
  root: string;
  parent: string | null;
  entries: FileEntry[];
}

export interface FileContent {
  path: string;
  content: string;
  size: number;
  modifiedAt: number;
  binary: boolean;
  tooLarge: boolean;
}

export interface TrashItem {
  id: string;
  name: string;
  originalPath: string;
  deletedAt: number;
  size: number;
  type: FileType;
}

export interface FileSearchResult {
  entries: FileEntry[];
  /** Er waren meer resultaten dan getoond. */
  truncated: boolean;
}

const fileName = z
  .string()
  .trim()
  .min(1, 'Vul een naam in')
  .max(255, 'Te lange naam')
  .refine((n) => !n.includes('/') && !n.includes('\0') && n !== '.' && n !== '..', 'Een naam mag geen / bevatten');

export const fileNameSchema = fileName;
export const absolutePathSchema = z.string().min(1).max(4096).refine((p) => p.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(p), 'Ongeldig pad');

export const createFileSchema = z.object({ dir: absolutePathSchema, name: fileName, kind: z.enum(['file', 'dir']) });
export const writeFileSchema = z.object({ path: absolutePathSchema, content: z.string().max(5 * 1024 * 1024), expectedModifiedAt: z.number().optional() });
export const moveFileSchema = z.object({ from: absolutePathSchema, to: absolutePathSchema });
export const chmodSchema = z.object({ path: absolutePathSchema, mode: z.string().regex(/^[0-7]{3,4}$/, 'Gebruik drie cijfers, bv. 644') });
export const pathOnlySchema = z.object({ path: absolutePathSchema });

// ---------------------------------------------------------------- terminal

export type TerminalTarget = { kind: 'host' } | { kind: 'container'; container: string };

export const terminalTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('host') }),
  z.object({ kind: z.literal('container'), container: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/) }),
]);

export interface TerminalSession {
  id: string;
  title: string;
  target: TerminalTarget;
  source: MetricsSource;
  createdAt: number;
  lastInputAt: number;
  /** Sluit vanzelf na zoveel ms zonder invoer. */
  idleLimit: number;
}

/** Berichten over de WebSocket van de terminal. */
export type TerminalClientMessage = { type: 'input'; data: string } | { type: 'resize'; cols: number; rows: number };
export type TerminalServerMessage = { type: 'output'; data: string } | { type: 'exit'; reason: string };

export const quickCommandSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().trim().min(1, 'Vul een naam in').max(40),
  command: z.string().min(1, 'Vul een commando in').max(2000),
});
export type QuickCommand = z.infer<typeof quickCommandSchema>;

/** Bevestigen wie je bent voor gevoelige dingen (terminal, herstarten, prullenbak leegmaken). */
export const confirmIdentitySchema = z.object({
  password: z.string().min(1, 'Vul je wachtwoord in').max(256),
  code: z.string().trim().max(32).optional(),
});
export type ConfirmIdentityInput = z.infer<typeof confirmIdentitySchema>;

export interface ConfirmStatus {
  /** Tot wanneer de bevestiging geldt (ms), of null. */
  confirmedUntil: number | null;
  twoFactor: boolean;
}

// ---------------------------------------------------------------- voorkeuren

export const prefSchemas = {
  'files.favorites': z.array(z.string().min(1).max(4096)).max(50),
  'terminal.commands': z.array(quickCommandSchema).max(40),
  'terminal.fontSize': z.number().int().min(9).max(28),
  'agenda.settings': agendaSettingsSchema,
  'tomorrow.settings': tomorrowSettingsSchema,
  'expenses.settings': expenseSettingsSchema,
  'notifications.settings': notificationSettingsSchema,
} as const;
/** Voorkeuren van beheeronderdelen; de rest mag elke gebruiker hebben. */
export const adminPrefKeys = ['files.favorites', 'terminal.commands', 'terminal.fontSize'] as const;
export type PrefKey = keyof typeof prefSchemas;
export const prefKeys = Object.keys(prefSchemas) as PrefKey[];
export type PrefValue<K extends PrefKey> = z.infer<(typeof prefSchemas)[K]>;

// ---------------------------------------------------------------- onderhoud

export type HealthStatus = 'ok' | 'warning' | 'error' | 'unknown';

export interface HealthItem {
  id: string;
  label: string;
  status: HealthStatus;
  detail: string;
}

export interface HealthReport {
  source: MetricsSource;
  checkedAt: number;
  items: HealthItem[];
}

export interface PackageUpdate {
  name: string;
  from: string | null;
  to: string;
}

export interface UpdatesInfo {
  source: MetricsSource;
  packages: PackageUpdate[];
  rebootRequired: boolean;
  /** Mag de agent updates installeren (sudo zonder wachtwoord)? */
  canInstall: boolean;
}

/** RawendOS zelf: welke versie draait er, en wat is er nieuw op GitHub? */
export interface PanelInfo {
  /** Geïnstalleerd met deploy/install.sh; anders kan het niet vanzelf bijgewerkt worden. */
  installed: boolean;
  version: string | null;
  builtAt: number | null;
  /** Titels van de wijzigingen die nog niet geïnstalleerd zijn. */
  changes: string[];
  updating: boolean;
  message: string | null;
}

export const maintenanceTasks = ['updates', 'cleanup', 'reboot'] as const;
export type MaintenanceTask = (typeof maintenanceTasks)[number];
