import { useId } from 'react';

/** Kleine trendlijn zonder assen, naast een getal. Geen eigen betekenis zonder dat getal. */
export function Sparkline({ values, max, color = 'var(--accent)', height = 36, className }: { values: number[]; max?: number; color?: string; height?: number; className?: string }) {
  const id = useId();
  const w = 120;
  if (values.length < 2) return <div className={className} style={{ height }} aria-hidden />;
  const top = max ?? Math.max(...values, 1);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, height - 2 - (Math.min(v, top) / top) * (height - 4)] as const);
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className={className} style={{ height }} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.25} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={`${d}L${w},${height}L0,${height}Z`} fill={`url(#${id})`} />
      <path d={d} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}
