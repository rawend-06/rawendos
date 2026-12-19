import { useEffect, useRef } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useNav } from './nav';

function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

/**
 * Sneltoetsen op de laptop:
 *  Ctrl/⌘+K of /  → zoeken
 *  g + letter     → naar een pagina
 *  +              → snel iets toevoegen
 *  ?              → overzicht van alle sneltoetsen
 */
export function useGlobalShortcuts(handlers: { openPalette: () => void; openAdd: () => void; openHelp: () => void }) {
  const navigate = useNavigate();
  const { items } = useNav();
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const pendingG = useRef<number | null>(null);
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    const clearG = () => {
      if (pendingG.current) window.clearTimeout(pendingG.current);
      pendingG.current = null;
    };

    const onKey = (e: KeyboardEvent) => {
      // In de terminal hoort Ctrl+K bij de shell (bash, nano); Cmd+K op een Mac opent wel het zoekvenster.
      const shellKey = e.ctrlKey && !!(e.target as HTMLElement | null)?.closest?.('.xterm');
      if ((e.ctrlKey || e.metaKey) && !shellKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        ref.current.openPalette();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      // Niet reageren terwijl een venster open is.
      if (document.querySelector('[role="dialog"]')) return;

      if (pendingG.current) {
        const item = itemsRef.current.find((n) => n.key === e.key.toLowerCase());
        clearG();
        if (item) {
          e.preventDefault();
          void navigate({ to: item.path });
        }
        return;
      }
      if (e.key === 'g') {
        pendingG.current = window.setTimeout(clearG, 1200);
      } else if (e.key === '/') {
        e.preventDefault();
        ref.current.openPalette();
      } else if (e.key === '+') {
        e.preventDefault();
        ref.current.openAdd();
      } else if (e.key === '?') {
        e.preventDefault();
        ref.current.openHelp();
      }
    };

    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      clearG();
    };
  }, [navigate]);
}
