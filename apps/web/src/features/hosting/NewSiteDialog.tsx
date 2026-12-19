import { FolderOpen, FolderSearch, Link2, Upload, FileArchive } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { siteNameSchema, domainSchema, type ProjectCandidate } from '@rawendos/shared';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { bytes } from '@/lib/format';
import { JobLog, kindLabel } from './parts';
import { useJob, useProjects, useSiteMutations } from './queries';
import { fromDrop, fromInput, summarize, toZip, uploadZip, type PickedFile } from './upload';

/** Maakt van een map- of bestandsnaam een geldige sitenaam. */
export const toSiteName = (raw: string) =>
  raw
    .toLowerCase()
    .replace(/\.zip$/, '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

export type Mode = 'upload' | 'link';

export function NewSiteDialog({ open, start = 'upload', onOpenChange, onCreated }: { open: boolean; start?: Mode; onOpenChange: (o: boolean) => void; onCreated: (name: string) => void }) {
  const [mode, setMode] = useState<Mode>(start);
  useEffect(() => {
    if (open) setMode(start);
  }, [open, start]);
  const [name, setName] = useState('');
  const [domain, setDomain] = useState('');
  const [port, setPort] = useState('');
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [projectPath, setProjectPath] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ name?: string; domain?: string; port?: string }>({});
  const job = useJob(jobId);
  const { create, link } = useSiteMutations();
  const projects = useProjects(open && mode === 'link');

  const reset = () => {
    setName('');
    setDomain('');
    setPort('');
    setFiles([]);
    setProjectPath(null);
    setBusy(null);
    setJobId(null);
    setErrors({});
  };
  const close = (o: boolean) => {
    if (!o && busy) return;
    onOpenChange(o);
    if (!o) setTimeout(reset, 300);
  };

  const pick = (picked: PickedFile[]) => {
    if (!picked.length) return;
    setFiles(picked);
    if (!name) setName(toSiteName(picked.length === 1 ? picked[0]!.file.name : (picked[0]!.path.split('/')[0] ?? '')));
  };

  const validate = () => {
    const next: typeof errors = {};
    const n = siteNameSchema.safeParse(name);
    if (!n.success) next.name = n.error.issues[0]?.message;
    if (domain.trim() && !domainSchema.safeParse(domain).success) next.domain = 'Dit is geen geldig domein, bv. mijnsite.duckdns.org';
    if (port && !(Number(port) > 0 && Number(port) < 65536)) next.port = 'Een poort ligt tussen 1 en 65535.';
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const submit = async () => {
    if (!validate()) return;
    const input = { name: name.trim(), domain: domain.trim() || null, port: port ? Number(port) : null };
    try {
      if (mode === 'link') {
        if (!projectPath) return toast.error('Kies eerst een project.');
        setBusy('Koppelen…');
        const site = await link.mutateAsync({ ...input, path: projectPath });
        toast.success(`${site.name} is gekoppeld.`);
        if (site.notice) toast[site.notice.level](site.notice.text);
        onCreated(site.name);
        close(false);
        return;
      }
      if (!files.length) return toast.error('Kies eerst een map, bestanden of een .zip.');
      setBusy('Site aanmaken…');
      const site = await create.mutateAsync(input);
      onCreated(site.name);
      const blob = await toZip(files, setBusy);
      setBusy('Uploaden… 0%');
      const started = await uploadZip(site.name, blob, (f) => setBusy(`Uploaden… ${Math.round(f * 100)}%`));
      setBusy(null);
      setJobId(started.id);
    } catch (error) {
      setBusy(null);
      toast.error(errorMessage(error));
    }
  };

  const info = summarize(files);
  const finished = job && job.state !== 'running';

  return (
    <Dialog open={open} onOpenChange={close} title="Nieuwe website" description="Upload een map of .zip, of koppel een project dat al op de server staat." className="sm:w-[min(94vw,36rem)]">
      {jobId ? (
        <div className="flex flex-col gap-4">
          <JobLog job={job} className="h-72" />
          <div className="flex justify-end">
            <Button variant="primary" disabled={!finished} onClick={() => close(false)}>
              {finished ? 'Sluiten' : 'Even geduld…'}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-1 rounded-full bg-sunken p-1" role="tablist" aria-label="Manier">
            {(
              [
                ['upload', 'Uploaden', <Upload key="u" className="size-4" />],
                ['link', 'Bestaand project', <Link2 key="l" className="size-4" />],
              ] as const
            ).map(([id, label, icon]) => (
              <button
                key={id}
                role="tab"
                aria-selected={mode === id}
                onClick={() => setMode(id)}
                className={cn('inline-flex h-9 items-center justify-center gap-2 rounded-full text-[13px] font-medium transition-colors', mode === id ? 'bg-brand text-white' : 'text-muted hover:text-fg')}
              >
                {icon}
                {label}
              </button>
            ))}
          </div>

          {mode === 'upload' ? <Dropzone files={files} info={info} onPick={pick} /> : <ProjectPicker loading={projects.isLoading} error={projects.error} projects={projects.data ?? []} value={projectPath} onChange={(p, n) => {
            setProjectPath(p);
            if (!name) setName(toSiteName(n));
          }} />}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Naam" value={name} onChange={(e) => setName(e.target.value)} error={errors.name} hint="Wordt ook de mapnaam op de server." placeholder="portfolio" autoComplete="off" />
            <Field label="Domein (mag later)" value={domain} onChange={(e) => setDomain(e.target.value)} error={errors.domain} placeholder="portfolio.duckdns.org" autoComplete="off" inputMode="url" />
          </div>
          <Field
            label="Poort van de Docker-app"
            value={port}
            onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))}
            error={errors.port}
            hint="Mag leeg blijven: RawendOS zoekt de poort zelf. Enkel invullen als een app er meer dan één heeft."
            placeholder="8090"
            inputMode="numeric"
          />

          <div className="flex items-center justify-end gap-2">
            {busy && <span className="mr-auto text-[13px] text-muted tabular">{busy}</span>}
            <Button variant="ghost" onClick={() => close(false)} disabled={!!busy}>
              Annuleren
            </Button>
            <Button variant="primary" onClick={submit} loading={!!busy}>
              {mode === 'link' ? 'Koppelen' : 'Online zetten'}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

export function Dropzone({ files, info, onPick }: { files: PickedFile[]; info: ReturnType<typeof summarize>; onPick: (f: PickedFile[]) => void }) {
  const [over, setOver] = useState(false);
  const folder = useRef<HTMLInputElement>(null);
  const loose = useRef<HTMLInputElement>(null);

  const drop = async (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    onPick(e.dataTransfer.items?.length ? await fromDrop(e.dataTransfer.items) : fromInput(e.dataTransfer.files));
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
      className={cn('rounded-2xl border-2 border-dashed p-5 text-center transition-colors', over ? 'border-accent bg-accent-soft' : 'border-line-strong bg-sunken/60')}
    >
      {files.length ? (
        <div className="flex items-center gap-3 text-left">
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent">
            <FileArchive className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[14px] font-medium">{files.length === 1 ? files[0]!.file.name : files[0]!.path.split('/')[0]}</p>
            <p className="text-[12.5px] text-muted tabular">
              {info.count} {info.count === 1 ? 'bestand' : 'bestanden'} · {bytes(info.size)}
              {info.skipped > 0 && ` · ${info.skipped} overgeslagen (node_modules, .git)`}
            </p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => folder.current?.click()}>
            Andere
          </Button>
        </div>
      ) : (
        <>
          <FolderOpen className="mx-auto size-8 text-accent" />
          <p className="mt-2 text-[14px] font-medium">Sleep je map of .zip hierheen</p>
          <p className="mt-0.5 text-[12.5px] text-muted">node_modules en .git worden niet meegestuurd. Bouwen gebeurt op de server.</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <Button size="sm" variant="primary" icon={<FolderOpen className="size-4" />} onClick={() => folder.current?.click()}>
              Map kiezen
            </Button>
            <Button size="sm" icon={<Upload className="size-4" />} onClick={() => loose.current?.click()}>
              Bestanden of .zip
            </Button>
          </div>
        </>
      )}
      <input ref={folder} type="file" className="hidden" multiple {...({ webkitdirectory: '' } as object)} onChange={(e) => e.target.files && onPick(fromInput(e.target.files))} />
      <input ref={loose} type="file" className="hidden" multiple onChange={(e) => e.target.files && onPick(fromInput(e.target.files))} />
    </div>
  );
}

function ProjectPicker({
  projects,
  loading,
  error,
  value,
  onChange,
}: {
  projects: ProjectCandidate[];
  loading: boolean;
  error: unknown;
  value: string | null;
  onChange: (path: string, name: string) => void;
}) {
  if (loading) return <div className="h-32 animate-pulse rounded-2xl bg-sunken" />;
  if (error) return <p className="rounded-2xl bg-sunken p-4 text-[13px] text-danger">{errorMessage(error)}</p>;
  if (!projects.length) {
    return (
      <div className="rounded-2xl bg-sunken p-5 text-center text-[13px] text-muted">
        <FolderSearch className="mx-auto mb-2 size-6 text-subtle" />
        Geen nieuwe projecten gevonden. RawendOS zoekt in je sitesmap, je thuismap, /var/www, /srv, /opt en bij alles wat in Docker draait. Staat je site enkel op je laptop? Kies dan Uploaden.
      </div>
    );
  }
  return (
    <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1" role="listbox" aria-label="Projecten op de server">
      {projects.map((p) => (
        <li key={p.path}>
          <button
            role="option"
            aria-selected={value === p.path}
            disabled={!!p.problem}
            onClick={() => onChange(p.path, p.name)}
            className={cn('glass-tile flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-shadow', value === p.path && 'ring-2 ring-accent', p.problem && 'opacity-70')}
          >
            <FolderOpen className="size-4 shrink-0 text-accent" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-medium">{p.name}</span>
              <span className="block truncate font-mono text-[11px] text-subtle">{p.path}</span>
              {p.problem && <span className="mt-0.5 block text-[12px] text-warning">{p.problem}</span>}
            </span>
            <span className="shrink-0 text-[11.5px] text-muted">{kindLabel[p.kind]}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
