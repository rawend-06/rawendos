import { Children, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useMediaQuery } from '@/lib/use-media-query';
import { cn } from '@/lib/cn';
import { useActiveTabInView } from '@/lib/useActiveTabInView';

/**
 * Kaarten naast of onder elkaar.
 * - Laptop (lg en breder): een raster dat de hele hoogte vult; `className` bepaalt de kolommen en rijen.
 * - Gsm en tablet: alle kaarten onder elkaar, elk zo hoog als haar inhoud; de pagina scrollt.
 * - Gsm met `focus` (lijst en detail, bv. notities): één kaart tegelijk, met de namen erboven om te wisselen.
 */
export function Deck({ children, className, labels, focus, start = 0 }: { children: ReactNode; className?: string; labels?: string[]; /** Op gsm naar deze kaart schuiven telkens `focus.key` verandert. */ focus?: { index: number; key: number }; /** Met welke kaart je op gsm begint. */ start?: number }) {
  const wide = useMediaQuery('(min-width: 1024px)');
  const items = Children.toArray(children).filter(Boolean);
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(start);
  const bar = useActiveTabInView(String(index));

  const ready = items.length > start;
  useLayoutEffect(() => {
    // De kaart kan later komen dan de eerste weergave (gegevens die nog laden).
    if (!wide && start && ready) track.current?.scrollTo({ left: start * track.current.clientWidth, behavior: 'instant' });
  }, [wide, ready]); // eslint-disable-line react-hooks/exhaustive-deps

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

  if (!focus) {
    return (
      <div className="flex shrink-0 flex-col gap-3">
        {items.map((child, i) => (
          <div key={i} className="flex min-w-0 flex-col">
            {child}
          </div>
        ))}
      </div>
    );
  }

  const go = (i: number) => track.current?.scrollTo({ left: i * track.current.clientWidth, behavior: 'smooth' });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {items.length > 1 && (
        <div ref={bar} className="-mx-1 flex shrink-0 gap-0.5 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="Kaarten">
          {items.map((_, i) => (
            <button
              type="button"
              key={i}
              role="tab"
              aria-selected={index === i}
              onClick={() => go(i)}
              className={cn(
                'relative h-9 shrink-0 grow px-2 text-[13px] font-medium whitespace-nowrap transition-colors',
                'after:absolute after:inset-x-2 after:bottom-0 after:h-[3px] after:rounded-full after:transition-[background-color,transform] after:duration-300',
                index === i ? 'text-fg after:bg-accent' : 'text-subtle after:scale-x-50 after:bg-transparent',
              )}
            >
              {labels?.[i] ?? `Kaart ${i + 1}`}
            </button>
          ))}
        </div>
      )}
      <div ref={track} className="-mx-1 flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map((child, i) => (
          <div key={i} className="flex h-full w-full shrink-0 snap-center snap-always flex-col px-1 [&>*]:h-auto [&>*]:max-h-full [&>*]:min-h-0">
            {child}
          </div>
        ))}
      </div>
    </div>
  );
}
