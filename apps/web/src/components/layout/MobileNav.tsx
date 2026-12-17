import { Link, useRouterState } from '@tanstack/react-router';
import { motion } from 'motion/react';
import { Ellipsis } from 'lucide-react';
import { useState } from 'react';
import { findNavItem, mobilePrimary, navGroups, navItems } from '@/app/nav';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/cn';

/** Onderbalk op gsm, met "Meer" voor alle andere onderdelen. */
export function MobileNav() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const active = findNavItem(pathname);
  const [moreOpen, setMoreOpen] = useState(false);
  const primary = mobilePrimary.map((id) => navItems.find((n) => n.id === id)!);
  const inMore = active && !mobilePrimary.includes(active.id);

  return (
    <>
      <nav
        className="glass-strong fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 grid h-16 grid-cols-5 rounded-[22px] px-1.5 lg:hidden"
        aria-label="Hoofdmenu"
      >
        {primary.map((item) => (
          <Tab key={item.id} to={item.path} label={item.label} Icon={item.icon} active={active?.id === item.id} />
        ))}
        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          className={cn('relative flex flex-col items-center justify-center gap-1 text-[10.5px] font-medium', inMore ? 'text-fg' : 'text-subtle')}
        >
          {inMore && <ActiveBlob />}
          <Ellipsis className="relative size-[21px]" />
          <span className="relative">{inMore ? active.label : 'Meer'}</span>
        </button>
      </nav>

      <Dialog open={moreOpen} onOpenChange={setMoreOpen} title="Alle onderdelen">
        <div className="space-y-5">
          {navGroups.map((group) => (
            <section key={group.label}>
              <p className="mb-2 text-[11px] font-semibold tracking-wider text-subtle uppercase">{group.label}</p>
              <div className="grid grid-cols-4 gap-2">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = active?.id === item.id;
                  return (
                    <Link
                      key={item.id}
                      to={item.path}
                      onClick={() => setMoreOpen(false)}
                      className={cn(
                        'flex aspect-square flex-col items-center justify-center gap-1.5 rounded-2xl border text-[11.5px] font-medium transition-[transform,background-color] active:scale-95',
                        isActive ? 'border-accent/30 bg-accent-soft text-accent' : 'border-line bg-sunken text-muted',
                      )}
                    >
                      <Icon className="size-[22px]" />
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

function Tab({ to, label, Icon, active }: { to: string; label: string; Icon: React.ComponentType<{ className?: string }>; active: boolean }) {
  return (
    <Link
      to={to}
      className={cn(
        'relative flex flex-col items-center justify-center gap-1 text-[10.5px] font-medium transition-colors',
        active ? 'text-fg' : 'text-subtle',
      )}
      aria-current={active ? 'page' : undefined}
    >
      {active && <ActiveBlob />}
      <Icon className={cn('relative size-[21px] transition-transform duration-200', active && 'scale-105 text-accent')} />
      <span className="relative">{label}</span>
    </Link>
  );
}

function ActiveBlob() {
  return (
    <motion.span
      layoutId="mobile-active"
      className="absolute inset-x-1.5 inset-y-2 rounded-2xl bg-accent-soft"
      transition={{ type: 'spring', stiffness: 500, damping: 38 }}
    />
  );
}
