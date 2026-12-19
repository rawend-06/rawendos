import {
  Archive,
  Box,
  ExternalLink,
  Globe,
  Hammer,
  History,
  Plus,
  Power,
  RotateCcw,
  RotateCw,
  ScrollText,
  Settings2,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { BackupInfo, Site } from '@rawendos/shared';
import { Deck } from '@/components/layout/Deck';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { toast } from '@/components/ui/Toaster';
import { SourceBadge } from '@/features/server/SourceBadge';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { bytes, relativeTime, shortDateTime } from '@/lib/format';
import { NewSiteDialog, type Mode } from './NewSiteDialog';
import { frameworkLabel, kindLabel, LogViewer, pct, StatusBadge, UptimeBars } from './parts';
import { useBackups, useDomainCheck, useProjects, useSiteHints, useSiteMutations, useSites, useUptime } from './queries';
import { DeleteDialog, JobDialog, RestoreDialog, UpdateDialog } from './SiteDialogs';

type Tab = 'overview' | 'logs' | 'backups' | 'settings';
const tabs: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overzicht' },
  { id: 'logs', label: 'Logs' },
  { id: 'backups', label: 'Backups' },
  { id: 'settings', label: 'Instellingen' },
];

export function WebsitesPage() {
  const sites = useSites();
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [mode, setMode] = useState<Mode>('upload');
  const create = (m: Mode) => {
    setMode(m);
    setCreating(true);
  };
  const [focus, setFocus] = useState({ index: 1, key: 0 });
  const select = (name: string) => {
    setSelected(name);
    setFocus((f) => ({ index: 1, key: f.key + 1 }));
  };
  const list = sites.data ?? [];
  const site = list.find((s) => s.name === selected) ?? list[0] ?? null;

  useEffect(() => {
    if (!selected && list[0]) setSelected(list[0].name);
  }, [list, selected]);

  const online = list.filter((s) => s.status === 'online').length;

  return (
    <>
      <PageHeader
        title="Websites"
        description={list.length ? `${list.length} ${list.length === 1 ? 'site' : 'sites'}, ${online} online` : 'Sites online zetten, bijwerken, terugzetten en bewaken.'}
        actions={
          <>
            <SourceBadge />
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => create('upload')}>
              Nieuwe website
            </Button>
          </>
        }
      />

      {sites.isError ? (
        <Card className="flex-1">
          <CardBody className="grid place-items-center text-center">
            <p className="max-w-sm text-[14px] text-muted">{errorMessage(sites.error)}</p>
          </CardBody>
        </Card>
      ) : sites.isLoading ? (
        <div className="flex-1 animate-pulse rounded-[22px] bg-sunken" />
      ) : !list.length ? (
        <EmptyState onCreate={() => create('upload')} />
      ) : (
        <Deck className="grid-cols-[minmax(0,0.85fr)_minmax(0,1.9fr)]" labels={['Je websites', 'Details']} focus={focus}>
          <SiteList sites={list} selected={site?.name ?? null} onSelect={select} onLink={() => create('link')} />
          {site && <SiteDetail key={site.name} site={site} />}
        </Deck>
      )}

      <NewSiteDialog open={creating} start={mode} onOpenChange={setCreating} onCreated={setSelected} />
    </>
  );
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <Card className="flex-1">
      <CardBody className="grid place-items-center text-center">
        <div className="max-w-md">
          <span className="mx-auto grid size-16 place-items-center rounded-3xl bg-brand text-white">
            <Globe className="size-7" />
          </span>
          <h2 className="mt-5 text-[19px] font-semibold tracking-[-0.02em]">Nog geen websites</h2>
          <p className="mt-1.5 text-[14px] leading-relaxed text-muted">
            Sleep een map of .zip hierheen om je eerste site online te zetten, of koppel een project dat al op de server staat. Bouwen, het domein en HTTPS regelt RawendOS.
          </p>
          <Button variant="primary" className="mt-5" icon={<Plus className="size-4" />} onClick={onCreate}>
            Nieuwe website
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

// ---------------------------------------------------------------- lijst

