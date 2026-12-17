import { AnimatePresence, motion } from 'motion/react';
import { CircleAlert, CircleCheck, Info } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { cn } from '@/lib/cn';

type ToastTone = 'success' | 'error' | 'info';
export interface ToastAction {
  label: string;
  run: () => void;
}
interface Toast {
  id: number;
  tone: ToastTone;
  message: string;
  action?: ToastAction;
}

// Klein, eigen meldingssysteem: overal aan te roepen met toast.success(...).
let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const dismiss = (id: number) => {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
};

function push(tone: ToastTone, message: string, duration = 4000, action?: ToastAction) {
  const id = nextId++;
  toasts = [...toasts.slice(-3), { id, tone, message, action }];
  emit();
  setTimeout(() => dismiss(id), action ? Math.max(duration, 7000) : duration);
  return id;
}

export const toast = {
  success: (message: string, action?: ToastAction) => push('success', message, 4000, action),
  error: (message: string) => push('error', message, 6000),
  info: (message: string, action?: ToastAction) => push('info', message, 4000, action),
  dismiss,
};

const icons = { success: CircleCheck, error: CircleAlert, info: Info };
const colors = { success: 'text-success', error: 'text-danger', info: 'text-accent' };

export function Toaster() {
  const items = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => toasts,
  );

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[60] flex flex-col items-center gap-2 px-4 lg:bottom-6 lg:items-end lg:px-6"
      aria-live="polite"
    >
      <AnimatePresence initial={false}>
        {items.map((t) => {
          const Icon = icons[t.tone];
          return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}
              transition={{ type: 'spring', damping: 26, stiffness: 380 }}
              className="glass-strong pointer-events-auto flex max-w-sm items-center gap-2.5 rounded-2xl py-3 pr-3 pl-4 text-sm"
              role={t.tone === 'error' ? 'alert' : 'status'}
            >
              <Icon className={cn('size-[18px] shrink-0', colors[t.tone])} />
              <span className="min-w-0 flex-1 text-fg">{t.message}</span>
              {t.action && (
                <button
                  onClick={() => {
                    dismiss(t.id);
                    t.action!.run();
                  }}
                  className="shrink-0 rounded-xl px-2.5 py-1 text-[13px] font-semibold text-accent transition-colors hover:bg-accent-soft"
                >
                  {t.action.label}
                </button>
              )}
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
