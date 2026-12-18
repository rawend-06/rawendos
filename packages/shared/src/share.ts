import { z } from 'zod';

/** Delen tussen gsm en laptop: gedeeld klembord en bestanden met een link. */

export interface Clip {
  id: string;
  text: string;
  createdAt: number;
}

/** Hoe lang een deellink werkt. */
export const shareDurations = ['1h', '1d', '7d', '30d', 'never'] as const;
export type ShareDuration = (typeof shareDurations)[number];

const HOUR = 3600_000;
const durationMs: Record<ShareDuration, number | null> = { '1h': HOUR, '1d': 24 * HOUR, '7d': 7 * 24 * HOUR, '30d': 30 * 24 * HOUR, never: null };
export const shareExpiry = (d: ShareDuration, now = Date.now()) => (durationMs[d] === null ? null : now + durationMs[d]);

export interface SharedFile {
  id: string;
  name: string;
  type: string;
  size: number;
  createdAt: number;
  /** Deel van de link: /d/<token>. */
  token: string;
  /** Tot wanneer de link werkt; null = zonder einde. */
  expiresAt: number | null;
  /** Zelf stopgezet. */
  stopped: boolean;
  /** Hoe vaak de link geopend en het bestand gedownload is (door anderen). */
  views: number;
  downloads: number;
  lastViewedAt: number | null;
}

export interface ShareList {
  files: SharedFile[];
  /** Gebruikte en toegestane ruimte (bytes). */
  used: number;
  quota: number;
  /** Grootste bestand dat je mag uploaden (bytes). */
  maxFile: number;
}

export const isShareLive = (f: Pick<SharedFile, 'expiresAt' | 'stopped'>, now = Date.now()) => !f.stopped && (f.expiresAt === null || f.expiresAt > now);

/** Wat iemand met de link te zien krijgt. */
export interface PublicShare {
  name: string;
  type: string;
  size: number;
  expiresAt: number | null;
  sharedBy: string;
}

/** Bestandsnaam zonder pad of vreemde tekens, met behoud van de extensie. */
export function cleanFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop()!.normalize('NFC').replace(/[\u0000-\u001f\u007f<>:"|?*\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/^\.+/, '').trim();
  if (base.length <= 180) return base || 'bestand';
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 && base.length - dot <= 12 ? base.slice(dot) : '';
  return base.slice(0, 180 - ext.length) + ext;
}

export const shareNameSchema = z.string().trim().min(1, 'Geef een naam').max(200).transform(cleanFileName);

export const updateShareSchema = z.object({
  name: shareNameSchema.optional(),
  /** Nieuwe einddatum, gerekend vanaf nu; zet een gestopte link meteen weer aan. */
  expires: z.enum(shareDurations).optional(),
  stopped: z.boolean().optional(),
});
export type UpdateShareInput = z.infer<typeof updateShareSchema>;

export const clipTextSchema = z.string().min(1, 'Er is geen tekst').max(200_000, 'Deze tekst is te lang');

/** Persoonlijke sleutel waarmee de iPhone-opdracht iets mag toevoegen (en verder niets). */
export interface ShareKey {
  id: number;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
}
export interface CreatedShareKey extends ShareKey {
  /** Alleen nu te zien; de server bewaart enkel een hash. */
  key: string;
}
export const shareKeySchema = z.object({ name: z.string().trim().min(1, 'Geef een naam').max(40) });
