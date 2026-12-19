import { Link } from '@tanstack/react-router';
import { ArrowUpCircle, Database, Dices, ExternalLink, Info, KeyRound, Play, RotateCw, Settings2, Square, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { checkAppValues, installAppSchema, type AppDef, type AppField, type AppList, type AppStatus } from '@rawendos/shared';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { isCancelled } from '@/features/admin/confirm';
import { JobLog } from '@/features/hosting/parts';
import { useJob } from '@/features/hosting/queries';
import { InfoRow, Skeleton } from '@/features/network/parts';
import { Select, SwitchRow } from '@/features/personal/ui';
import { errorMessage } from '@/lib/api';
import { shortDateTime } from '@/lib/format';
import { AppStateBadge, appUrl } from './AppsPage';
import { randomPassword, useAppActions, useAppValues } from './queries';

export function AppDialog({ def, list, onClose }: { def: AppDef | null; list: AppList | undefined; onClose: () => void }) {
  return (
    <Dialog open={!!def} onOpenChange={(o) => !o && onClose()} title={def?.name ?? 'App'} description={def?.description} className="sm:w-[min(92vw,34rem)]">
      {def && <AppDetail key={def.id} def={def} list={list} />}
    </Dialog>
  );
}

function AppDetail({ def, list }: { def: AppDef; list: AppList | undefined }) {
  const status = list?.apps.find((a) => a.id === def.id);
  const { refresh } = useAppActions();
  const [jobId, setJobId] = useState<string | null>(null);
  const [configuring, setConfiguring] = useState(false);
  const job = useJob(jobId);
  const finished = !!job && job.state !== 'running';

  useEffect(() => {
    if (finished) refresh();
  }, [finished]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!status) return <Skeleton />;

  // Tijdens een taak, en bij een fout erna, staat het verslag centraal.
  if (jobId && job?.state !== 'done') {
    return (
      <div className="space-y-3">
        <JobLog job={job} className="h-72" />
        {job?.state === 'failed' ? (
          <Button className="w-full" onClick={() => setJobId(null)}>
            Terug
          </Button>
        ) : (
          <p className="text-[12.5px] text-subtle">Je mag dit venster sluiten. Je krijgt een melding als een installatie klaar is.</p>
        )}
      </div>
    );
  }
  const start = (id: string) => {
    setConfiguring(false);
    setJobId(id);
  };
  if (status.state === 'none' || configuring) return <InstallForm def={def} status={status} onJob={start} onBack={configuring ? () => setConfiguring(false) : undefined} />;
  return <Manage def={def} status={status} host={list!.host} onJob={start} onConfigure={() => setConfiguring(true)} />;
}

// ---------------------------------------------------------------- installeren

function InstallForm({ def, status, onJob, onBack }: { def: AppDef; status: AppStatus; onJob: (id: string) => void; onBack?: () => void }) {
  const again = status.state !== 'none';
  const current = useAppValues(def.id, again);
  if (again && current.isPending) return <Skeleton />;
  return <FormFields def={def} status={status} initial={current.data ?? {}} onJob={onJob} onBack={onBack} />;
}

function FormFields({ def, status, initial, onJob, onBack }: { def: AppDef; status: AppStatus; initial: Record<string, string>; onJob: (id: string) => void; onBack?: () => void }) {
  const { install } = useAppActions();
  const [port, setPort] = useState(String(status.port ?? def.port));
  const [domain, setDomain] = useState(status.domain ?? '');
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(def.fields.map((f) => [f.key, initial[f.key] ?? f.default ?? ''])));
  const [error, setError] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = installAppSchema.safeParse({ port: Number(port), domain: domain.trim() || null, values });
    if (!parsed.success) return setError(parsed.error.issues[0]!.message);
    const checked = checkAppValues(def, values);
    if ('error' in checked) return setError(checked.error);
    setError(null);
    install.mutate({ id: def.id, input: parsed.data }, { onSuccess: (j) => onJob(j.id), onError: (err) => isCancelled(err) || setError(errorMessage(err)) });
  };

  return (
    <form onSubmit={submit} className="space-y-4" autoComplete="off">
      {(def.notes.length > 0 || status.hasData) && (
        <ul className="space-y-1.5 rounded-2xl bg-accent-soft p-3.5 text-[13px] text-muted">
          {status.hasData && !onBack && (
            <Note>Er staan nog gegevens van de vorige installatie. Die blijven behouden{def.fields.some((f) => f.type === 'password') ? '; vul hetzelfde wachtwoord in als toen' : ''}.</Note>
          )}
          {def.notes.map((n) => (
            <Note key={n}>{n}</Note>
          ))}
        </ul>
      )}
      {def.fields.map((f) => (
        <ValueField key={f.key} field={f} value={values[f.key]!} onChange={(v) => setValues((all) => ({ ...all, [f.key]: v }))} />
      ))}
      <div className={def.web ? 'grid grid-cols-[110px_1fr] gap-3' : ''}>
        <Field label="Poort" type="number" inputMode="numeric" min={1} max={65535} value={port} disabled={def.fixedPort} onChange={(e) => setPort(e.target.value)} />
        {def.web && <Field label="Domein (mag leeg)" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="bv. films.jouwnaam.be" autoCapitalize="none" spellCheck={false} />}
      </div>
      {def.web && <p className="-mt-2 text-[12.5px] text-subtle">Zonder domein open je de app alleen in je eigen netwerk. Met een domein regelt RawendOS https; het domein moet al naar je server wijzen.</p>}
      {error && (
        <p role="alert" className="text-[13px] text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        {onBack && (
          <Button variant="ghost" onClick={onBack}>
            Terug
          </Button>
        )}
        <Button type="submit" variant="primary" className="flex-1" loading={install.isPending}>
          {onBack ? 'Opnieuw instellen' : 'Installeren'}
        </Button>
      </div>
      <p className="text-center text-[12.5px]">
        <a href={def.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
          Meer over {def.name} <ExternalLink className="size-3" />
        </a>
      </p>
    </form>
  );
}

