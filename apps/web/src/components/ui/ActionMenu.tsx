import * as Menu from '@radix-ui/react-dropdown-menu';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface MenuAction {
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  hidden?: boolean;
}

/** Klein menu met acties (bv. "…" achter een bestand). `actions` met `null` worden scheidingslijnen. */
export function ActionMenu({ trigger, actions, align = 'end' }: { trigger: ReactNode; actions: (MenuAction | null)[]; align?: 'start' | 'end' }) {
  const visible = actions.filter((a) => a === null || !a.hidden);
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger asChild>{trigger}</Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className="glass-strong z-50 min-w-52 origin-[var(--radix-dropdown-menu-content-transform-origin)] rounded-2xl p-1.5 data-[state=closed]:animate-[menu-out_120ms_ease-in] data-[state=open]:animate-[menu-in_160ms_cubic-bezier(0.2,0.8,0.2,1)]"
          onClick={(e) => e.stopPropagation()}
        >
          {visible.map((a, i) =>
            a === null ? (
              i > 0 && i < visible.length - 1 ? <Menu.Separator key={i} className="mx-1 my-1 h-px bg-line" /> : null
            ) : (
              <Menu.Item
                key={a.label}
                onSelect={a.onSelect}
                className={cn(
                  'flex h-11 lg:h-9 w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-[13.5px] outline-none transition-colors [&_svg]:size-4',
                  a.danger ? 'text-danger data-[highlighted]:bg-danger/10' : 'text-muted data-[highlighted]:bg-sunken data-[highlighted]:text-fg',
                )}
              >
                {a.icon}
                {a.label}
              </Menu.Item>
            ),
          )}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
