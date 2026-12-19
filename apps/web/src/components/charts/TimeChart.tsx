import { useId, useMemo, useRef, useState, type PointerEvent } from 'react';
import { useElementSize } from './use-element-width';

export interface Series<P> {
  key: string;
  label: string;
  /** CSS-kleur, bv. 'var(--series-1)'. */
  color: string;
  value: (point: P) => number | null;
}

interface Props<P extends { t: number }> {
  points: P[];
  series: Series<P>[];
  format: (value: number) => string;
  formatTime: (t: number) => string;
  height?: number;
  /** Vaste bovengrens, bv. 100 voor procenten. Anders afgerond op de data. */
  max?: number;
  /** Vlak onder de lijn (alleen bij één reeks). */
  area?: boolean;
  /** Beschrijving voor schermlezers. */
  label: string;
  empty?: string;
}

const BASE_PAD = { top: 10, right: 8, bottom: 22, left: 46 };

/** Mooie afronding van de bovengrens: 1, 2, 2.5 of 5 × 10^n. */
function niceMax(value: number) {
  if (value <= 0) return 1;
  const exp = 10 ** Math.floor(Math.log10(value));
  const f = value / exp;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * exp;
}

/**
 * Lijngrafiek over tijd. Eén y-as, dunne lijnen (2px), een rustig raster en
 * bij aanwijzen een kruisdraad met de waarden op dat moment.
 */
export function TimeChart<P extends { t: number }>({ points, series, format, formatTime, height: fixedHeight, max, area = true, label, empty = 'Nog geen metingen.' }: Props<P>) {
  // Zonder vaste hoogte vult de grafiek de ruimte die haar kaart heeft.
  const [ref, size] = useElementSize<HTMLDivElement>();
  const width = size.width;
  const height = fixedHeight ?? Math.max(90, size.height);
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const gradientId = useId();

  // Bij meerdere reeksen staat de legenda boven de grafiek, niet erover.
  const PAD = series.length > 1 ? { ...BASE_PAD, top: 28 } : BASE_PAD;

  const geo = useMemo(() => {
    if (!width || points.length < 2) return null;
    const t0 = points[0]!.t;
    const t1 = points[points.length - 1]!.t;
    const values = points.flatMap((p) => series.map((s) => s.value(p))).filter((v): v is number => v !== null && Number.isFinite(v));
    const top = max ?? niceMax(Math.max(...values, 0) * 1.1);
    const innerW = width - PAD.left - PAD.right;
    const innerH = height - PAD.top - PAD.bottom;
    const x = (t: number) => PAD.left + ((t - t0) / Math.max(1, t1 - t0)) * innerW;
    const y = (v: number) => PAD.top + innerH - (Math.min(v, top) / top) * innerH;

    const paths = series.map((s) => {
      let d = '';
      let open = false;
      for (const p of points) {
        const v = s.value(p);
        if (v === null || !Number.isFinite(v)) {
          open = false;
          continue;
        }
        d += `${open ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(v).toFixed(1)}`;
        open = true;
      }
      return d;
    });

    const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => top * f);
    const xTicks = width < 420 ? [t0, t1] : [t0, t0 + (t1 - t0) / 2, t1];
    return { x, y, paths, ticks, xTicks, top, innerH, baseline: PAD.top + innerH };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, series, width, height, max, PAD.top]);

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!geo || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const px = e.clientX - rect.left;
    let best = 0;
    let bestDist = Infinity;
    points.forEach((p, i) => {
      const d = Math.abs(geo.x(p.t) - px);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    setHover(best);
  };

  const hovered = hover !== null ? points[hover] : undefined;
  const last = points[points.length - 1];

  return (
    <div ref={ref} className={fixedHeight ? 'relative w-full' : 'relative h-full min-h-[90px] w-full max-lg:h-[180px]'} style={fixedHeight ? { height: fixedHeight } : undefined}>
      {series.length > 1 && (
        <div className="absolute top-0 right-0 flex gap-3 text-[11.5px] text-muted" aria-hidden>
          {series.map((s) => (
            <span key={s.key} className="flex items-center gap-1.5">
              <span className="h-0.5 w-3 rounded-full" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      )}

      {!geo ? (
        <div className="grid h-full place-items-center rounded-2xl border border-dashed border-line text-[12.5px] text-subtle">{empty}</div>
      ) : (
        <svg
          ref={svgRef}
          width={width}
          height={height}
          role="img"
          aria-label={`${label}. Laatste waarde: ${last ? series.map((s) => `${s.label} ${formatValue(s.value(last), format)}`).join(', ') : 'geen'}.`}
          className="touch-pan-y overflow-visible select-none"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={series[0]?.color} stopOpacity={0.22} />
              <stop offset="100%" stopColor={series[0]?.color} stopOpacity={0} />
            </linearGradient>
          </defs>

          {geo.ticks.map((v, i) => (
            <g key={i}>
              <line x1={PAD.left} x2={width - PAD.right} y1={geo.y(v)} y2={geo.y(v)} stroke="var(--line)" strokeDasharray={i === 0 ? undefined : '2 4'} />
              {i % 2 === 0 && (
                <text x={PAD.left - 8} y={geo.y(v)} dy="0.32em" textAnchor="end" className="fill-subtle text-[10.5px] tabular">
                  {format(v)}
                </text>
              )}
            </g>
          ))}
          {geo.xTicks.map((t, i) => (
            <text
              key={t}
              x={geo.x(t)}
              y={height - 6}
              textAnchor={i === 0 ? 'start' : i === geo.xTicks.length - 1 ? 'end' : 'middle'}
              className="fill-subtle text-[10.5px] tabular"
            >
              {formatTime(t)}
            </text>
          ))}

          {area && series.length === 1 && geo.paths[0] && (
            <path d={`${geo.paths[0]}L${geo.x(last!.t)},${geo.baseline}L${geo.x(points[0]!.t)},${geo.baseline}Z`} fill={`url(#${gradientId})`} />
          )}
          {geo.paths.map((d, i) => (
            <path key={series[i]!.key} d={d} fill="none" stroke={series[i]!.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          ))}

          {hovered && (
            <g>
              <line x1={geo.x(hovered.t)} x2={geo.x(hovered.t)} y1={PAD.top} y2={geo.baseline} stroke="var(--line-strong)" />
              {series.map((s) => {
                const v = s.value(hovered);
                return v === null ? null : (
                  <circle key={s.key} cx={geo.x(hovered.t)} cy={geo.y(v)} r={4} fill={s.color} stroke="var(--surface-solid)" strokeWidth={2} />
                );
              })}
            </g>
          )}
        </svg>
      )}

      {geo && hovered && (
        <div
          className="glass-strong pointer-events-none absolute top-2 z-10 min-w-36 rounded-xl px-3 py-2 text-[12px] shadow-lg"
          style={geo.x(hovered.t) > width / 2 ? { right: width - geo.x(hovered.t) + 12 } : { left: geo.x(hovered.t) + 12 }}
        >
          <p className="mb-1 text-subtle tabular">{formatTime(hovered.t)}</p>
          {series.map((s) => (
            <p key={s.key} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-muted">
                <span className="size-2 rounded-full" style={{ background: s.color }} />
                {s.label}
              </span>
              <span className="font-medium text-fg tabular">{formatValue(s.value(hovered), format)}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

const formatValue = (v: number | null, format: (n: number) => string) => (v === null ? '–' : format(v));
