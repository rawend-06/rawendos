import { motion } from 'motion/react';
import { useId, type ReactNode } from 'react';
import { toneClass, type Tone } from '@/components/ui/Tile';
import { cn } from '@/lib/cn';

export type Level = 'ok' | 'warning' | 'danger';

/** Bepaalt de toestand bij drempels; de kleur komt altijd samen met een woord. */
export const levelOf = (value: number | null, warn: number, danger: number): Level =>
  value === null ? 'ok' : value >= danger ? 'danger' : value >= warn ? 'warning' : 'ok';

export const levelLabel: Record<Level, string> = { ok: 'Normaal', warning: 'Hoog', danger: 'Kritiek' };

/** Bij "hoog" en "kritiek" wint de statuskleur van de eigen kleur van de meter. */
const toneFor = (tone: Tone, level: Level): Tone => (level === 'danger' ? 'rose' : level === 'warning' ? 'amber' : tone);

/** Ronde meter (0-100%) met het getal in het midden. */
export function RingMeter({
  value,
  level = 'ok',
  tone = 'violet',
  label,
  display,
  size = 112,
  stroke = 8,
  className,
}: {
  value: number | null;
  level?: Level;
  tone?: Tone;
  label: string;
  display: ReactNode;
  size?: number;
  stroke?: number;
  className?: string;
}) {
  const id = useId();
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = value === null ? 0 : Math.max(0, Math.min(100, value)) / 100;
  return (
    <div
      className={cn('relative grid shrink-0 place-items-center', toneClass[toneFor(tone, level)], className)}
      style={{ width: size, height: size }}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value ?? undefined}
    >
      <svg width={size} height={size} className="-rotate-90 overflow-visible">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" style={{ stopColor: 'var(--tone-2)' }} />
            <stop offset="100%" style={{ stopColor: 'var(--tone)' }} />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={`url(#${id})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          style={{ filter: 'drop-shadow(0 0 5px color-mix(in oklab, var(--tone) 55%, transparent))' }}
          initial={false}
          animate={{ strokeDashoffset: c * (1 - pct) }}
          transition={{ type: 'spring', stiffness: 80, damping: 20 }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{display}</div>
    </div>
  );
}

/** Horizontale balk (bv. schijfruimte). */
export function BarMeter({ value, level = 'ok', tone = 'violet', className }: { value: number; level?: Level; tone?: Tone; className?: string }) {
  return (
    <div className={cn('h-2 overflow-hidden rounded-full bg-sunken shadow-[inset_0_0_0_1px_var(--line)]', toneClass[toneFor(tone, level)], className)}>
      <motion.div
        className="h-full rounded-full bg-[linear-gradient(90deg,var(--tone-2),var(--tone))] shadow-[0_0_12px_-2px_var(--tone)]"
        initial={{ width: 0 }}
        animate={{ width: `${Math.max(0, Math.min(100, value))}%` }}
        transition={{ type: 'spring', stiffness: 90, damping: 22 }}
      />
    </div>
  );
}
