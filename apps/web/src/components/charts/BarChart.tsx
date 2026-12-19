import { useState } from 'react';
import { cn } from '@/lib/cn';

export interface Bar {
  key: string;
  /** Kort, onder de balk. */
  tick: string;
  /** Volledig, in het kadertje en voor schermlezers. */
  label: string;
  value: number;
  /** Extra regel in het kadertje, bv. de prijs. */
  detail?: string;
}

/**
 * Staafgrafiek met één kleur en één as. Vult de hoogte van haar kaart.
 * Aanwijzen of tikken toont de waarde; `highlight` is bv. vandaag.
 */
export function BarChart({ bars, format, label, highlight, every = 1 }: { bars: Bar[]; format: (v: number) => string; label: string; highlight?: string; /** Elke hoeveelste balk een datum krijgt. */ every?: number }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(...bars.map((b) => b.value), 0);
  const current = active === null ? null : bars[active];

  return (
    <figure className="relative flex h-full min-h-24 flex-col max-lg:h-[180px]" onPointerLeave={() => setActive(null)}>
      <p className="h-4 shrink-0 text-[10.5px] leading-none text-subtle tabular">{max > 0 ? format(max) : ''}</p>
      <div className="relative flex min-h-0 flex-1 items-stretch gap-[2px] border-b border-line bg-[linear-gradient(var(--line),var(--line))] bg-[length:100%_1px] bg-top bg-no-repeat" aria-hidden>
        {bars.map((b, i) => (
          <div key={b.key} className="flex min-w-0 flex-1 items-end justify-center" onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)}>
            <span
              className={cn('w-full max-w-7 rounded-t-[4px] bg-[var(--series-1)] transition-[opacity,height] duration-300', active !== null && active !== i && 'opacity-45', active === null && highlight && highlight !== b.key && 'opacity-60')}
              style={{ height: max > 0 && b.value > 0 ? `max(2px, ${(b.value / max) * 100}%)` : 0 }}
            />
          </div>
        ))}
        {max === 0 && <p className="absolute inset-0 grid place-items-center text-[12.5px] text-subtle">Nog geen metingen in deze periode.</p>}
      </div>
      <div className="flex h-5 shrink-0 gap-[2px] pt-1.5 text-center text-[10.5px] leading-none text-subtle tabular" aria-hidden>
        {bars.map((b, i) => (
          <span key={b.key} className={cn('flex-1 overflow-visible whitespace-nowrap', b.key === highlight && 'font-semibold text-fg')}>
            <span className="inline-block w-0 [&>span]:-translate-x-1/2 [&>span]:inline-block">
              <span>{i % every === 0 ? b.tick : ''}</span>
            </span>
          </span>
        ))}
      </div>
      {current && max > 0 && (
        <div
          className="glass-strong pointer-events-none absolute top-3 z-10 rounded-xl px-3 py-2 text-[12px] whitespace-nowrap shadow-lg"
          style={active! < bars.length / 2 ? { left: `${((active! + 1) / bars.length) * 100}%`, marginLeft: 6 } : { right: `${(1 - active! / bars.length) * 100}%`, marginRight: 6 }}
        >
          <p className="text-subtle">{current.label}</p>
          <p className="font-semibold text-fg tabular">{format(current.value)}</p>
          {current.detail && <p className="text-muted tabular">{current.detail}</p>}
        </div>
      )}
      {/* Een tabel negeert "height: 1px", daarom zit ze in een verborgen blok. */}
      <div className="sr-only">
        <table>
          <caption>{label}</caption>
          <tbody>
            {bars.map((b) => (
              <tr key={b.key}>
                <th>{b.label}</th>
                <td>
                  {format(b.value)} {b.detail}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
