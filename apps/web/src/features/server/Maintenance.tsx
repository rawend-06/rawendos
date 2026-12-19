import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, CircleHelp, Download, Eraser, FileText, Power, RefreshCw, Sparkles, Wrench, XCircle } from 'lucide-react';
import { useState } from 'react';
import type { HealthStatus, MaintenanceTask } from '@rawendos/shared';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Segmented } from '@/components/ui/Segmented';
import { toast } from '@/components/ui/Toaster';
import { isCancelled, withConfirm } from '@/features/admin/confirm';
import { startMaintenance, useHealth, useUpdates } from '@/features/admin/queries';
import { LogViewer } from '@/features/hosting/parts';
import { JobDialog } from '@/features/hosting/SiteDialogs';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { relativeTime } from '@/lib/format';
import { PanelUpdateDialog } from './PanelUpdate';

const statusIcon: Record<HealthStatus, React.ReactNode> = {
  ok: <CheckCircle2 className="size-4 text-success" />,
  warning: <AlertTriangle className="size-4 text-warning" />,
  error: <XCircle className="size-4 text-danger" />,
  unknown: <CircleHelp className="size-4 text-subtle" />,
};

const taskTitle: Record<MaintenanceTask, string> = { updates: 'Updates installeren', cleanup: 'Opruimen', reboot: 'Server herstarten' };

/** Gezondheid van de server en de knoppen die echt iets veranderen. */
export function MaintenanceCard() {
  const qc = useQueryClient();
  const health = useHealth();
  const [job, setJob] = useState<{ id: string; task: MaintenanceTask } | null>(null);
  const [ask, setAsk] = useState<MaintenanceTask | null>(null);
  const [logs, setLogs] = useState(false);
  const [panel, setPanel] = useState(false);
  const items = health.data?.items ?? [];
  const bad = items.filter((i) => i.status === 'error').length;
  const warn = items.filter((i) => i.status === 'warning').length;

  const run = async (task: MaintenanceTask) => {
    try {
      const started = await withConfirm(() => startMaintenance(task), 'De server herstarten vraagt een bevestiging.');
      setAsk(null);
      setJob({ id: started.id, task });
    } catch (e) {
      if (!isCancelled(e)) toast.error(errorMessage(e));
    }
  };

  return (
    <Card className="h-full">
      <CardHeader
        icon={<Wrench />}
        title="Onderhoud"
        description={health.data ? `Gecontroleerd ${relativeTime(health.data.checkedAt)}` : 'Gezondheid, updates en opruimen'}
        action={
          <div className="flex items-center gap-1.5">
            {health.data && <Badge tone={bad ? 'danger' : warn ? 'warning' : 'success'}>{bad ? `${bad} probleem` : warn ? `${warn} let op` : 'Alles goed'}</Badge>}
            <Button size="icon" variant="ghost" className="size-8" aria-label="Opnieuw controleren" onClick={() => qc.invalidateQueries({ queryKey: ['maintenance'] })}>
              <RefreshCw className={cn('size-4', health.isFetching && 'animate-spin')} />
            </Button>
          </div>
        }
      />
      <CardBody className="flex flex-col gap-3 pt-3">
        {health.isError && <p className="text-[13px] text-danger">{errorMessage(health.error)}</p>}
        {health.isLoading && <div className="h-40 animate-pulse rounded-2xl bg-sunken" />}
        <ul className="divide-y divide-line">
          {items.map((i) => (
            <li key={i.id} className="flex items-start gap-2.5 py-1.5">
              <span className="mt-0.5 shrink-0">{statusIcon[i.status]}</span>
              <span className="min-w-0 flex-1 text-[13px]">
                <span className="font-medium">{i.label}</span>
                <span className="block truncate text-[12px] text-subtle" title={i.detail}>
                  {i.detail}
                </span>
              </span>
            </li>
          ))}
        </ul>
        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button size="sm" icon={<Download className="size-3.5" />} onClick={() => setAsk('updates')}>
            Updates
          </Button>
          <Button size="sm" icon={<Eraser className="size-3.5" />} onClick={() => setAsk('cleanup')}>
            Opruimen
          </Button>
          <Button size="sm" icon={<FileText className="size-3.5" />} onClick={() => setLogs(true)}>
            Logs
          </Button>
          <Button size="sm" variant="danger" icon={<Power className="size-3.5" />} onClick={() => setAsk('reboot')}>
            Herstarten
          </Button>
          <Button size="sm" className="col-span-2" icon={<Sparkles className="size-3.5" />} onClick={() => setPanel(true)}>
            RawendOS bijwerken
          </Button>
        </div>
      </CardBody>

      <TaskDialog task={ask} onClose={() => setAsk(null)} onRun={run} />
      <JobDialog
        jobId={job?.id ?? null}
        title={job ? taskTitle[job.task] : ''}
        onClose={() => {
          setJob(null);
          void qc.invalidateQueries({ queryKey: ['maintenance'] });
        }}
      />
      <LogsDialog open={logs} onClose={() => setLogs(false)} />
      <PanelUpdateDialog open={panel} onClose={() => setPanel(false)} />
    </Card>
  );
}

