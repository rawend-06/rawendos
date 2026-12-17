import { useCallback, useState } from 'react';

/** Breedte en hoogte van een element, bijgehouden met een ResizeObserver. */
export function useElementSize<T extends HTMLElement>() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [observer] = useState(() =>
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver((entries) => {
          const r = entries[0]?.contentRect;
          if (r) setSize({ width: Math.floor(r.width), height: Math.floor(r.height) });
        }),
  );
  const ref = useCallback(
    (node: T | null) => {
      observer?.disconnect();
      if (node) {
        const r = node.getBoundingClientRect();
        setSize({ width: Math.floor(r.width), height: Math.floor(r.height) });
        observer?.observe(node);
      }
    },
    [observer],
  );
  return [ref, size] as const;
}

/** Breedte van een element. */
export function useElementWidth<T extends HTMLElement>() {
  const [ref, size] = useElementSize<T>();
  return [ref, size.width] as const;
}
