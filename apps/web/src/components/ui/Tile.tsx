import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export type Tone = 'violet' | 'indigo' | 'blue' | 'cyan' | 'teal' | 'green' | 'amber' | 'orange' | 'rose' | 'pink' | 'slate';

/** Tailwind moet de klassen letterlijk zien, daarom een vaste lijst. */
export const toneClass: Record<Tone, string> = {
  violet: 'tone-violet',
  indigo: 'tone-indigo',
  blue: 'tone-blue',
  cyan: 'tone-cyan',
  teal: 'tone-teal',
  green: 'tone-green',
  amber: 'tone-amber',
  orange: 'tone-orange',
  rose: 'tone-rose',
  pink: 'tone-pink',
  slate: 'tone-slate',
};

/** Gekleurde tegel met een icoon erin; `soft` = lichte tint in plaats van vol verloop. Zonder `tone` telt de kleur van de omgeving. */
export function Tile({ tone, size = 36, soft, children, className }: { tone?: Tone; size?: number; soft?: boolean; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn('grid shrink-0 place-items-center', soft ? 'tile-soft' : 'tile', tone && toneClass[tone], className)}
      style={{ width: size, height: size, borderRadius: size * 0.32 }}
      aria-hidden
    >
      <span className="grid place-items-center [&_svg]:size-[1em]" style={{ fontSize: Math.round(size * 0.5) }}>
        {children}
      </span>
    </span>
  );
}
