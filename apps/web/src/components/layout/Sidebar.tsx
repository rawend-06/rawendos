import { Link, useRouterState } from '@tanstack/react-router';
import { motion } from 'motion/react';
import { findNavItem, navGroups } from '@/app/nav';
import { Logo } from '@/components/brand/LogoMark';
import { cn } from '@/lib/cn';
import { useUser } from '@/features/auth/queries';

export function Sidebar() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const active = findNavItem(pathname);
  const user = useUser();

  return (
    <aside className="glass sticky top-3 hidden h-[calc(100dvh-1.5rem)] w-[248px] shrink-0 flex-col rounded-[26px] lg:flex">
      <div className="px-5 pt-5 pb-3">
        <Link to="/" className="rounded-xl" aria-label="RawendOS, naar het overzicht">
          <Logo size={34} />
        </Link>
      </div>

      <nav className="flex-1 space-y-4 overflow-y-auto px-3 pb-3" aria-label="Hoofdmenu">
        {navGroups.map((group) => (
          <div key={group.label}>
            <p className="px-3 pb-1.5 text-[10.5px] font-semibold tracking-[0.08em] text-subtle uppercase">{group.label}</p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const isActive = active?.id === item.id;
                const Icon = item.icon;
                return (
                  <li key={item.id}>
                    <Link
                      to={item.path}
                      className={cn(
                        'group relative flex h-9 items-center gap-3 rounded-xl px-3 text-[13.5px] font-medium transition-colors duration-150',
                        isActive ? 'text-white' : 'text-muted hover:bg-sunken hover:text-fg',
                      )}
                      aria-current={isActive ? 'page' : undefined}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="sidebar-active"
                          className="absolute inset-0 rounded-xl bg-[linear-gradient(135deg,var(--accent),color-mix(in_oklab,var(--accent)_70%,var(--accent-2)))] shadow-[inset_0_1px_0_rgb(255_255_255/0.22),0_8px_22px_-10px_var(--accent)]"
                          transition={{ type: 'spring', stiffness: 520, damping: 40 }}
                        />
                      )}
                      <Icon
                        className={cn(
                          'relative size-[17px] shrink-0 transition-transform duration-200 group-hover:scale-110',
                          isActive ? 'text-white' : 'text-subtle group-hover:text-fg',
                        )}
                      />
                      <span className="relative truncate">{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-line p-3">
        <Link
          to="/instellingen"
          className="flex items-center gap-3 rounded-2xl p-2 transition-colors hover:bg-sunken"
        >
          <Avatar name={user.displayName} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold text-fg">{user.displayName}</p>
            <p className="truncate text-[11.5px] text-subtle">paneel.example.com</p>
          </div>
        </Link>
      </div>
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
      className="grid shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,#7c9bff,#22d3ee)] font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.35)]"
      style={{ width: size, height: size, fontSize: size * 0.36 }}
      aria-hidden
    >
      {initials}
    </span>
  );
}
