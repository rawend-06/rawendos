import { useEffect } from 'react';
import { toast } from '@/components/ui/Toaster';
import { errorMessage } from '@/lib/api';

interface Entry {
  id: number;
  run: () => Promise<void>;
}

/** Laatste acties die nog ongedaan kunnen (knop in de melding of Ctrl+Z). */
let stack: Entry[] = [];
let nextId = 1;

/**
 * Toont een melding met "Ongedaan maken" en onthoudt de actie voor Ctrl+Z.
 * `undo` zet alles terug (bv. een verwijderde taak terugzetten).
 */
export function undoable(message: string, undo: () => Promise<unknown> | unknown) {
  const id = nextId++;
  const entry: Entry = {
    id,
    run: async () => {
      stack = stack.filter((e) => e.id !== id);
      try {
        await undo();
        toast.info('Ongedaan gemaakt.');
      } catch (error) {
        toast.error(errorMessage(error));
      }
    },
  };
  stack = [...stack.slice(-19), entry];
  toast.success(message, { label: 'Ongedaan maken', run: () => void entry.run() });
}

function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
}

/** Ctrl/⌘+Z buiten tekstvakken: laatste actie ongedaan maken. */
export function useUndoShortcut() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z' || isTyping(e.target)) return;
      const last = stack.at(-1);
      if (!last) return;
      e.preventDefault();
      void last.run();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
