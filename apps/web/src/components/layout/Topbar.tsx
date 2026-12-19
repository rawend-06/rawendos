import * as Menu from '@radix-ui/react-dropdown-menu';
import { Link } from '@tanstack/react-router';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, ChevronDown, Keyboard, LogOut, Moon, Plus, Search, Settings, Sun } from 'lucide-react';
import { useTheme } from '@/app/theme';
import { LogoMark } from '@/components/brand/LogoMark';
import { Kbd } from '@/components/ui/Badge';
import { useLogout, useUser } from '@/features/auth/queries';
import { useNotifications } from '@/features/notifications/queries';
import { isMac } from '@/lib/format';
import { roleLabels } from '@rawendos/shared';
import { Avatar } from './Sidebar';

const iconButton =
  'glass grid size-10 place-items-center rounded-full text-muted transition-[color,background-color,transform] duration-150 hover:bg-surface-2 hover:text-fg active:scale-95';

export function Topbar({ onSearch, onAdd, onShortcuts }: { onSearch: () => void; onAdd: () => void; onShortcuts: () => void }) {
  const { resolved, toggle } = useTheme();
  const user = useUser();
  const logout = useLogout();
  const unread = useNotifications().data?.unread ?? 0;

  return (
    <header className="relative z-30 flex h-12 shrink-0 items-center gap-2 text-fg sm:h-14 sm:gap-3">
      <Link to="/" className="rounded-xl p-1 lg:hidden" aria-label="Naar het overzicht">
        <LogoMark size={30} />
      </Link>

      <button
        type="button"
        onClick={onSearch}
        className="glass group flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-full px-4 text-left text-[13.5px] text-subtle transition-[border-color,background-color] duration-200 hover:border-line-strong hover:bg-surface-2 sm:max-w-lg"
      >
        <Search className="size-4 shrink-0 transition-colors group-hover:text-fg" />
        <span className="flex-1 truncate">
          Zoeken<span className="max-sm:hidden"> of naar een pagina gaan</span>…
        </span>
        <span className="hidden items-center gap-1 sm:flex">
          <Kbd>{isMac() ? '⌘' : 'Ctrl'}</Kbd>
          <Kbd>K</Kbd>
        </span>
      </button>

      <button
        type="button"
        onClick={onAdd}
        className="grid size-10 shrink-0 place-items-center rounded-full bg-brand text-white shadow-[0_8px_20px_-10px_var(--accent)] transition-transform hover:scale-105 active:scale-95"
        aria-label="Snel toevoegen"
        title="Snel toevoegen (+)"
      >
        <Plus className="size-5" />
      </button>

      <div className="ml-auto flex items-center gap-1">
        <button type="button" onClick={toggle} className={`${iconButton} max-sm:hidden`} aria-label={resolved === 'dark' ? 'Licht thema' : 'Donker thema'}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={resolved}
              initial={{ rotate: -90, opacity: 0, scale: 0.6 }}
              animate={{ rotate: 0, opacity: 1, scale: 1 }}
              exit={{ rotate: 90, opacity: 0, scale: 0.6 }}
              transition={{ duration: 0.2 }}
              className="grid place-items-center"
            >
              {resolved === 'dark' ? <Moon className="size-[18px]" /> : <Sun className="size-[18px]" />}
            </motion.span>
          </AnimatePresence>
        </button>

        <Link to="/meldingen" className={`${iconButton} relative`} aria-label={unread ? `Meldingen, ${unread} ongelezen` : 'Meldingen'}>
          <Bell className="size-[18px]" />
          <AnimatePresence>
            {unread > 0 && (
              <motion.span
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0 }}
                className="absolute top-1 right-1 grid h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white tabular ring-2 ring-white/70"
                aria-hidden
              >
                {unread > 99 ? '99+' : unread}
              </motion.span>
            )}
          </AnimatePresence>
        </Link>

        <Menu.Root>
          {/* Account rechtsboven: foto, naam en rol, zoals in het voorbeeld. */}
          <Menu.Trigger
            className="glass group ml-1 flex h-10 items-center gap-2.5 rounded-full p-1 transition-transform active:scale-[0.97] sm:pr-3"
            aria-label="Accountmenu"
          >
            <Avatar name={user.displayName} size={32} />
            <span className="hidden min-w-0 text-left leading-tight sm:block">
              <span className="block max-w-[9rem] truncate text-[13px] font-semibold text-fg">{user.displayName}</span>
              <span className="block text-[11px] text-subtle">{roleLabels[user.role]}</span>
            </span>
            <ChevronDown className="hidden size-3.5 text-subtle transition-transform group-data-[state=open]:rotate-180 sm:block" />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content
              align="end"
              sideOffset={10}
              className="glass-strong z-50 w-60 origin-[var(--radix-dropdown-menu-content-transform-origin)] rounded-2xl p-1.5 data-[state=closed]:animate-[menu-out_120ms_ease-in] data-[state=open]:animate-[menu-in_160ms_cubic-bezier(0.2,0.8,0.2,1)]"
            >
              <div className="px-3 pt-2 pb-2.5">
                <p className="truncate text-sm font-semibold">{user.displayName}</p>
                <p className="truncate text-xs text-subtle">
                  @{user.username} · {roleLabels[user.role]}
                </p>
              </div>
              <Menu.Separator className="mx-1 my-1 h-px bg-line" />
              <MenuItem asLink="/instellingen" icon={<Settings />}>
                Instellingen
              </MenuItem>
              <MenuItem onSelect={toggle} icon={resolved === 'dark' ? <Sun /> : <Moon />} className="sm:hidden">
                {resolved === 'dark' ? 'Licht thema' : 'Donker thema'}
              </MenuItem>
              <MenuItem onSelect={onShortcuts} icon={<Keyboard />} className="hidden lg:flex">
                Sneltoetsen
              </MenuItem>
              <Menu.Separator className="mx-1 my-1 h-px bg-line" />
              <MenuItem onSelect={() => logout.mutate()} icon={<LogOut />} danger>
                Uitloggen
              </MenuItem>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </header>
  );
}

function MenuItem({
  children,
  icon,
  onSelect,
  asLink,
  danger,
  className,
}: {
  children: React.ReactNode;
  icon: React.ReactNode;
  onSelect?: () => void;
  asLink?: string;
  danger?: boolean;
  className?: string;
}) {
  const cls = `flex h-11 lg:h-9 w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-[13.5px] outline-none transition-colors [&_svg]:size-4 ${
    danger ? 'text-danger data-[highlighted]:bg-danger/10' : 'text-muted data-[highlighted]:bg-sunken data-[highlighted]:text-fg'
  } ${className ?? ''}`;
  if (asLink) {
    return (
      <Menu.Item asChild className={cls}>
        <Link to={asLink}>
          {icon}
          {children}
        </Link>
      </Menu.Item>
    );
  }
  return (
    <Menu.Item onSelect={onSelect} className={cls}>
      {icon}
      {children}
    </Menu.Item>
  );
}