function TaskDialog({ task, onClose, onRun }: { task: MaintenanceTask | null; onClose: () => void; onRun: (t: MaintenanceTask) => Promise<void> }) {
  const updates = useUpdates(task === 'updates');
  const [busy, setBusy] = useState(false);
  const info = updates.data;
  const go = async () => {
    if (!task) return;
    setBusy(true);
    await onRun(task);
    setBusy(false);
  };

  return (
    <Dialog open={!!task} onOpenChange={(o) => !o && onClose()} title={task ? taskTitle[task] : ''}>
      <div className="flex flex-col gap-4 text-[13.5px]">
        {task === 'updates' && (
          <>
            {updates.isLoading && <div className="h-24 animate-pulse rounded-2xl bg-sunken" />}
            {updates.isError && <p className="text-danger">{errorMessage(updates.error)}</p>}
            {info && (
              <>
                <p className="text-muted">
                  {info.packages.length ? `${info.packages.length} pakketten kunnen bijgewerkt worden.` : 'Alles is al bijgewerkt.'}
                  {info.rebootRequired && ' Na de vorige updates moet de server nog herstarten.'}
                </p>
                {!!info.packages.length && (
                  <ul className="max-h-52 divide-y divide-line overflow-y-auto rounded-2xl bg-sunken px-3 text-[12.5px]">
                    {info.packages.map((p) => (
                      <li key={p.name} className="flex justify-between gap-3 py-1.5">
                        <span className="truncate font-medium">{p.name}</span>
                        <span className="shrink-0 font-mono text-[11.5px] text-subtle">{p.to}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {!info.canInstall && <p className="rounded-2xl bg-warning/10 p-3 text-[12.5px] text-warning">De agent mag geen updates installeren. Zet de sudo-regel uit de handleiding op de server.</p>}
              </>
            )}
          </>
        )}
        {task === 'cleanup' && (
          <p className="text-muted">Ruimt ongebruikte Docker-images en bouwcache op, oude systeemlogs (ouder dan 14 dagen) en de pakketcache. Je websites en gegevens blijven staan.</p>
        )}
        {task === 'reboot' && (
          <p className="text-muted">
            De server start opnieuw op. Je websites, containers en RawendOS zelf zijn dan een minuut of twee niet bereikbaar. Je moet eerst bevestigen dat jij het bent.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Annuleren
          </Button>
          <Button
            variant={task === 'reboot' ? 'danger' : 'primary'}
            loading={busy}
            disabled={task === 'updates' && (!info || !info.packages.length || !info.canInstall)}
            onClick={go}
          >
            {task === 'reboot' ? 'Nu herstarten' : task === 'updates' ? 'Installeren' : 'Opruimen'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function LogsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [level, setLevel] = useState<'all' | 'errors'>('errors');
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title="Systeemlogs" description="Live uit journalctl" className="sm:w-[min(96vw,60rem)]">
      <div className="flex h-[70dvh] flex-col gap-3">
        <div className="self-start">
          <Segmented
            label="Welke logs"
            small
            value={level}
            onChange={setLevel}
            options={[
              { id: 'errors', label: 'Alleen fouten' },
              { id: 'all', label: 'Alles' },
            ]}
          />
        </div>
        <LogViewer url={open ? `/api/system/maintenance/logs?errors=${level === 'errors' ? 1 : 0}` : null} className="min-h-0 flex-1" empty={level === 'errors' ? 'Geen fouten gevonden. Mooi zo.' : 'Nog geen logregels.'} />
      </div>
    </Dialog>
  );
}
