import type { CSSProperties } from 'react';
import type { ColorName } from '@rawendos/shared';
import type { Tone } from '@/components/ui/Tile';

/** Kleuren voor agenda's, labels en categorieën: middentonen die in licht én donker leesbaar zijn. */
export const colorHex: Record<ColorName, string> = {
  blue: '#3b82f6',
  cyan: '#06b6d4',
  teal: '#14b8a6',
  green: '#22c55e',
  lime: '#84cc16',
  amber: '#f59e0b',
  orange: '#f97316',
  red: '#ef4444',
  pink: '#ec4899',
  violet: '#8b5cf6',
  slate: '#64748b',
};

export const colorLabel: Record<ColorName, string> = {
  blue: 'Blauw',
  cyan: 'Cyaan',
  teal: 'Blauwgroen',
  green: 'Groen',
  lime: 'Limoen',
  amber: 'Geel',
  orange: 'Oranje',
  red: 'Rood',
  pink: 'Roze',
  violet: 'Paars',
  slate: 'Grijs',
};

export const colorTone: Record<ColorName, Tone> = {
  blue: 'blue',
  cyan: 'cyan',
  teal: 'teal',
  green: 'green',
  lime: 'green',
  amber: 'amber',
  orange: 'orange',
  red: 'rose',
  pink: 'pink',
  violet: 'violet',
  slate: 'slate',
};

/** Zet de kleur als CSS-variabele --c; klassen gebruiken die dan (zie `.chip` hieronder). */
export const colorVar = (c: ColorName | null | undefined): CSSProperties => ({ ['--c' as string]: colorHex[c ?? 'blue'] });

/** Tinten op basis van --c: zacht vlak met een volle rand links. Tekst blijft in de gewone tekstkleur. */
export const chipClass = 'bg-[color-mix(in_oklab,var(--c)_18%,var(--surface-solid))] border-l-[3px] border-[var(--c)] text-fg';
export const dotClass = 'inline-block size-2.5 shrink-0 rounded-full bg-[var(--c)]';
