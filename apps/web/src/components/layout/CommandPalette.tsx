import { Command } from 'cmdk';
import { useNavigate } from '@tanstack/react-router';
import { toneClass, type Tone } from '@/components/ui/Tile';
import { cn } from '@/lib/cn';
import {
  Boxes,
  CalendarDays,
  CalendarPlus,
  Globe,
  Hourglass,
  Keyboard,
  ListChecks,
  ListPlus,
  LogOut,
  Monitor,
  MonitorSmartphone,
  Moon,
  NotebookPen,
  Plus,
  Search,
  Sun,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { parseQuickAdd, quickKinds, todayLocal, type ContainerList, type QuickKind, type SearchHit } from '@rawendos/shared';
import { useUser } from '@/features/auth/queries';
import { useSearch as useHubSearch } from '@/features/personal/queries';
import { quickKindLabel, quickMissing, quickSummary, useQuickAdd } from '@/features/personal/quickadd';
import { api } from '@/lib/api';
import { useNav } from '@/app/nav';
import { useTheme } from '@/app/theme';
import { Badge, Kbd } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { useLogout } from '@/features/auth/queries';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onShowShortcuts: () => void;
  /** "add": geopend via de +-knop, het venster vraagt dan meteen wat je wil toevoegen. */
  mode?: 'search' | 'add';
}

const kindIcon: Record<QuickKind, LucideIcon> = { event: CalendarPlus, task: ListPlus, note: NotebookPen, expense: Wallet, countdown: Hourglass };
const kindTone: Record<QuickKind, Tone> = { event: 'blue', task: 'green', note: 'amber', expense: 'teal', countdown: 'pink' };
const hitIcon: Record<SearchHit['kind'], LucideIcon> = { event: CalendarDays, task: ListChecks, note: NotebookPen, expense: Wallet, countdown: Hourglass, site: Globe, device: MonitorSmartphone };
const hitTone: Record<SearchHit['kind'], Tone> = { event: 'blue', task: 'green', note: 'amber', expense: 'teal', countdown: 'pink', site: 'violet', device: 'blue' };
const hitLabel: Record<SearchHit['kind'], string> = { event: 'Afspraken', task: 'Taken', note: 'Notities', expense: 'Uitgaven', countdown: 'Aftellen', site: 'Websites', device: 'Apparaten' };

/**
 * Ctrl+K: alles doorzoeken én snel iets toevoegen.
 * "morgen 14u tandarts" maakt een afspraak, "€12 frituur" een uitgave, enz.
 */