function SiteList({ sites, selected, onSelect, onLink }: { sites: Site[]; selected: string | null; onSelect: (name: string) => void; onLink: () => void }) {
  const other = useProjects(true).data?.length ?? 0;
  return (
    <Card className="h-full">
      <CardHeader icon={<Globe />} title="Je websites" description="Kies een site voor de details" />
      <CardBody className="@container space-y-1.5">
        {sites.map((s) => (
          <button
            key={s.name}
            onClick={() => onSelect(s.name)}
            aria-current={s.name === selected ? 'true' : undefined}
            className={cn(
              'flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-[background-color,box-shadow]',
              s.name === selected ? 'glass-tile ring-1 ring-accent/50' : 'hover:bg-sunken',
            )}
          >
            <span className={cn('grid size-9 shrink-0 place-items-center rounded-xl', s.name === selected ? 'bg-brand text-white' : 'bg-accent-soft text-accent')}>
              {s.kind === 'compose' ? <Box className="size-4" /> : <Globe className="size-4" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium">{s.name}</span>
              <span className="block truncate text-[12px] text-subtle">{s.domain ?? kindLabel[s.kind]}</span>
              {/* In een smalle lijst staat de status onder de naam, anders blijft er geen plaats voor de naam. */}
              <span className="mt-1 block @min-[20rem]:hidden">
                <StatusBadge status={s.status} />
              </span>
            </span>
            <span className="hidden shrink-0 @min-[20rem]:block">
              <StatusBadge status={s.status} />
            </span>
          </button>
        ))}
        {other > 0 && (
          <button onClick={onLink} className="flex w-full items-center gap-3 rounded-2xl border border-dashed border-line-strong px-3 py-2.5 text-left transition-colors hover:bg-sunken">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-sunken text-muted">
              <Plus className="size-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-medium">
                {other} {other === 1 ? 'project' : 'projecten'} nog niet toegevoegd
              </span>
              <span className="block text-[12px] text-subtle">Gevonden op je server. Tik om te koppelen.</span>
            </span>
          </button>
        )}
      </CardBody>
    </Card>
  );
}

// ---------------------------------------------------------------- details

function SiteDetail({ site }: { site: Site }) {
  const [tab, setTab] = useState<Tab>('overview');
  const [jobId, setJobId] = useState<string | null>(null);
  const [jobTitle, setJobTitle] = useState('');
  const [updating, setUpdating] = useState(false);
  const { action } = useSiteMutations();
  const startJob = (title: string) => (id: string) => {
    setJobTitle(title);
    setJobId(id);
  };

  const run = async (act: 'start' | 'stop' | 'restart' | 'rebuild', title: string) => {
    try {
      const { job } = await action.mutateAsync({ name: site.name, action: act });
      if (job) startJob(title)(job.id);
      else toast.success(act === 'stop' ? `${site.name} staat uit.` : `${site.name} staat aan.`);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const stopped = site.stopped;
  return (
    <Card className="h-full">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-4 sm:px-5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-[18px] font-semibold tracking-[-0.02em]">{site.name}</h2>
            <StatusBadge status={site.status} />
            <Badge>
              {kindLabel[site.kind]}
              {site.framework && ` · ${frameworkLabel[site.framework]}`}
            </Badge>
          </div>
          {site.domain ? (
            <a href={`https://${site.domain}`} target="_blank" rel="noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-[13px] text-accent hover:underline">
              {site.domain} <ExternalLink className="size-3.5" />
            </a>
          ) : (
            <button onClick={() => setTab('settings')} className="mt-0.5 text-left text-[13px] text-accent hover:underline">
              Nog geen domein. Nu koppelen
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="primary" icon={<Upload className="size-3.5" />} onClick={() => setUpdating(true)}>
            Nieuwe versie
          </Button>
          {(site.kind !== 'static' || site.linked) && (
            <Button size="sm" icon={<Hammer className="size-3.5" />} onClick={() => run('rebuild', `${site.name} ${site.kind === 'static' ? 'bijwerken' : 'opnieuw bouwen'}`)} disabled={action.isPending}>
              {site.kind === 'static' ? 'Wijzigingen tonen' : 'Opnieuw bouwen'}
            </Button>
          )}
          {site.kind === 'compose' && !stopped && (
            <Button size="sm" icon={<RotateCw className="size-3.5" />} onClick={() => run('restart', `${site.name} herstarten`)} disabled={action.isPending}>
              Herstarten
            </Button>
          )}
          <Button size="sm" icon={<Power className="size-3.5" />} onClick={() => run(stopped ? 'start' : 'stop', stopped ? `${site.name} aanzetten` : `${site.name} uitzetten`)} disabled={action.isPending}>
            {stopped ? 'Aanzetten' : 'Uitzetten'}
          </Button>
        </div>
      </div>

      <div className="shrink-0 px-4 pt-3 sm:px-5">
        <Segmented label="Onderdeel" value={tab} onChange={setTab} options={tabs} small />
      </div>

      <CardBody className="flex flex-col">
        {tab === 'overview' && <Overview site={site} />}
        {tab === 'logs' && <Logs site={site} />}
        {tab === 'backups' && <Backups site={site} onStarted={startJob(`${site.name} terugzetten`)} />}
        {tab === 'settings' && <SettingsTab site={site} onDeleted={() => toast.success(`${site.name} wordt verwijderd.`)} />}
      </CardBody>

      <UpdateDialog site={site.name} open={updating} onOpenChange={setUpdating} onStarted={startJob(`Nieuwe versie van ${site.name}`)} />
      <JobDialog jobId={jobId} title={jobTitle} onClose={() => setJobId(null)} />
    </Card>
  );
}

function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="glass-tile min-w-0 rounded-2xl px-3 py-2.5">
      <p className="truncate text-[11.5px] text-subtle">{label}</p>
      <p className="truncate text-[17px] font-semibold tracking-[-0.02em] tabular">{value}</p>
      {sub && <p className="truncate text-[11.5px] text-muted">{sub}</p>}
    </div>
  );
}

const uptimeRanges = [
  { id: '24h' as const, label: '24 uur' },
  { id: '7d' as const, label: '7 dagen' },
  { id: '30d' as const, label: '30 dagen' },
];

function Overview({ site }: { site: Site }) {
  const [range, setRange] = useState<'24h' | '7d' | '30d'>('24h');
  const uptime = useUptime(site.name, range);
  const [checkDomain, setCheckDomain] = useState(false);
  const domain = useDomainCheck(site.name, checkDomain);

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Bereikbaar (24 uur)" value={pct(site.uptime.h24)} sub={`7 d ${pct(site.uptime.d7)} · 30 d ${pct(site.uptime.d30)}`} />
        <Stat label="Antwoordtijd" value={site.responseMs === null ? '–' : `${site.responseMs} ms`} sub={site.lastCheckAt ? `gemeten ${relativeTime(site.lastCheckAt)}` : 'nog niet gemeten'} />
        <Stat label="Grootte" value={bytes(site.size)} sub={site.linked ? 'gekoppeld project' : 'in de sitesmap'} />
        <Stat label="Laatste versie" value={site.lastDeployAt ? relativeTime(site.lastDeployAt) : '–'} sub={`aangemaakt ${relativeTime(site.createdAt)}`} />
      </div>

      <div className="glass-tile rounded-2xl p-3">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] font-medium">Bereikbaarheid</p>
          <Segmented label="Periode" value={range} onChange={setRange} options={uptimeRanges} small />
        </div>
        {site.domain ? (
          <>
            <UptimeBars data={uptime.data} range={range} />
            {!!uptime.data?.outages.length && (
              <ul className="mt-3 space-y-1 text-[12.5px]">
                {uptime.data.outages.slice(0, 4).map((o) => (
                  <li key={o.from} className="flex items-center gap-2 text-muted">
                    <Badge tone="danger">Storing</Badge>
                    {shortDateTime(o.from)} {o.to ? `tot ${shortDateTime(o.to)} (${Math.max(1, Math.round((o.to - o.from) / 60_000))} min)` : '– nog bezig'}
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <p className="text-[13px] text-subtle">Koppel een domein bij Instellingen; dan controleert RawendOS elke minuut of je site bereikbaar is.</p>
        )}
      </div>

      {site.kind === 'compose' && (
        <div className="glass-tile rounded-2xl p-3">
          <p className="mb-2 text-[13px] font-medium">Containers</p>
          {site.containers.length ? (
            <ul className="space-y-1">
              {site.containers.map((c) => (
                <li key={c.name} className="flex items-center gap-2 text-[13px]">
                  <span className="min-w-0 flex-1 truncate font-mono">{c.name}</span>
                  <Badge tone={c.state === 'running' ? 'success' : 'neutral'} dot>
                    {c.state === 'running' ? 'Draait' : 'Gestopt'}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-subtle">Nog geen containers. Klik op Opnieuw bouwen om de app te starten.</p>
          )}
        </div>
      )}

      {site.domain && (
        <div className="glass-tile rounded-2xl p-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-accent" />
            <p className="flex-1 text-[13px] font-medium">Domein en HTTPS</p>
            <Button size="sm" variant="ghost" loading={domain.isFetching} onClick={() => (checkDomain ? void domain.refetch() : setCheckDomain(true))}>
              Controleren
            </Button>
          </div>
          {domain.data && (
            <ul className="mt-2 space-y-1 text-[12.5px]">
              <Check ok={domain.data.dnsOk} label={domain.data.dnsOk ? `Wijst naar ${domain.data.addresses.join(', ')}` : 'DNS: domein wijst nergens naar'} />
              <Check ok={domain.data.certExpires !== null} label={domain.data.certExpires ? `Certificaat geldig tot ${shortDateTime(domain.data.certExpires)}` : 'Geen geldig certificaat'} />
              <Check ok={domain.data.httpsOk} label={domain.data.httpsOk ? `Site antwoordt via https (${domain.data.httpStatus})` : (domain.data.error ?? 'Site antwoordt niet')} />
            </ul>
          )}
          {domain.isError && <p className="mt-2 text-[12.5px] text-danger">{errorMessage(domain.error)}</p>}
        </div>
      )}
    </div>
  );
}

function Check({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className="flex items-center gap-2">
      <Badge tone={ok ? 'success' : 'danger'}>{ok ? 'Goed' : 'Probleem'}</Badge>
      <span className="min-w-0 truncate text-muted">{label}</span>
    </li>
  );
}

function Logs({ site }: { site: Site }) {
  if (site.kind !== 'compose') {
    return (
      <div className="grid flex-1 place-items-center text-center">
        <div className="max-w-sm">
          <ScrollText className="mx-auto size-7 text-subtle" />
          <p className="mt-2 text-[13.5px] text-muted">
            Een {site.kind === 'build' ? 'gebouwde app' : 'gewone site'} draait niet als programma en heeft dus geen eigen logs. Het verslag van bouwen zie je bij elke nieuwe versie.
          </p>
        </div>
      </div>
    );
  }
  return <LogViewer url={`/api/sites/${site.name}/logs`} className="min-h-72 flex-1" empty="Nog geen logregels van de containers." />;
}

function Backups({ site, onStarted }: { site: Site; onStarted: (id: string) => void }) {
  const backups = useBackups(site.name);
  const [chosen, setChosen] = useState<BackupInfo | null>(null);
  const reason = { deploy: 'voor een nieuwe versie', restore: 'voor terugzetten', delete: 'bij verwijderen' } as const;
  return (
    <>
      {backups.isLoading && <div className="h-32 animate-pulse rounded-2xl bg-sunken" />}
      {backups.isError && <p className="text-[13px] text-danger">{errorMessage(backups.error)}</p>}
      {backups.data && !backups.data.length && (
        <div className="grid flex-1 place-items-center text-center">
          <div className="max-w-sm">
            <Archive className="mx-auto size-7 text-subtle" />
            <p className="mt-2 text-[13.5px] text-muted">Nog geen backups. Bij elke nieuwe versie bewaart RawendOS de vorige (de laatste 5).</p>
          </div>
        </div>
      )}
      <ul className="space-y-1.5">
        {backups.data?.map((b) => (
          <li key={b.id} className="glass-tile flex items-center gap-3 rounded-2xl px-3 py-2.5">
            <History className="size-4 shrink-0 text-accent" />
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-medium">{shortDateTime(b.createdAt)}</span>
              <span className="block text-[12px] text-subtle">
                {bytes(b.size)} · {reason[b.reason]}
              </span>
            </span>
            <Button size="sm" icon={<RotateCcw className="size-3.5" />} onClick={() => setChosen(b)}>
              Terugzetten
            </Button>
          </li>
        ))}
      </ul>
      <RestoreDialog site={site.name} backup={chosen} onClose={() => setChosen(null)} onStarted={onStarted} />
    </>
  );
}

/** Voorstellen onder een veld: tik om in te vullen. */
function Found({ label, items, onPick }: { label: string; items: string[]; onPick: (v: string) => void }) {
  if (!items.length) return null;
  return (
    <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[12.5px] text-subtle">
      {label}:
      {items.map((v) => (
        <button key={v} type="button" onClick={() => onPick(v)} className="min-h-8 rounded-full bg-accent-soft px-3 font-medium text-accent hover:bg-accent/20">
          {v}
        </button>
      ))}
    </p>
  );
}

function SettingsTab({ site, onDeleted }: { site: Site; onDeleted: (id: string) => void }) {
  const { update } = useSiteMutations();
  const [domain, setDomain] = useState(site.domain ?? '');
  const [port, setPort] = useState(site.port ? String(site.port) : '');
  const [protectedText, setProtectedText] = useState(site.protected.join(', '));
  const hints = useSiteHints(site.name).data;
  const ports = hints?.ports.filter((p) => !p.local) ?? [];
  const closed = !ports.length && !!hints?.ports.length;
  const [deleting, setDeleting] = useState(false);

  const save = async (patch: Parameters<typeof update.mutateAsync>[0]) => {
    try {
      const saved = await update.mutateAsync(patch);
      setPort(saved.port ? String(saved.port) : '');
      toast.success('Opgeslagen.');
      if (saved.notice) toast[saved.notice.level](saved.notice.text);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const dirty = domain.trim() !== (site.domain ?? '') || port !== (site.port ? String(site.port) : '') || protectedText !== site.protected.join(', ');

  return (
    <div className="flex flex-col gap-3">
      <div className="glass-tile space-y-3 rounded-2xl p-3">
        <div className="flex items-center gap-2">
          <Settings2 className="size-4 text-accent" />
          <p className="text-[13px] font-medium">Domein en poort</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Field label="Domein" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="mijnsite.duckdns.org" hint="Het domein moet al naar je thuisadres wijzen. HTTPS regelt Caddy zelf." autoComplete="off" />
            <Found label="In je Caddyfile" items={hints?.domains.filter((d) => d !== domain) ?? []} onPick={setDomain} />
          </div>
          {site.kind === 'compose' && (
            <div>
              <Field
                label="Poort van de app"
                value={port}
                onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))}
                placeholder={ports.length === 1 ? String(ports[0]!.port) : 'bv. 8090'}
                hint={closed ? 'Deze app is enkel open op 127.0.0.1. Bij opslaan lees je hoe je dat aanpast.' : ports.length > 1 ? 'Deze app heeft meer poorten. Kies die van de website.' : 'Mag leeg blijven; RawendOS zoekt de poort zelf.'}
                inputMode="numeric"
              />
              <Found label="Gevonden" items={ports.map((p) => String(p.port)).filter((p) => p !== port)} onPick={setPort} />
            </div>
          )}
        </div>
        <Field
          label="Beschermde bestanden en mappen"
          value={protectedText}
          onChange={(e) => setProtectedText(e.target.value)}
          hint=".env, data en uploads zijn altijd beschermd. Voeg extra paden toe, gescheiden door komma's."
          placeholder="config.json, storage"
        />
        <div className="flex justify-end">
          <Button
            variant="primary"
            disabled={!dirty}
            loading={update.isPending}
            onClick={() =>
              save({
                name: site.name,
                domain: domain.trim() || null,
                ...(site.kind === 'compose' ? { port: port ? Number(port) : null } : {}),
                protected: protectedText.split(',').map((p) => p.trim()).filter(Boolean),
              })
            }
          >
            Opslaan
          </Button>
        </div>
      </div>

      <label className="glass-tile flex items-center gap-3 rounded-2xl p-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium">Onderhoudsmodus</span>
          <span className="block text-[12.5px] text-muted">Bezoekers zien "Even onderhoud" tot je dit weer uitzet.</span>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={site.maintenance}
          disabled={!site.domain || update.isPending}
          onChange={(e) => save({ name: site.name, maintenance: e.target.checked })}
          className="size-5 accent-[var(--accent)]"
          aria-label="Onderhoudsmodus"
        />
      </label>

      <div className="flex items-center gap-3 rounded-2xl border border-danger/25 bg-danger/5 p-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium">Website verwijderen</span>
          <span className="block text-[12.5px] text-muted">Haalt de site offline. Je kiest zelf of de bestanden weg mogen.</span>
        </span>
        <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => setDeleting(true)}>
          Verwijderen
        </Button>
      </div>
      <DeleteDialog site={site.name} linked={site.linked} open={deleting} onOpenChange={setDeleting} onDeleted={onDeleted} />
    </div>
  );
}
