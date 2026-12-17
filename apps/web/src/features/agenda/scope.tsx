import { useSyncExternalStore } from 'react';
import type { EditScope } from '@rawendos/shared';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';

interface Pending {
  title: string;
  resolve: (scope: EditScope | null) => void;
}

let pending: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Vraagt bij een herhalende afspraak welke keren je bedoelt. `null` = geannuleerd. */
export function askScope(title: string): Promise<EditScope | null> {
  return new Promise((resolve) => {
    pending?.resolve(null);
    pending = { title, resolve };
    emit();
  });
}

const close = (scope: EditScope | null) => {
  pending?.resolve(scope);
  pending = null;
  emit();
};

export function ScopeHost() {
  const current = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => pending,
  );
  return (
    <Dialog open={!!current} onOpenChange={(o) => !o && close(null)} title={current?.title ?? ''} description="Dit is een herhalende afspraak.">
      <div className="grid gap-2">
        <Button variant="secondary" onClick={() => close('this')} className="justify-start">
          Alleen deze keer
        </Button>
        <Button variant="secondary" onClick={() => close('following')} className="justify-start">
          Deze en alle volgende keren
        </Button>
        <Button variant="secondary" onClick={() => close('all')} className="justify-start">
          Alle keren
        </Button>
        <Button variant="ghost" onClick={() => close(null)}>
          Annuleren
        </Button>
      </div>
    </Dialog>
  );
}