export function CommandPalette({ open, onOpenChange, onShowShortcuts, mode = 'search' }: Props) {
  const { groups: navGroups } = useNav();
  const navigate = useNavigate();
  const { setPreference } = useTheme();
  const logout = useLogout();
  const { role } = useUser();
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const quickAdd = useQuickAdd();
  const q = search.trim();

  useEffect(() => {
    if (!open) setSearch('');
  }, [open]);

  const hits = useHubSearch(open && q.length >= 2 ? q : '');
  const containers = useQuery({
    queryKey: ['containers'],
    queryFn: () => api.get<ContainerList>('/api/containers'),
    enabled: open && role === 'admin' && q.length >= 2,
    staleTime: 30_000,
    retry: false,
  });
  const foundContainers = (containers.data?.containers ?? []).filter((c) => c.name.toLowerCase().includes(q.toLowerCase())).slice(0, 5);
  const parsed = q.length >= 2 ? parseQuickAdd(q, todayLocal()) : null;
  // Bij een duidelijk voorvoegsel ("taak …") enkel dat soort, anders ook de andere als keuze.
  // Wat nog iets mist (bv. een uitgave zonder bedrag) komt onderaan.
  const kinds = parsed ? (parsed.explicit ? [parsed.kind] : [parsed.kind, ...quickKinds.filter((k) => k !== parsed.kind)]).sort((a, b) => Number(!!quickMissing(parsed, a)) - Number(!!quickMissing(parsed, b))) : [];
  const grouped = new Map<SearchHit['kind'], SearchHit[]>();
  for (const h of hits.data ?? []) grouped.set(h.kind, [...(grouped.get(h.kind) ?? []), h]);

  const add = async (kind: QuickKind) => {
    if (!parsed || busy) return;
    setBusy(true);
    try {
      await quickAdd(parsed, kind);
      onOpenChange(false);
    } catch {
      // melding is al getoond
    } finally {
      setBusy(false);
    }
  };

  // Typ je een paginanaam ("agenda"), dan komt de pagina eerst en toevoegen erna.
  const pageFirst = !!parsed && !parsed.explicit && navGroups.some((g) => g.items.some((i) => normalize(i.label).startsWith(normalize(q))));
  const addGroup = parsed ? (
    <Command.Group heading="Toevoegen" forceMount>
                {kinds.map((kind, i) => {
                  const missing = quickMissing(parsed, kind);
                  const Icon = kindIcon[kind];
                  return (
                    <PaletteItem
                      key={kind}
                      forceMount
                      value={`__add${pageFirst ? 'late' : (hits.data?.length ?? 0) > 0 ? 'mid' : ''}_${i}_${kind}`}
                      icon={Icon}
                      tone={kindTone[kind]}
                      dimmed={!!missing}
                      onSelect={() => !missing && void add(kind)}
                      trailing={i === 0 && !missing ? <Kbd className="hidden sm:inline-grid">Enter</Kbd> : undefined}
                    >
                      <span className="font-medium text-fg">{quickKindLabel[kind]}:</span> {parsed.title || (kind === 'expense' ? 'uitgave' : '…')}
                      <span className="ml-2 text-[12.5px] text-subtle">{missing ?? quickSummary(parsed, kind)}</span>
                    </PaletteItem>
                  );
                })}
              </Command.Group>
  ) : null;

  const openHit = (h: SearchHit) =>
    run(() => {
      if (h.kind === 'event') void navigate({ to: '/agenda', search: { date: h.date ?? undefined, view: 'day' } });
      else if (h.kind === 'task') void navigate({ to: '/taken', search: { open: h.id } });
      else if (h.kind === 'note') void navigate({ to: '/notities', search: { open: h.id } });
      else if (h.kind === 'expense') void navigate({ to: '/uitgaven', search: { month: h.date?.slice(0, 7) } });
      else if (h.kind === 'countdown') void navigate({ to: '/aftellen' });
      else if (h.kind === 'device') void navigate({ to: '/apparaten' });
      else void navigate({ to: '/websites' });
    });

  const run = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Zoeken" bare position="top" className="sm:w-[min(92vw,38rem)]">
      <Command label="Zoeken in RawendOS" loop filter={scoreMatch} shouldFilter className="flex min-h-0 flex-col">
        <div className="flex items-center gap-3 border-b border-line px-5">
          {mode === 'add' ? <Plus className="size-[18px] shrink-0 text-accent" /> : <Search className="size-[18px] shrink-0 text-subtle" />}
          <Command.Input
            autoFocus
            value={search}
            onValueChange={setSearch}
            placeholder={mode === 'add' ? 'bv. morgen 14u tandarts @Gent, €12 frituur, taak brood kopen…' : 'Zoek of typ iets om toe te voegen…'}
            className="h-14 w-full bg-transparent text-[15px] text-fg outline-none placeholder:text-subtle"
          />
          <Kbd className="hidden sm:inline-grid">Esc</Kbd>
        </div>
        <Command.List className="max-h-[min(60vh,26rem)] overflow-y-auto overscroll-contain p-2 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-subtle [&_[cmdk-group-heading]]:uppercase">
          {!parsed && <Command.Empty className="px-3 py-10 text-center text-sm text-muted">Niets gevonden.</Command.Empty>}

          {parsed && !pageFirst && addGroup}

          {[...grouped].map(([kind, list]) => (
            <Command.Group key={kind} heading={hitLabel[kind]} forceMount>
              {list.slice(0, 6).map((h) => (
                <PaletteItem key={`${kind}-${h.id}`} forceMount value={`__hit_${h.id}`} icon={hitIcon[kind]} tone={hitTone[kind]} onSelect={() => openHit(h)} trailing={<span className="hidden max-w-[40%] truncate text-[12px] text-subtle sm:block">{h.detail}</span>}>
                  {h.title}
                </PaletteItem>
              ))}
            </Command.Group>
          ))}

          {foundContainers.length > 0 && (
            <Command.Group heading="Containers" forceMount>
              {foundContainers.map((c) => (
                <PaletteItem key={c.id} forceMount value={`__ct_${c.id}`} icon={Boxes} tone="cyan" onSelect={() => run(() => void navigate({ to: '/containers' }))} trailing={<span className="hidden text-[12px] text-subtle sm:block">{c.status}</span>}>
                  {c.name}
                </PaletteItem>
              ))}
            </Command.Group>
          )}

          {navGroups.map((group) => (
            <Command.Group key={group.label} heading={group.label}>
              {group.items.map((item) => (
                <PaletteItem
                  key={item.id}
                  value={item.label}
                  keywords={[item.description, ...item.features]}
                  icon={item.icon}
                  tone={item.tone}
                  onSelect={() => run(() => void navigate({ to: item.path }))}
                  trailing={
                    <span className="flex items-center gap-2">
                      {item.phase > 5 && <Badge className="hidden sm:inline-flex">fase {item.phase}</Badge>}
                      <span className="hidden items-center gap-1 sm:flex">
                        <Kbd>g</Kbd>
                        <Kbd>{item.key}</Kbd>
                      </span>
                    </span>
                  }
                >
                  {item.label}
                </PaletteItem>
              ))}
            </Command.Group>
          ))}

          {parsed && pageFirst && addGroup}

          <Command.Group heading="Acties">
            <PaletteItem value="Licht thema" keywords={['thema', 'weergave']} icon={Sun} onSelect={() => run(() => setPreference('light'))}>
              Licht thema
            </PaletteItem>
            <PaletteItem value="Donker thema" keywords={['thema', 'weergave', 'nacht']} icon={Moon} onSelect={() => run(() => setPreference('dark'))}>
              Donker thema
            </PaletteItem>
            <PaletteItem value="Thema zoals het toestel" keywords={['systeem', 'automatisch']} icon={Monitor} onSelect={() => run(() => setPreference('system'))}>
              Thema zoals het toestel
            </PaletteItem>
            <PaletteItem
              value="Alle sneltoetsen" keywords={['toetsenbord', 'shortcuts']}
              icon={Keyboard}
              onSelect={() => run(onShowShortcuts)}
              trailing={<Kbd className="hidden sm:inline-grid">?</Kbd>}
            >
              Alle sneltoetsen
            </PaletteItem>
            <PaletteItem value="Uitloggen" keywords={['afmelden']} icon={LogOut} onSelect={() => run(() => logout.mutate())}>
              Uitloggen
            </PaletteItem>
          </Command.Group>
        </Command.List>
      </Command>
    </Dialog>
  );
}

