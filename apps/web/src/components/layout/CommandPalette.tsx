import { Command } from 'cmdk';
import { useNavigate } from '@tanstack/react-router';
import { toneClass, type Tone } from '@/components/ui/Tile';
import { cn } from '@/lib/cn';
import {
  Boxes,
  CalendarDays,
  CalendarPlus,
  Database,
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
  Share2,
  Sun,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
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
const hitIcon: Record<SearchHit['kind'], LucideIcon> = { event: CalendarDays, task: ListChecks, note: NotebookPen, expense: Wallet, countdown: Hourglass, site: Globe, device: MonitorSmartphone, share: Share2, database: Database };
const hitTone: Record<SearchHit['kind'], Tone> = { event: 'blue', task: 'green', note: 'amber', expense: 'teal', countdown: 'pink', site: 'violet', device: 'blue', share: 'blue', database: 'blue' };
const hitLabel: Record<SearchHit['kind'], string> = { event: 'Afspraken', task: 'Taken', note: 'Notities', expense: 'Uitgaven', countdown: 'Aftellen', site: 'Websites', device: 'Apparaten', share: 'Gedeeld', database: 'Databases' };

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
  // Vindt de server iets, dan staat dat boven toevoegen, behalve bij "taak …" en dergelijke.
  const hitsFirst = !!parsed && !parsed.explicit && (hits.data?.length ?? 0) > 0;

  // We filteren en ordenen zelf (zie matches); dan klopt de volgorde ook als er later resultaten bijkomen.
  const pages = navGroups
    .map((g) => ({ label: g.label, items: matches(g.items, q, (i) => i.label, (i) => [i.description, ...i.features]) }))
    .filter((g) => g.items.length)
    .sort((a, b) => b.items[0]!.score - a.items[0]!.score);

  const allActions: { label: string; words: string[]; icon: LucideIcon; act: () => void; hint?: string }[] = [
    { label: 'Licht thema', words: ['thema', 'weergave'], icon: Sun, act: () => setPreference('light') },
    { label: 'Donker thema', words: ['thema', 'weergave', 'nacht'], icon: Moon, act: () => setPreference('dark') },
    { label: 'Thema zoals het toestel', words: ['systeem', 'automatisch'], icon: Monitor, act: () => setPreference('system') },
    { label: 'Alle sneltoetsen', words: ['toetsenbord', 'shortcuts'], icon: Keyboard, act: onShowShortcuts, hint: '?' },
    { label: 'Uitloggen', words: ['afmelden'], icon: LogOut, act: () => logout.mutate() },
  ];
  const actions = matches(allActions, q, (a) => a.label, (a) => a.words);

  // Altijd het bovenste resultaat kiezen, tot je zelf met de pijltjes of de muis iets anders kiest.
  const list = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const [selected, setSelected] = useState('');
  useEffect(() => {
    moved.current = false;
  }, [q, open]);
  useEffect(() => {
    if (moved.current || !open) return;
    setSelected(list.current?.querySelector('[cmdk-item]')?.getAttribute('data-value') ?? '');
  }, [q, open, hits.data, containers.data, hitsFirst, pageFirst]);

  const addGroup = parsed ? (
    <Command.Group heading="Toevoegen">
                {kinds.map((kind, i) => {
                  const missing = quickMissing(parsed, kind);
                  const Icon = kindIcon[kind];
                  return (
                    <PaletteItem
                      key={kind}
                      value={`__add_${kind}`}
                      icon={Icon}
                      tone={kindTone[kind]}
                      dimmed={!!missing}
                      onSelect={() => !missing && void add(kind)}
                      trailing={i === 0 && !missing && !hitsFirst && !pageFirst ? <Kbd className="max-sm:hidden">Enter</Kbd> : undefined}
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
      else if (h.kind === 'share') void navigate({ to: '/delen', search: { open: h.id } });
      else if (h.kind === 'database') {
        const [server, db] = JSON.parse(h.id) as [string, string];
        void navigate({ to: '/databases', search: { server, db } });
      } else void navigate({ to: '/websites' });
    });

  const run = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Zoeken" bare position="top" className="sm:w-[min(92vw,38rem)]">
      <Command label="Zoeken in RawendOS" loop shouldFilter={false} value={selected} onValueChange={setSelected} onKeyDown={(e) => (moved.current ||= /^(Arrow(Up|Down)|Home|End)$/.test(e.key))} onPointerMove={() => (moved.current = true)} className="flex min-h-0 flex-col">
        <div className="flex items-center gap-3 border-b border-line px-5">
          {mode === 'add' ? <Plus className="size-[18px] shrink-0 text-accent" /> : <Search className="size-[18px] shrink-0 text-subtle" />}
          <Command.Input
            autoFocus
            value={search}
            onValueChange={setSearch}
            placeholder={mode === 'add' ? 'bv. morgen 14u tandarts @Gent, €12 frituur, taak brood kopen…' : 'Zoek of typ iets om toe te voegen…'}
            className="h-14 w-full bg-transparent text-[15px] text-fg outline-none placeholder:text-subtle"
          />
          <Kbd className="max-sm:hidden">Esc</Kbd>
        </div>
        <Command.List ref={list} className="max-h-[min(60vh,26rem)] overflow-y-auto overscroll-contain p-2 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-subtle [&_[cmdk-group-heading]]:uppercase">
          {!parsed && <Command.Empty className="px-3 py-10 text-center text-sm text-muted">Niets gevonden.</Command.Empty>}

          {parsed && !pageFirst && !hitsFirst && addGroup}

          {[...grouped].map(([kind, list]) => (
            <Command.Group key={kind} heading={hitLabel[kind]}>
              {list.slice(0, 6).map((h) => (
                <PaletteItem key={`${kind}-${h.id}`} value={`__hit_${kind}_${h.id}`} icon={hitIcon[kind]} tone={hitTone[kind]} onSelect={() => openHit(h)} trailing={<span className="hidden max-w-[40%] truncate text-[12px] text-subtle sm:block">{h.detail}</span>}>
                  {h.title}
                </PaletteItem>
              ))}
            </Command.Group>
          ))}

          {foundContainers.length > 0 && (
            <Command.Group heading="Containers">
              {foundContainers.map((c) => (
                <PaletteItem key={c.id} value={`__ct_${c.id}`} icon={Boxes} tone="cyan" onSelect={() => run(() => void navigate({ to: '/containers' }))} trailing={<span className="hidden text-[12px] text-subtle sm:block">{c.status}</span>}>
                  {c.name}
                </PaletteItem>
              ))}
            </Command.Group>
          )}

          {parsed && !pageFirst && hitsFirst && addGroup}

          {pages.map((group) => (
            <Command.Group key={group.label} heading={group.label}>
              {group.items.map(({ item }) => (
                <PaletteItem
                  key={item.id}
                  value={item.label}
                  icon={item.icon}
                  tone={item.tone}
                  onSelect={() => run(() => void navigate({ to: item.path }))}
                  trailing={
                    <span className="flex items-center gap-2">
                      {item.phase > 6 && <Badge className="max-sm:hidden">fase {item.phase}</Badge>}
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

          {actions.length > 0 && (
            <Command.Group heading="Acties">
              {actions.map(({ item: a }) => (
                <PaletteItem key={a.label} value={`__do_${a.label}`} icon={a.icon} onSelect={() => run(a.act)} trailing={a.hint && <Kbd className="max-sm:hidden">{a.hint}</Kbd>}>
                  {a.label}
                </PaletteItem>
              ))}
            </Command.Group>
          )}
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

/** Wat bij de zoektekst past, het beste eerst. */
function matches<T>(items: readonly T[], search: string, name: (i: T) => string, keywords: (i: T) => string[] = () => []) {
  return items
    .map((item) => ({ item, score: scoreMatch(name(item), search, keywords(item)) }))
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score);
}

function PaletteItem({
  value,
  icon: Icon,
  tone = 'slate',
  onSelect,
  trailing,
  children,
  dimmed,
}: {
  value: string;
  icon: LucideIcon;
  tone?: Tone;
  onSelect: () => void;
  trailing?: ReactNode;
  children: ReactNode;
  /** Zichtbaar maar (nog) niet te kiezen. */
  dimmed?: boolean;
}) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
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
