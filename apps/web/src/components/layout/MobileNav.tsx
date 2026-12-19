import { Link, useRouterState } from '@tanstack/react-router';
import { motion } from 'motion/react';
import { Ellipsis } from 'lucide-react';
import { useState } from 'react';
import { findNavItem, useNav } from '@/app/nav';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/cn';
import { toneClass } from '@/components/ui/Tile';

/** Onderbalk op gsm, met "Meer" voor alle andere onderdelen. */
export function MobileNav() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const active = findNavItem(pathname);
  const [moreOpen, setMoreOpen] = useState(false);
  const { groups: navGroups, items: navItems, mobilePrimary } = useNav();
  const primary = mobilePrimary.map((id) => navItems.find((n) => n.id === id)!);
  const inMore = active && !mobilePrimary.includes(active.id);

  return (
    <>
      <nav
        className="-mx-2.5 -mt-2 grid shrink-0 auto-rows-[58px] grid-cols-5 border-t border-[var(--glass-border)] bg-surface-solid px-2 pb-[env(safe-area-inset-bottom)] text-fg sm:-mx-3 sm:-mt-3 lg:hidden"
        aria-label="Hoofdmenu"
      >
        {primary.map((item) => (
          <Tab key={item.id} to={item.path} label={item.label} Icon={item.icon} active={active?.id === item.id} tone={toneClass[item.tone]} />
        ))}
        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          className={cn('relative flex flex-col items-center justify-center gap-1 text-[10.5px] font-medium', inMore ? 'text-white' : 'text-muted')}
        >
          {inMore && <ActiveBlob />}
          <Ellipsis className="relative size-[21px]" />
          <span className="relative max-w-full truncate px-0.5">{inMore ? active.label : 'Meer'}</span>
        </button>
      </nav>

      <Dialog open={moreOpen} onOpenChange={setMoreOpen} title="Alle onderdelen">
        <div className="space-y-3">
          {navGroups.map((group) => (
            <section key={group.label}>
              <p className="mb-1.5 text-[11px] font-semibold tracking-wider text-subtle uppercase">{group.label}</p>
              <div className="grid grid-cols-4 gap-1.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = active?.id === item.id;
                  return (
                    <Link
                      key={item.id}
                      to={item.path}
                      onClick={() => setMoreOpen(false)}
                      className={cn(
                        'flex h-[66px] flex-col items-center justify-center gap-1 rounded-2xl border text-[11.5px] font-medium transition-[transform,background-color] active:scale-95',
                        toneClass[item.tone],
                        isActive ? 'border-line-strong bg-surface-solid text-fg' : 'border-line bg-sunken text-muted',
                      )}
                    >
                      <span className={cn('grid size-8 place-items-center rounded-xl [&_svg]:size-[17px]', isActive ? 'tile' : 'tile-soft')}>
                        <Icon />
                      </span>
                      <span className="max-w-full truncate px-1">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </Dialog>
    </>
  );
}

function Tab({ to, label, Icon, active, tone }: { to: string; label: string; Icon: React.ComponentType<{ className?: string }>; active: boolean; tone: string }) {
  return (
    <Link
      to={to}
      className={cn(
        'relative flex flex-col items-center justify-center gap-1 text-[10.5px] font-medium transition-colors',
        tone,
        active ? 'text-white' : 'text-muted',
      )}
      aria-current={active ? 'page' : undefined}
    >
      {active && <ActiveBlob />}
      <Icon className={cn('relative size-[20px] transition-transform duration-200', active && 'text-white')} />
      <span className="relative">{label}</span>
    </Link>
  );
}

function ActiveBlob() {
  return (
    <motion.span
      layoutId="mobile-active"
      className="bg-brand absolute inset-x-1 inset-y-1.5 rounded-[14px]"
      transition={{ type: 'spring', stiffness: 500, damping: 38 }}
    />
  );
}
