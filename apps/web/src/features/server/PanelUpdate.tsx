import { useQuery } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { PanelInfo } from '@rawendos/shared';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { toast } from '@/components/ui/Toaster';
import { isCancelled, withConfirm } from '@/features/admin/confirm';
import { api, errorMessage } from '@/lib/api';
import { relativeTime } from '@/lib/format';

/** RawendOS zelf bijwerken naar de nieuwste versie op GitHub. */
export function PanelUpdateDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [waiting, setWaiting] = useState(false);
  const from = useRef<string | null>(null);
  const info = useQuery({
    queryKey: ['maintenance', 'panel'],
    queryFn: () => api.get<PanelInfo>('/api/system/panel'),
    enabled: open || waiting,
    // Tijdens het bijwerken is de server even weg: rustig blijven vragen.
    refetchInterval: waiting ? 5000 : false,
    retry: waiting ? false : 1,
  });
  const p = info.data;
  const busy = waiting || !!p?.updating;

  useEffect(() => {
    if (!waiting || !p || p.updating || info.isError) return;
    if (p.version !== from.current) {
      toast.success('RawendOS is bijgewerkt.');
      setTimeout(() => window.location.reload(), 1500);
    } else if (p.message) {
      setWaiting(false);
      toast.error(p.message);
    }
  }, [waiting, p, info.isError]);

  const start = async () => {
    try {
      await withConfirm(() => api.post('/api/system/panel/update'), 'RawendOS bijwerken vraagt een bevestiging.');
      from.current = p?.version ?? null;
      setWaiting(true);
    } catch (e) {
      if (!isCancelled(e)) toast.error(errorMessage(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title="RawendOS bijwerken">
      <div className="flex flex-col gap-4 text-[13.5px]">
        {info.isLoading && <div className="h-20 animate-pulse rounded-2xl bg-sunken" />}
        {info.isError && !waiting && <p className="text-danger">{errorMessage(info.error)}</p>}
        {p && !p.installed && <p className="text-muted">Dit werkt op je server, als RawendOS daar met deploy/install.sh geïnstalleerd is. Hier draait een versie om aan te bouwen.</p>}
        {p?.installed && !busy && (
          <>
            <p className="text-muted">
              Versie <b className="font-mono font-medium text-fg">{p.version}</b>
              {p.builtAt && ` van ${relativeTime(p.builtAt)}`}. {p.changes.length ? `${p.changes.length === 30 ? '30 of meer' : p.changes.length} ${p.changes.length === 1 ? 'nieuwe wijziging' : 'nieuwe wijzigingen'}:` : 'Dit is de nieuwste versie.'}
            </p>
            {!!p.changes.length && (
              <ul className="max-h-52 divide-y divide-line overflow-y-auto rounded-2xl bg-sunken px-3 text-[12.5px]">
                {p.changes.map((c, i) => (
                  <li key={i} className="py-1.5">
                    {c}
                  </li>
                ))}
              </ul>
            )}
            {p.message && <p className="rounded-2xl bg-warning/10 p-3 text-[12.5px] text-warning">{p.message}</p>}
          </>
        )}
        {busy && (
          <p className="flex items-center gap-3 rounded-2xl bg-accent-soft p-3 text-muted">
            <Sparkles className="size-5 shrink-0 animate-pulse text-accent" />
            Bezig met bijwerken. Dit duurt een paar minuten; RawendOS is op het einde heel even weg. Je gegevens worden eerst bewaard, en lukt het niet, dan blijft de oude versie draaien.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Sluiten
          </Button>
          <Button variant="primary" disabled={!p?.installed || !p.changes.length} loading={busy} onClick={start}>
            Bijwerken
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
