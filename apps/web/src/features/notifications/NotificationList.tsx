import { AnimatePresence, motion } from 'motion/react';
import { BellOff, CircleAlert, CircleCheck, Info, OctagonAlert, X } from 'lucide-react';
import type { AppNotification, NotificationLevel } from '@rawendos/shared';
import { cn } from '@/lib/cn';
import { relativeTime } from '@/lib/format';
import { useMarkRead, useRemoveNotification } from './queries';

const levelStyle: Record<NotificationLevel, { icon: React.ReactNode; className: string; label: string }> = {
  info: { icon: <Info />, className: 'bg-accent-soft text-accent', label: 'Info' },
  success: { icon: <CircleCheck />, className: 'bg-success/10 text-success', label: 'Opgelost' },
  warning: { icon: <CircleAlert />, className: 'bg-warning/10 text-warning', label: 'Waarschuwing' },
  danger: { icon: <OctagonAlert />, className: 'bg-danger/10 text-danger', label: 'Probleem' },
};

export function NotificationList({ items, compact }: { items: AppNotification[]; compact?: boolean }) {
  const markRead = useMarkRead();
  const remove = useRemoveNotification();

  if (items.length === 0) {
    return (
      <div className="grid place-items-center gap-2 py-8 text-center">
        <BellOff className="size-6 text-subtle" />
        <p className="text-[13px] text-subtle">Geen meldingen. Alles rustig.</p>
      </div>
    );
  }

  return (
    <ul className="space-y-1.5">
      <AnimatePresence initial={false}>
        {items.map((n) => {
          const style = levelStyle[n.level];
          const unread = !n.readAt;
          return (
            <motion.li
              key={n.id}
              layout
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, x: 24, height: 0, marginTop: 0 }}
              transition={{ duration: 0.2 }}
              className={cn('group flex items-start gap-3 rounded-2xl border px-3 py-2.5', unread ? 'border-line-strong bg-surface-2' : 'border-transparent')}
            >
              <span className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl [&_svg]:size-4', style.className)} aria-label={style.label} role="img">
                {style.icon}
              </span>
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() => unread && markRead.mutate(n.id)}
                aria-label={unread ? `${n.title}, markeer als gelezen` : n.title}
              >
                <p className={cn('text-[13.5px]', unread ? 'font-semibold text-fg' : 'font-medium text-muted')}>
                  {unread && <span className="mr-1.5 inline-block size-1.5 -translate-y-0.5 rounded-full bg-accent" aria-hidden />}
                  {n.title}
                </p>
                {!compact && n.body && <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">{n.body}</p>}
                <p className="mt-0.5 text-[11.5px] text-subtle">{relativeTime(n.createdAt)}</p>
              </button>
              <button
                type="button"
                onClick={() => remove.mutate(n.id)}
                className="grid size-8 shrink-0 place-items-center rounded-lg text-subtle opacity-100 transition-[opacity,color,background-color] hover:bg-sunken hover:text-fg sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 pointer-coarse:opacity-100"
                aria-label={`Melding "${n.title}" wissen`}
              >
                <X className="size-4" />
              </button>
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ul>
  );
}
