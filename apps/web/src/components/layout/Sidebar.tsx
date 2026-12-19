import { Link, useRouterState } from '@tanstack/react-router';
import { motion } from 'motion/react';
import type { CSSProperties } from 'react';
import { findNavItem, useNav } from '@/app/nav';
import { Logo } from '@/components/brand/LogoMark';
import { toneClass } from '@/components/ui/Tile';
import { cn } from '@/lib/cn';
import { followPointer } from '@/lib/follow-pointer';
import { SidebarStatus } from './SidebarStatus';

export function Sidebar() {
  const { groups: navGroups } = useNav();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const active = findNavItem(pathname);
  const rows = navGroups.reduce((n, g) => n + g.items.length, 0);

  return (
    <aside className="glass hidden w-[236px] shrink-0 flex-col rounded-[26px] text-fg lg:flex">
      <div className="px-5 pt-4 pb-2.5 [@media(max-height:820px)]:pt-3 [@media(max-height:820px)]:pb-1.5">
        <Link to="/" className="rounded-xl" aria-label="RawendOS, naar het overzicht">
          <Logo size={32} />
        </Link>
      </div>

      {/* Scrolt nooit: de rijen delen de beschikbare hoogte (cqh) en worden op een laag scherm vanzelf wat lager. */}
      <nav
        className="min-h-0 flex-1 overflow-clip px-3 pb-1.5 [container-type:size]"
        style={{ '--row': `clamp(15px, calc((100cqh - ${navGroups.length * 25}px) / ${rows}), 32px)` } as CSSProperties}
        aria-label="Hoofdmenu"
      >
        {navGroups.map((group) => (
          <div key={group.label} className={cn('pb-2', toneClass[group.items[0]?.tone ?? 'violet'])}>
            <p className="h-[17px] px-3 text-[10px] leading-[15px] font-semibold tracking-[0.12em] text-subtle uppercase">{group.label}</p>
            <ul>
              {group.items.map((item) => {
                const isActive = active?.id === item.id;
                const Icon = item.icon;
                return (
                  <li key={item.id}>
                    <Link
                      to={item.path}
                      className={cn(
                        'nav-link group relative flex h-[var(--row)] items-center gap-3 rounded-[10px] px-3 text-[min(13px,calc(var(--row)-3px))] font-medium transition-colors duration-150',
                        isActive ? 'text-white' : 'text-muted hover:text-fg',
                      )}
                      onPointerMove={followPointer}
                      aria-current={isActive ? 'page' : undefined}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="sidebar-active"
                          className="bg-brand absolute inset-0 rounded-[10px] shadow-[inset_0_1px_0_rgb(255_255_255/0.2),0_8px_22px_-10px_var(--accent)]"
                          transition={{ type: 'spring', stiffness: 520, damping: 40 }}
                        />
                      )}
                      <Icon className={cn('nav-icon relative size-4 shrink-0', isActive ? 'text-white' : 'text-[var(--tone)]')} />
                      <span className="nav-label relative truncate">{item.label}</span>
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
