import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface OrbitNode {
  id: string;
  label?: string;
  /** Stand op de baan in graden (0 = rechts). */
  angle: number;
  ring: 0 | 1 | 2;
  tone?: 'accent' | 'success' | 'warning' | 'danger' | 'muted';
}

const RINGS = [0.48, 0.7, 0.92]; // straal als deel van de halve breedte

const toneClass: Record<NonNullable<OrbitNode['tone']>, string> = {
  accent: 'bg-accent ',
  success: 'bg-success ',
  warning: 'bg-warning ',
  danger: 'bg-danger ',
  muted: 'bg-line-strong',
};

/**
 * De centrale "server met alles eromheen"-weergave: een kern in het midden,
 * drie banen en knooppunten (sites, toestellen) erop. Staat stil: draaiende tekst wordt wazig.
 */
export function OrbitScene({ nodes = [], center, className }: { nodes?: OrbitNode[]; center?: ReactNode; className?: string }) {
  return (
    <div className={cn('relative aspect-square w-full', className)}>
      {RINGS.map((r, i) => (
        <div
          key={r}
          className="absolute rounded-full border border-line-strong"
          style={{
            inset: `${(1 - r) * 50}%`,
            borderStyle: i === 1 ? 'dashed' : 'solid',
            borderColor: i === 0 ? 'color-mix(in oklab, var(--accent) 35%, transparent)' : undefined,
            opacity: 1 - i * 0.22,
          }}
        />
      ))}

      {/* knooppunten op hun baan */}
      {[0, 1, 2].map((ring) => (
        <div
          key={ring}
          className="absolute inset-0"
        >
          {nodes
            .filter((n) => n.ring === ring)
            .map((n) => {
              const rad = (n.angle * Math.PI) / 180;
              const radius = RINGS[ring]! * 50;
              return (
                <div
                  key={n.id}
                  className="absolute"
                  style={{ left: `${50 + Math.cos(rad) * radius}%`, top: `${50 + Math.sin(rad) * radius}%` }}
                >
                  <div
                    className="-translate-x-1/2 -translate-y-1/2"
                  >
                    {n.label ? (
                      <div className="glass flex items-center gap-1.5 rounded-full py-1 pr-2.5 pl-2 text-[11px] font-medium whitespace-nowrap text-fg">
                        <span className={cn('size-1.5 rounded-full', toneClass[n.tone ?? 'muted'])} />
                        {n.label}
                      </div>
                    ) : (
                      <span className={cn('block size-2 rounded-full', toneClass[n.tone ?? 'accent'])} />
                    )}
                  </div>
                </div>
              );
            })}
        </div>
      ))}

      {/* kern */}
      <div className="absolute inset-[33%] grid place-items-center">
        <div className="absolute inset-0 rounded-full border border-accent/50 motion-safe:animate-[pulse-ring_3.2s_ease-out_infinite]" />
        {/* verlooprand rond de kern */}
        <div className="absolute -inset-[3px] rounded-full bg-[linear-gradient(135deg,var(--accent-3),var(--accent))]" />
        <div className="relative grid size-full place-items-center rounded-full bg-surface-solid ">
          {center}
        </div>
      </div>
    </div>
  );
}
