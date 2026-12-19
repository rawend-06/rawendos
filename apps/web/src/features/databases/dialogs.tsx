import { Link } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Archive, Download, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { newDbSchema, type CreatedDb, type DbServer } from '@rawendos/shared';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { isCancelled } from '@/features/admin/confirm';
import { JobLog } from '@/features/hosting/parts';
import { useJob } from '@/features/hosting/queries';
import { InfoRow, LoadError, Skeleton } from '@/features/network/parts';
import { Select } from '@/features/personal/ui';
import { errorMessage } from '@/lib/api';
import { bytes, shortDateTime } from '@/lib/format';
import { shortName, useDbActions, useDbBackups, type Target } from './queries';

export function NewDbDialog({ open, onOpenChange, servers, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; servers: DbServer[]; onCreated: (t: Target) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Nieuwe database" description="Met een eigen gebruiker, die alleen aan deze database kan.">
      <NewDbForm servers={servers.filter((s) => s.engine !== 'sqlite' && s.running)} onCreated={onCreated} onClose={() => onOpenChange(false)} />
    </Dialog>
  );
}

function NewDbForm({ servers, onCreated, onClose }: { servers: DbServer[]; onCreated: (t: Target) => void; onClose: () => void }) {
  const { create } = useDbActions();
  const [server, setServer] = useState(servers[0]?.id ?? '');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<CreatedDb | null>(null);

  if (!servers.length) {
    return (
      <p className="text-[13.5px] leading-relaxed text-muted">
        Er draait nog geen PostgreSQL of MariaDB. Installeer er een bij{' '}
        <Link to="/apps" className="font-medium text-accent">
          Apps
        </Link>
        , dan kan je hier databases maken.
      </p>
    );
  }
  if (made) {
    return (
      <div className="space-y-4">
        <p className="rounded-2xl bg-warning/12 p-3 text-[13px] text-warning">Bewaar het wachtwoord nu. Je ziet het hierna niet meer.</p>
        <div className="glass-inset rounded-2xl px-4 py-2">
          <InfoRow label="Database" value={made.name} copy />
          <InfoRow label="Gebruiker" value={made.user} copy />
          <InfoRow label="Wachtwoord" value={made.password} copy />
          <InfoRow label="Poort" value={String(made.port)} copy />
        </div>
        <Button
          variant="primary"
          className="w-full"
          onClick={() => {
            onCreated({ server, database: made.name });
            onClose();
          }}
        >
          Ik heb het bewaard
        </Button>
      </div>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = newDbSchema.safeParse({ server, name });
    if (!parsed.success) return setError(parsed.error.issues[0]!.message);
    setError(null);
    create.mutate(parsed.data, { onSuccess: setMade, onError: (err) => isCancelled(err) || setError(errorMessage(err)) });
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <Select label="Waar" value={server} onChange={(e) => setServer(e.target.value)}>
        {servers.map((s) => (
          <option key={s.id} value={s.id}>
            {s.label}
          </option>
        ))}
      </Select>
      <Field label="Naam" value={name} onChange={(e) => setName(e.target.value)} placeholder="bv. mijn_site" autoFocus autoCapitalize="none" spellCheck={false} error={error} hint="Kleine letters, cijfers en _" />
      <Button type="submit" variant="primary" className="w-full" loading={create.isPending} disabled={!name.trim()}>
        Maken
      </Button>
    </form>
  );
}

export function BackupsDialog({ open, onOpenChange, target }: { open: boolean; onOpenChange: (o: boolean) => void; target: Target | null }) {
  const { data, error } = useDbBackups(open);
  const { backup, removeBackup } = useDbActions();
  const qc = useQueryClient();
  const [jobId, setJobId] = useState<string | null>(null);
  const job = useJob(jobId);

  useEffect(() => {
    if (job?.state === 'done') void qc.invalidateQueries({ queryKey: ['databases', 'backups'] });
  }, [job?.state, qc]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Backups" description="Van al je databases. Download er af en toe een naar je laptop." className="sm:w-[min(92vw,36rem)]">
      <div className="space-y-4">
        <Button variant="primary" className="w-full" icon={<Archive className="size-4" />} disabled={!target} loading={backup.isPending || job?.state === 'running'} onClick={() => backup.mutate(target!, { onSuccess: (j) => setJobId(j.id) })}>
          <span className="truncate">{target ? `Backup maken van ${shortName(target.database)}` : 'Kies eerst een database'}</span>
        </Button>
        {jobId && job?.state !== 'done' && <JobLog job={job} className="h-40" />}
        {!data ? (
          error ? (
            <LoadError error={error} />
          ) : (
            <Skeleton />
          )
        ) : !data.length ? (
          <p className="py-4 text-center text-[13px] text-muted">Nog geen backups.</p>
        ) : (
          <ul className="space-y-1">
            {data.map((b) => (
              <li key={b.id} className="flex items-center gap-1 rounded-2xl px-2 py-1.5 hover:bg-sunken">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-medium">{shortName(b.database)}</p>
                  <p className="truncate text-[12px] text-subtle">
                    {shortDateTime(b.createdAt)} · {bytes(b.size)}
                    {b.server !== 'sqlite' && ` · ${b.server}`}
                  </p>
                </div>
                <Button size="icon" variant="ghost" aria-label={`Backup van ${shortName(b.database)} downloaden`} icon={<Download className="size-4" />} onClick={() => location.assign(`/api/databases/backups/${encodeURIComponent(b.id)}`)} />
                <Button size="icon" variant="ghost" aria-label={`Backup van ${shortName(b.database)} wissen`} icon={<Trash2 className="size-4" />} onClick={async () => (await ask({ title: 'Deze backup wissen?', text: 'Dit kan je niet ongedaan maken.', action: 'Wissen' })) && removeBackup.mutate(b.id)} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
