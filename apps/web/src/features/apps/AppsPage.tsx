import { Activity, Cloud, CodeXml, Database, ExternalLink, Film, FolderSync, Gauge, House, KeyRound, LoaderCircle, Pickaxe, Search, ShieldBan, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { appCatalog, appCategoryLabel, findApp, type AppCategory, type AppDef, type AppId, type AppList, type AppStatus } from '@rawendos/shared';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { inputClass } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { Tile } from '@/components/ui/Tile';
import { LoadError } from '@/features/network/parts';
import { EmptyState } from '@/features/personal/ui';
import { cn } from '@/lib/cn';
import { AppDialog } from './AppDialog';
import { useApps } from './queries';

export const appIcon: Record<AppId, LucideIcon> = {
  jellyfin: Film,
  vaultwarden: KeyRound,
  'uptime-kuma': Activity,
  'home-assistant': House,
  'pi-hole': ShieldBan,
  openspeedtest: Gauge,
  nextcloud: Cloud,
  syncthing: FolderSync,
  vscode: CodeXml,
  postgresql: Database,
  mariadb: Database,
  minecraft: Pickaxe,
};

/** Adres van de webpagina van een app, of null als die er niet is. */
export function appUrl(def: AppDef, status: AppStatus | undefined, host: string | null): string | null {
  if (!def.web || !status || (status.state !== 'running' && status.state !== 'external')) return null;
  if (status.domain) return `https://${status.domain}${def.path ?? ''}`;
  return host && status.port ? `http://${host}:${status.port}${def.path ?? ''}` : null;
}

type Filter = 'all' | 'installed' | AppCategory;
const categories = [...new Set(appCatalog.map((a) => a.category))];

export function AppsPage() {
  const { data, error } = useApps();
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<AppId | null>(null);
  const status = (id: AppId) => data?.apps.find((a) => a.id === id);
  const installed = data?.apps.filter((a) => a.state !== 'none').length ?? 0;
  const needle = q.trim().toLowerCase();
  const list = appCatalog
    .filter((a) => filter === 'all' || (filter === 'installed' ? (status(a.id)?.state ?? 'none') !== 'none' : a.category === filter))
    .filter((a) => !needle || `${a.name} ${a.tagline} ${a.description}`.toLowerCase().includes(needle));

  return (
    <>
      <PageHeader
        title="Apps"
        description="Kies een app, vul in wat nodig is en RawendOS installeert ze op je server."
        actions={
          data?.source === 'demo' && (
            <Badge tone="warning" dot>
              Demo-gegevens
            </Badge>
          )
        }
      />
      <Card className="flex-1">
        <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pt-4 sm:px-5">
          <div className="relative min-w-40 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-subtle" />
            <input aria-label="Apps zoeken" placeholder="Zoek een app" value={q} onChange={(e) => setQ(e.target.value)} className={cn(inputClass, 'h-10 pl-10')} />
          </div>
          <Segmented
            small
            label="Soort"
            value={filter}
            onChange={setFilter}
            options={[{ id: 'all' as Filter, label: 'Alle' }, { id: 'installed' as Filter, label: installed ? `Op je server ${installed}` : 'Op je server' }, ...categories.map((c) => ({ id: c as Filter, label: appCategoryLabel[c] }))]}
          />
        </div>
        {error && !data && (
          <div className="px-4 pt-3 sm:px-5">
            <LoadError error={error} />
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto p-4 [scrollbar-width:thin] sm:px-5">
          {!list.length ? (
            <EmptyState icon={<Search />} title={filter === 'installed' && !needle ? 'Nog geen apps geïnstalleerd' : 'Niets gevonden'}>
              {filter === 'installed' && !needle ? 'Kies er een bij "Alle".' : 'Probeer een ander woord.'}
            </EmptyState>
          ) : (
            <ul className="grid auto-rows-fr gap-3 sm:grid-cols-2 lg:min-h-full lg:grid-cols-3 xl:grid-cols-4">
              {list.map((a) => (
                <AppTile key={a.id} def={a} status={status(a.id)} host={data?.host ?? null} onOpen={() => setOpen(a.id)} />
              ))}
            </ul>
          )}
        </div>
      </Card>
      <AppDialog def={open ? findApp(open)! : null} list={data as AppList | undefined} onClose={() => setOpen(null)} />
    </>
  );
}

export function AppStateBadge({ status: s }: { status: AppStatus }) {
  if (s.busy)
    return (
      <Badge tone="accent">
        <LoaderCircle className="size-3 animate-spin" /> Bezig
      </Badge>
    );
  if (s.state === 'running')
    return (
      <Badge tone="success" dot>
        Draait
      </Badge>
    );
  if (s.state === 'stopped') return <Badge tone="warning">Staat uit</Badge>;
  if (s.state === 'external') return <Badge>Al op je server</Badge>;
  return null;
}

function AppTile({ def, status, host, onOpen }: { def: AppDef; status: AppStatus | undefined; host: string | null; onOpen: () => void }) {
  const Icon = appIcon[def.id];
  const url = appUrl(def, status, host);
  const present = !!status && status.state !== 'none';
  return (
    <li className="glass-tile relative flex min-h-[132px] flex-col rounded-[20px] p-3.5 transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_30px_-18px_var(--accent)]">
      <div className="flex items-start gap-3">
        <Tile size={40} soft={!present}>
          <Icon />
        </Tile>
        <div className="min-w-0 flex-1">
          {/* De hele tegel opent de app; de knop "Openen" ligt erboven. */}
          <button type="button" onClick={onOpen} className="block max-w-full truncate text-left text-[14.5px] font-semibold tracking-[-0.01em] after:absolute after:inset-0 after:rounded-[20px]">
            {def.name}
          </button>
          <p className="truncate text-[12.5px] text-muted">{def.tagline}</p>
        </div>
      </div>
      <div className="mt-auto flex items-center justify-between gap-2 pt-3">
        {status ? status.busy || present ? <AppStateBadge status={status} /> : <span className="text-[12px] text-subtle">{appCategoryLabel[def.category]}</span> : <span />}
        {url ? (
          <a href={url} target="_blank" rel="noreferrer" className="relative z-10 flex h-8 items-center gap-1.5 rounded-full bg-accent-soft px-3 text-[12.5px] font-medium text-accent hover:bg-[var(--brand-2)] hover:text-white">
            Openen <ExternalLink className="size-3.5" />
          </a>
        ) : (
          !present && !status?.busy && (
            <Button size="sm" tabIndex={-1} aria-hidden className="pointer-events-none">
              Installeren
            </Button>
          )
        )}
      </div>
    </li>
  );
}
