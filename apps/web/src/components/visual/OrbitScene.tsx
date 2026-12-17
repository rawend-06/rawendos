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
const SPEED = ['80s', '120s', '160s'];

const toneClass: Record<NonNullable<OrbitNode['tone']>, string> = {
  accent: 'bg-accent shadow-[0_0_16px_var(--accent)]',
  success: 'bg-success shadow-[0_0_14px_var(--success)]',
  warning: 'bg-warning shadow-[0_0_14px_var(--warning)]',
  danger: 'bg-danger shadow-[0_0_14px_var(--danger)]',
  muted: 'bg-line-strong',
};

/**
 * De centrale "server met alles eromheen"-weergave: een kern in het midden,
 * drie banen die traag draaien en knooppunten (sites, toestellen) erop.
 * Fase 0 toont alleen de vorm; vanaf fase 1 komen hier echte sites en live gegevens.
 */
export function OrbitScene({ nodes = [], center, className }: { nodes?: OrbitNode[]; center?: ReactNode; className?: string }) {
  return (
    <div className={cn('relative aspect-square w-full', className)}>
      {/* zachte gloed achter de kern */}
      <div className="absolute inset-[22%] rounded-full bg-[radial-gradient(circle,var(--bg-glow-1),transparent_70%)] blur-2xl" />

      {RINGS.map((r, i) => (
        <div
          key={r}
          className="absolute rounded-full border border-line-strong"
          style={{
            inset: `${(1 - r) * 50}%`,
            borderStyle: i === 1 ? 'dashed' : 'solid',
            opacity: 1 - i * 0.2,
          }}
        />
      ))}

      {/* knooppunten draaien mee met hun baan, maar de labels blijven rechtop */}
      {[0, 1, 2].map((ring) => (
        <div
          key={ring}
          className="absolute inset-0 motion-safe:animate-[orbit-spin_linear_infinite]"
          style={{ animationDuration: SPEED[ring], animationDirection: ring === 1 ? 'reverse' : 'normal' }}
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
                    className="-translate-x-1/2 -translate-y-1/2 motion-safe:animate-[orbit-spin_linear_infinite]"
                    style={{ animationDuration: SPEED[ring], animationDirection: ring === 1 ? 'normal' : 'reverse' }}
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
      <div className="absolute inset-[34%] grid place-items-center">
        <div className="absolute inset-0 rounded-full border border-accent/40 motion-safe:animate-[pulse-ring_3.2s_ease-out_infinite]" />
        <div className="glass-strong relative grid size-full place-items-center rounded-full">{center}</div>
      </div>
    </div>
  );
}