const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Woorden in de naam wegen het zwaarst; uitleg en kenmerken tellen minder mee. */
function scoreMatch(value: string, search: string, keywords: string[] = []): number {
  // Toevoegen en zoekresultaten van de server staan er altijd (forceMount), in vaste volgorde:
  // eerst toevoegen (de beste gok bovenaan), dan pagina's; vindt de server iets, dan dat eerst.
  if (value.startsWith('__addlate_')) return 0.2 - Number(value.split('_')[2]) * 0.01;
  if (value.startsWith('__addmid_')) return 1.5 - Number(value.split('_')[2]) * 0.01;
  if (value.startsWith('__add_')) return 3 - Number(value.split('_')[2]) * 0.01;
  if (value.startsWith('__')) return 2;
  const q = normalize(search.trim());
  if (!q) return 1;
  const name = normalize(value);
  if (name.startsWith(q)) return 1;
  if (name.split(/\s+/).some((w) => w.startsWith(q))) return 0.9;
  if (name.includes(q)) return 0.8;
  const extra = normalize(keywords.join(' '));
  if (extra.split(/[\s,()]+/).some((w) => w.startsWith(q))) return 0.5;
  if (extra.includes(q)) return 0.3;
  return 0;
}

function PaletteItem({
  value,
  keywords,
  icon: Icon,
  tone = 'slate',
  onSelect,
  trailing,
  children,
  forceMount,
  dimmed,
}: {
  value: string;
  keywords?: string[];
  icon: LucideIcon;
  tone?: Tone;
  onSelect: () => void;
  trailing?: ReactNode;
  children: ReactNode;
  forceMount?: boolean;
  /** Zichtbaar maar (nog) niet te kiezen. */
  dimmed?: boolean;
}) {
  return (
    <Command.Item
      value={value}
      keywords={keywords}
      onSelect={onSelect}
      forceMount={forceMount}
      aria-disabled={dimmed || undefined}
      className={cn('group flex h-12 cursor-pointer items-center gap-3 rounded-[14px] px-2.5 text-[14px] text-muted transition-colors duration-100 data-[selected=true]:bg-surface-solid data-[selected=true]:text-fg data-[selected=true]:shadow-[inset_0_0_0_1px_var(--line-strong)]', dimmed && 'cursor-default opacity-55')}
    >
      <span className={cn('grid size-8 shrink-0 place-items-center rounded-[10px] tile-soft [&_svg]:size-4 group-data-[selected=true]:tile', toneClass[tone])}>
        <Icon />
      </span>
      <span className="flex-1 truncate">{children}</span>
      {trailing}
    </Command.Item>
  );
}
