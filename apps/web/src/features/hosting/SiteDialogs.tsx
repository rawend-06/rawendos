import { useState } from 'react';
import type { BackupInfo } from '@rawendos/shared';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { toast } from '@/components/ui/Toaster';
import { errorMessage } from '@/lib/api';
import { bytes, shortDateTime } from '@/lib/format';
import { Dropzone } from './NewSiteDialog';
import { JobLog } from './parts';
import { useJob, useSiteMutations } from './queries';
import { summarize, toZip, uploadZip, type PickedFile } from './upload';

/** Volgt een lopende taak in een venster. */
export function JobDialog({ jobId, title, onClose }: { jobId: string | null; title: string; onClose: () => void }) {
  const job = useJob(jobId);
  const running = !job || job.state === 'running';
  return (
    <Dialog open={!!jobId} onOpenChange={(o) => !o && onClose()} title={title} description={running ? 'Je mag dit venster sluiten: het gaat gewoon verder en je krijgt een melding.' : undefined} className="sm:w-[min(94vw,36rem)]">
      <div className="flex flex-col gap-4">
        <JobLog job={job} className="h-72" />
        <div className="flex justify-end">
          <Button variant={running ? 'secondary' : 'primary'} onClick={onClose}>
            {running ? 'Op de achtergrond laten lopen' : 'Sluiten'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Nieuwe versie van een bestaande site uploaden. */
export function UpdateDialog({ site, open, onOpenChange, onStarted }: { site: string; open: boolean; onOpenChange: (o: boolean) => void; onStarted: (jobId: string) => void }) {
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const submit = async () => {
    if (!files.length) return;
    try {
      setBusy('Inpakken…');
      const blob = await toZip(files, setBusy);
      const job = await uploadZip(site, blob, (f) => setBusy(`Uploaden… ${Math.round(f * 100)}%`));
      setBusy(null);
      setFiles([]);
      onOpenChange(false);
      onStarted(job.id);
    } catch (error) {
      setBusy(null);
      toast.error(errorMessage(error));
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={`Nieuwe versie van ${site}`}
      description="Eerst wordt er automatisch een backup gemaakt. Beschermde bestanden zoals .env en data blijven staan."
      className="sm:w-[min(94vw,34rem)]"
    >
      <div className="flex flex-col gap-4">
        <Dropzone files={files} info={summarize(files)} onPick={setFiles} />
        <div className="flex items-center justify-end gap-2">
          {busy && <span className="mr-auto text-[13px] text-muted tabular">{busy}</span>}
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={!!busy}>
            Annuleren
          </Button>
          <Button variant="primary" onClick={submit} loading={!!busy} disabled={!files.length}>
            Uploaden
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export function RestoreDialog({ site, backup, onClose, onStarted }: { site: string; backup: BackupInfo | null; onClose: () => void; onStarted: (jobId: string) => void }) {
  const { restore } = useSiteMutations();
  return (
    <Dialog open={!!backup} onOpenChange={(o) => !o && onClose()} title="Backup terugzetten?">
      {backup && (
        <div className="flex flex-col gap-4">
          <p className="text-[14px] leading-relaxed text-muted">
            {site} gaat terug naar de versie van <strong className="text-fg">{shortDateTime(backup.createdAt)}</strong> ({bytes(backup.size)}). De huidige versie wordt eerst zelf als backup bewaard, dus je kan dit ongedaan maken.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Annuleren
            </Button>
            <Button
              variant="primary"
              loading={restore.isPending}
              onClick={async () => {
                try {
                  const job = await restore.mutateAsync({ name: site, id: backup.id });
                  onClose();
                  onStarted(job.id);
                } catch (error) {
                  toast.error(errorMessage(error));
                }
              }}
            >
              Terugzetten
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

export function DeleteDialog({ site, linked, open, onOpenChange, onDeleted }: { site: string; linked: boolean; open: boolean; onOpenChange: (o: boolean) => void; onDeleted: (jobId: string) => void }) {
  const { remove } = useSiteMutations();
  const [purge, setPurge] = useState(!linked);
  const [typed, setTyped] = useState('');
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`${site} verwijderen?`} description="De site gaat offline en haar domein wordt losgekoppeld. Containers van een Docker-app worden gestopt en verwijderd.">
      <div className="flex flex-col gap-4">
        {linked ? (
          <p className="rounded-2xl bg-sunken p-3 text-[13px] text-muted">Dit is een gekoppeld project: de bestanden blijven op de server staan.</p>
        ) : (
          <label className="flex items-start gap-3 rounded-2xl bg-sunken p-3 text-[13px]">
            <input type="checkbox" checked={purge} onChange={(e) => setPurge(e.target.checked)} className="mt-0.5 size-4 accent-[var(--accent)]" />
            <span>
              <span className="font-medium text-fg">Ook de bestanden weghalen</span>
              <span className="block text-muted">Ze gaan naar de map met backups (_verwijderd), dus je kan ze nog terughalen.</span>
            </span>
          </label>
        )}
        <label className="text-[13px] text-muted">
          Typ <strong className="font-mono text-fg">{site}</strong> om te bevestigen
          <input value={typed} onChange={(e) => setTyped(e.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-line bg-sunken px-3 font-mono text-[14px] text-fg outline-none focus:border-accent/60" autoComplete="off" />
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Annuleren
          </Button>
          <Button
            variant="danger"
            disabled={typed !== site}
            loading={remove.isPending}
            onClick={async () => {
              try {
                const job = await remove.mutateAsync({ name: site, purge: !linked && purge });
                onOpenChange(false);
                onDeleted(job.id);
              } catch (error) {
                toast.error(errorMessage(error));
              }
            }}
          >
            Verwijderen
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
