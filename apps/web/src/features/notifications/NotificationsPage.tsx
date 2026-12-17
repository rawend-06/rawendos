import { CheckCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { useUser } from '@/features/auth/queries';
import { cn } from '@/lib/cn';
import { NotificationList } from './NotificationList';
import { useClearNotifications, useMarkAllRead, useNotifications } from './queries';

export function NotificationsPage() {
  const { role } = useUser();
  const { data, isLoading } = useNotifications();
  const markAll = useMarkAllRead();
  const clear = useClearNotifications();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [confirmClear, setConfirmClear] = useState(false);

  const items = (data?.items ?? []).filter((n) => filter === 'all' || !n.readAt);

  return (
    <>
      <PageHeader
        title="Meldingen"
        description={
          role === 'admin'
            ? 'Wat er gebeurde op je server, zoals een volle schijf of een te warme processor.'
            : 'Je meldingen. Herinneringen voor agenda en taken komen hier later bij.'
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={<CheckCheck className="size-4" />} onClick={() => markAll.mutate(undefined)} disabled={!data?.unread}>
              Alles gelezen
            </Button>
            <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => setConfirmClear(true)} disabled={!data?.items.length}>
              Alles wissen
            </Button>
          </div>
        }
      />

      <div className="mb-3 inline-flex shrink-0 self-start rounded-full bg-sunken p-1" role="tablist" aria-label="Filter">
        {(
          [
            ['all', 'Alle'],
            ['unread', `Ongelezen${data?.unread ? ` (${data.unread})` : ''}`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={filter === id}
            onClick={() => setFilter(id)}
            className={cn('h-8 rounded-full px-4 text-[13px] font-medium transition-colors', filter === id ? 'bg-brand text-white' : 'text-muted hover:text-fg')}
          >
            {label}
          </button>
        ))}
      </div>

      <Card className="flex-1">
        <CardBody className="pt-4">
          {isLoading ? <div className="h-24 animate-pulse rounded-2xl bg-sunken" /> : <NotificationList items={items} />}
        </CardBody>
      </Card>

      <p className="mt-2 hidden shrink-0 text-[12.5px] text-subtle sm:block">Per soort aan- en uitzetten en pushmeldingen op je gsm komen in fase 7.</p>

      <Dialog open={confirmClear} onOpenChange={setConfirmClear} title="Alle meldingen wissen?" description="Ze zijn daarna weg en komen niet terug.">
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmClear(false)}>
            Annuleren
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              clear.mutate(undefined);
              setConfirmClear(false);
            }}
          >
            Alles wissen
          </Button>
        </div>
      </Dialog>
    </>
  );
}
