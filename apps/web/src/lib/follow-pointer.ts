import type { PointerEvent } from 'react';

/** Geeft de plaats van de muis door aan de CSS, voor het licht dat meebeweegt. */
export function followPointer(e: PointerEvent<HTMLElement>) {
  if (e.pointerType !== 'mouse') return;
  const box = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--mx', `${e.clientX - box.left}px`);
  e.currentTarget.style.setProperty('--my', `${e.clientY - box.top}px`);
}
