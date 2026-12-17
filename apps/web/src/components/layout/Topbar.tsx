import * as Menu from '@radix-ui/react-dropdown-menu';
import { Link } from '@tanstack/react-router';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, Keyboard, LogOut, Moon, Search, Settings, Sun } from 'lucide-react';
import { useTheme } from '@/app/theme';
import { LogoMark } from '@/components/brand/LogoMark';
import { Kbd } from '@/components/ui/Badge';
import { useLogout, useUser } from '@/features/auth/queries';
import { isMac } from '@/lib/format';
import { Avatar } from './Sidebar';

const iconButton =
  'grid size-10 place-items-center rounded-xl text-muted transition-[color,background-color,transform] duration-150 hover:bg-sunken hover:text-fg active:scale-95';

export function Topbar({ onSearch, onShortcuts }: { onSearch: () => void; onShortcuts: () => void }) {
  const { resolved, toggle } = useTheme();
  const user = useUser();
  const logout = useLogout();

  return (
    <header className="glass sticky top-3 z-30 flex h-14 items-center gap-2 rounded-[20px] pr-2 pl-2 sm:gap-3 sm:pl-3">
      <Link to="/" className="rounded-xl p-1 lg:hidden" aria-label="Naar het overzicht">
        <LogoMark size={30} />
      </Link>

      <button
        type="button"
        onClick={onSearch}
        className="group flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-xl border border-line bg-sunken px-3 text-left text-[13.5px] text-subtle transition-[border-color,background-color] duration-200 hover:border-line-strong hover:bg-surface-2 sm:max-w-md"
      >
        <Search className="size-4 shrink-0 transition-colors group-hover:text-fg" />
        <span className="flex-1 truncate">Zoeken of naar een pagina gaan…</span>
        <span className="hidden items-center gap-1 sm:flex">
          <Kbd>{isMac() ? '⌘' : 'Ctrl'}</Kbd>
          <Kbd>K</Kbd>
        </span>
      </button>

      <div className="ml-auto flex items-center gap-1">
        <button type="button" onClick={toggle} className={iconButton} aria-label={resolved === 'dark' ? 'Licht thema' : 'Donker thema'}>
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

        <Link to="/meldingen" className={iconButton} aria-label="Meldingen">
          <Bell className="size-[18px]" />
        </Link>

        <Menu.Root>
          <Menu.Trigger className="ml-1 rounded-full transition-transform active:scale-95" aria-label="Accountmenu">
            <Avatar name={user.displayName} size={34} />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content
              align="end"
              sideOffset={10}
              className="glass-strong z-50 w-60 origin-[var(--radix-dropdown-menu-content-transform-origin)] rounded-2xl p-1.5 data-[state=closed]:animate-[menu-out_120ms_ease-in] data-[state=open]:animate-[menu-in_160ms_cubic-bezier(0.2,0.8,0.2,1)]"
            >
              <div className="px-3 pt-2 pb-2.5">
                <p className="truncate text-sm font-semibold">{user.displayName}</p>
                <p className="truncate text-xs text-subtle">@{user.username}</p>
              </div>
              <Menu.Separator className="mx-1 my-1 h-px bg-line" />
              <MenuItem asLink="/instellingen" icon={<Settings />}>
                Instellingen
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
  const cls = `flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-[13.5px] outline-none transition-colors [&_svg]:size-4 ${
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
