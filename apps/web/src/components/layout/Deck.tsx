import { Children, useEffect, useRef, useState, type ReactNode } from 'react';
import { useMediaQuery } from '@/lib/use-media-query';
import { cn } from '@/lib/cn';

/**
 * Kaarten die altijd binnen het scherm passen.
 * - Laptop (lg en breder): een raster dat de hele hoogte vult; `className` bepaalt de kolommen en rijen.
 * - Gsm en tablet: één kaart per scherm, opzij vegen, met puntjes eronder.
 * De pagina zelf scrollt dus nooit.
 */
export function Deck({ children, className, labels, focus }: { children: ReactNode; className?: string; labels?: string[]; /** Op gsm naar deze kaart schuiven telkens `focus.key` verandert. */ focus?: { index: number; key: number } }) {
  const wide = useMediaQuery('(min-width: 1024px)');
  const items = Children.toArray(children).filter(Boolean);
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const el = track.current;
    if (!el || wide) return;
    const onScroll = () => setIndex(Math.round(el.scrollLeft / el.clientWidth));
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [wide]);

  useEffect(() => {
    if (!focus || wide || !focus.key) return;
    track.current?.scrollTo({ left: focus.index * track.current.clientWidth, behavior: 'smooth' });
  }, [focus?.key, focus?.index, wide]); // eslint-disable-line react-hooks/exhaustive-deps

  if (wide) return <div className={cn('grid min-h-0 flex-1 gap-3', className)}>{items}</div>;

  const go = (i: number) => track.current?.scrollTo({ left: i * track.current.clientWidth, behavior: 'smooth' });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      <div ref={track} className="-mx-1 flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map((child, i) => (
          <div key={i} className="flex h-full w-full shrink-0 snap-center snap-always flex-col px-1 [&>*]:min-h-0 [&>*]:flex-1">
            {child}
          </div>
        ))}
      </div>
      {items.length > 1 && (
        <div className="flex shrink-0 items-center justify-center gap-1.5" role="tablist" aria-label="Kaarten">
          {items.map((_, i) => (
            <button
              key={i}
              role="tab"
              aria-selected={index === i}
              aria-label={labels?.[i] ?? `Kaart ${i + 1}`}
              onClick={() => go(i)}
              className={cn('h-1.5 rounded-full transition-all duration-300', index === i ? 'w-5 bg-accent' : 'w-1.5 bg-line-strong')}
            />
          ))}
        </div>
      )}
    </div>
  );
}
