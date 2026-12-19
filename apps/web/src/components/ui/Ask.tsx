import { useSyncExternalStore } from 'react';
import { Button } from './Button';
import { Dialog } from './Dialog';

interface Question {
  title: string;
  text?: string;
  /** Tekst op de knop die doorgaat. */
  action?: string;
  /** Rode knop, voor wat je niet zomaar terugdraait. */
  danger?: boolean;
}

// De vraag blijft bewaard tijdens het sluiten, zodat de tekst niet wegvalt terwijl het venster verdwijnt.
let state: { question: Question; open: boolean } = { question: { title: '' }, open: false };
let answer: ((ok: boolean) => void) | null = null;
const listeners = new Set<() => void>();

const show = (next: typeof state) => {
  state = next;
  listeners.forEach((l) => l());
};

/** Vraagt "weet je het zeker?" in een eigen venster: `if (!(await ask({ … }))) return;` */
export function ask(question: Question): Promise<boolean> {
  answer?.(false);
  return new Promise((resolve) => {
    answer = resolve;
    show({ question, open: true });
  });
}

const close = (ok: boolean) => {
  const resolve = answer;
  answer = null;
  show({ ...state, open: false });
  resolve?.(ok);
};

/** Eén keer in de app: toont de vraag van `ask`. */
export function AskHost() {
  const { question, open } = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close(false)} title={question.title} description={question.text} className="sm:w-[min(92vw,27rem)]">
      <div className="flex justify-end gap-2 max-sm:[&>*]:flex-1">
        <Button autoFocus onClick={() => close(false)}>
          Annuleren
        </Button>
        <Button variant={question.danger === false ? 'primary' : 'danger'} onClick={() => close(true)}>
          {question.action ?? 'Verwijderen'}
        </Button>
      </div>
    </Dialog>
  );
}