const Note = ({ children }: { children: React.ReactNode }) => (
  <li className="flex gap-2">
    <Info className="mt-0.5 size-4 shrink-0 text-accent" />
    <span>{children}</span>
  </li>
);

function ValueField({ field: f, value, onChange }: { field: AppField; value: string; onChange: (v: string) => void }) {
  if (f.type === 'switch') return <SwitchRow label={f.label} hint={f.hint} checked={value === 'true'} onChange={(v) => onChange(String(v))} />;
  if (f.type === 'select')
    return (
      <Select label={f.label} value={value} onChange={(e) => onChange(e.target.value)}>
        {f.options!.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </Select>
    );
  return (
    <div className="flex items-end gap-2">
      <Field label={f.label} type="password" autoComplete="new-password" value={value} onChange={(e) => onChange(e.target.value)} className="min-w-0 flex-1" placeholder="Minstens 8 tekens" />
      <Button className="!h-11" icon={<Dices className="size-4" />} onClick={() => onChange(randomPassword())} title="Sterk wachtwoord maken">
        Maak er een
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------- beheren

function Manage({ def, status: s, host, onJob, onConfigure }: { def: AppDef; status: AppStatus; host: string | null; onJob: (id: string) => void; onConfigure: () => void }) {
  const { action, remove, secrets } = useAppActions();
  const [removing, setRemoving] = useState(false);
  const url = appUrl(def, s, host);
  const own = s.state !== 'external';
  const run = (a: 'start' | 'stop' | 'restart' | 'update') => action.mutate({ id: def.id, action: a }, { onSuccess: (j) => onJob(j.id) });
  const busy = (a: string) => action.isPending && action.variables.action === a;
  const drop = async (purge: boolean) => {
    if (purge && !(await ask({ title: `Alle gegevens van ${def.name} wissen?`, text: 'Dit kan je niet ongedaan maken.', action: 'Definitief wissen' }))) return;
    remove.mutate({ id: def.id, purge }, { onSuccess: (j) => onJob(j.id) });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <AppStateBadge status={s} />
        {url && (
          <a href={url} target="_blank" rel="noreferrer" className="ml-auto">
            <Button size="sm" variant="primary" icon={<ExternalLink className="size-4" />}>
              Openen
            </Button>
          </a>
        )}
        {(def.id === 'postgresql' || def.id === 'mariadb') && s.state !== 'stopped' && (
          <Link to="/databases" className="ml-auto">
            <Button size="sm" variant="primary" icon={<Database className="size-4" />}>
              Naar Databases
            </Button>
          </Link>
        )}
      </div>
      <div className="glass-inset rounded-2xl px-4 py-2">
        {s.domain && <InfoRow label="Domein" value={s.domain} copy />}
        <InfoRow label={def.web ? 'In je netwerk' : 'Adres'} value={s.port ? (host ? `${host}:${s.port}` : `poort ${s.port}`) : null} copy />
        {s.installedAt && <InfoRow label="Geïnstalleerd" value={shortDateTime(s.installedAt)} />}
        {s.containers.length > 0 && <InfoRow label={s.containers.length === 1 ? 'Container' : 'Containers'} value={s.containers.map((c) => c.name).join(', ')} />}
      </div>
      {!own ? (
        <p className="text-[13px] leading-relaxed text-muted">Deze app stond al op je server en is niet via RawendOS geïnstalleerd. Beheer ze bij Containers.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            {s.state === 'running' ? (
              <Button icon={<Square className="size-4" />} loading={busy('stop')} onClick={() => run('stop')}>
                Stoppen
              </Button>
            ) : (
              <Button variant="primary" icon={<Play className="size-4" />} loading={busy('start')} onClick={() => run('start')}>
                Starten
              </Button>
            )}
            <Button icon={<RotateCw className="size-4" />} loading={busy('restart')} disabled={s.state !== 'running'} onClick={() => run('restart')}>
              Herstarten
            </Button>
            <Button icon={<ArrowUpCircle className="size-4" />} loading={busy('update')} onClick={() => run('update')}>
              Bijwerken
            </Button>
            <Button icon={<Settings2 className="size-4" />} onClick={onConfigure}>
              Opnieuw instellen
            </Button>
          </div>
          {def.fields.some((f) => f.type === 'password') &&
            (secrets.data ? (
              <div className="glass-inset rounded-2xl px-4 py-2">
                {secrets.data.map((x) => (
                  <InfoRow key={x.label} label={x.label} value={x.value} copy />
                ))}
              </div>
            ) : (
              <Button variant="ghost" className="w-full" icon={<KeyRound className="size-4" />} loading={secrets.isPending} onClick={() => secrets.mutate(def.id)}>
                Wachtwoord tonen
              </Button>
            ))}
          {removing ? (
            <div className="space-y-2.5 rounded-2xl border border-danger/25 bg-danger/8 p-3.5">
              <p className="text-[13px] text-muted">De gegevens bewaren? Dan staat alles er nog als je {def.name} later opnieuw installeert.</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" loading={remove.isPending && !remove.variables.purge} onClick={() => drop(false)}>
                  Verwijderen, gegevens bewaren
                </Button>
                <Button size="sm" variant="danger" loading={remove.isPending && remove.variables.purge} onClick={() => drop(true)}>
                  Alles wissen
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setRemoving(false)}>
                  Annuleren
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="ghost" className="w-full !text-danger" icon={<Trash2 className="size-4" />} onClick={() => setRemoving(true)}>
              Verwijderen
            </Button>
          )}
        </>
      )}
    </div>
  );
}
