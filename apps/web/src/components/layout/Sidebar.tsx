import { Link, useRouterState } from '@tanstack/react-router';
import { motion } from 'motion/react';
import { findNavItem, useNav } from '@/app/nav';
import { Logo } from '@/components/brand/LogoMark';
import { cn } from '@/lib/cn';
import { SidebarStatus } from './SidebarStatus';

export function Sidebar() {
  const { groups: navGroups } = useNav();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const active = findNavItem(pathname);

  return (
    <aside className="glass hidden w-[236px] shrink-0 flex-col rounded-[26px] text-fg lg:flex">
      <div className="px-5 pt-4 pb-2.5 [@media(max-height:820px)]:pt-3 [@media(max-height:820px)]:pb-1.5">
        <Link to="/" className="rounded-xl" aria-label="RawendOS, naar het overzicht">
          <Logo size={32} />
        </Link>
      </div>

      <nav className="flex-1 space-y-2 overflow-y-auto [@media(max-height:820px)]:space-y-1.5 px-3 pb-1.5 [scrollbar-width:none]" aria-label="Hoofdmenu">
        {navGroups.map((group) => (
          <div key={group.label}>
            <p className="px-3 pb-0.5 text-[10px] [@media(max-height:820px)]:hidden font-semibold tracking-[0.12em] text-subtle uppercase">{group.label}</p>
            <ul className="space-y-px">
              {group.items.map((item) => {
                const isActive = active?.id === item.id;
                const Icon = item.icon;
                return (
                  <li key={item.id}>
                    <Link
                      to={item.path}
                      className={cn(
                        'group relative flex h-7 items-center [@media(max-height:820px)]:h-6 gap-3 rounded-[10px] px-3 text-[13px] font-medium transition-colors duration-150',
                        isActive ? 'text-white' : 'text-muted hover:bg-surface-2 hover:text-fg',
                      )}
                      aria-current={isActive ? 'page' : undefined}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="sidebar-active"
                          className="bg-brand absolute inset-0 rounded-[10px] shadow-[inset_0_1px_0_rgb(255_255_255/0.2),0_8px_22px_-10px_var(--accent)]"
                          transition={{ type: 'spring', stiffness: 520, damping: 40 }}
                        />
                      )}
                      <Icon className={cn('relative size-4 shrink-0', isActive ? 'text-white' : 'text-subtle group-hover:text-fg')} />
                      <span className="relative truncate">{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <SidebarStatus />
    </aside>
  );
}

export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,#f6a560,#e8743b)] font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.35)]"
      style={{ width: size, height: size, fontSize: size * 0.36 }}
      aria-hidden
    >
      {initials}
    </span>
  );
}
