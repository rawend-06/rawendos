import { Command } from 'cmdk';
import { useNavigate } from '@tanstack/react-router';
import { toneClass, type Tone } from '@/components/ui/Tile';
import { cn } from '@/lib/cn';
import { Keyboard, LogOut, Monitor, Moon, Search, Sun, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useNav } from '@/app/nav';
import { useTheme } from '@/app/theme';
import { Badge, Kbd } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { useLogout } from '@/features/auth/queries';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onShowShortcuts: () => void;
}

/**
 * Ctrl+K: alles doorzoeken. Nu: pagina's en acties.
 * In latere fases komen hier sites, containers, notities, taken, ... bij.
 */
export function CommandPalette({ open, onOpenChange, onShowShortcuts }: Props) {
  const { groups: navGroups } = useNav();
  const navigate = useNavigate();
  const { setPreference } = useTheme();
  const logout = useLogout();

  const run = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Zoeken" bare position="top" className="sm:w-[min(92vw,38rem)]">
      <Command label="Zoeken in RawendOS" loop filter={scoreMatch} className="flex min-h-0 flex-col">
        <div className="flex items-center gap-3 border-b border-line px-5">
          <Search className="size-[18px] shrink-0 text-subtle" />
          <Command.Input
            autoFocus
            placeholder="Zoek een pagina of actie…"
            className="h-14 w-full bg-transparent text-[15px] text-fg outline-none placeholder:text-subtle"
          />
          <Kbd className="hidden sm:inline-grid">Esc</Kbd>
        </div>
        <Command.List className="max-h-[min(60vh,26rem)] overflow-y-auto overscroll-contain p-2 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-subtle [&_[cmdk-group-heading]]:uppercase">
          <Command.Empty className="px-3 py-10 text-center text-sm text-muted">Niets gevonden.</Command.Empty>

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
                      {item.phase > 0 && <Badge className="hidden sm:inline-flex">fase {item.phase}</Badge>}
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
}: {
  value: string;
  keywords?: string[];
  icon: LucideIcon;
  tone?: Tone;
  onSelect: () => void;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Command.Item
      value={value}
      keywords={keywords}
      onSelect={onSelect}
      className="group flex h-12 cursor-pointer items-center gap-3 rounded-[14px] px-2.5 text-[14px] text-muted transition-colors duration-100 data-[selected=true]:bg-surface-solid data-[selected=true]:text-fg data-[selected=true]:shadow-[inset_0_0_0_1px_var(--line-strong)]"
    >
      <span className={cn('grid size-8 shrink-0 place-items-center rounded-[10px] tile-soft [&_svg]:size-4 group-data-[selected=true]:tile', toneClass[tone])}>
        <Icon />
      </span>
      <span className="flex-1 truncate">{children}</span>
      {trailing}
    </Command.Item>
  );
}
