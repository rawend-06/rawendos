import { useEffect, useRef } from 'react';

/** Schuift een tabbalk zo dat het gekozen tabblad in beeld staat, zonder de pagina zelf te verschuiven. */
export function useActiveTabInView(value: string) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = ref.current;
    const tab = bar?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!bar || !tab) return;
    const b = bar.getBoundingClientRect();
    const t = tab.getBoundingClientRect();
    bar.scrollLeft += t.left + t.width / 2 - (b.left + b.width / 2);
  }, [value]);
  return ref;
}
