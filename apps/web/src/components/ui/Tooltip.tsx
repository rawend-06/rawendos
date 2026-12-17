import * as RT from '@radix-ui/react-tooltip';
import type { ReactNode } from 'react';

/** Korte uitleg bij aanwijzen of focussen. Op gsm: tikken en vasthouden. */
export function Tooltip({ content, children, side = 'top' }: { content: ReactNode; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <RT.Provider delayDuration={250}>
      <RT.Root>
        <RT.Trigger asChild>{children}</RT.Trigger>
        <RT.Portal>
          <RT.Content
            side={side}
            sideOffset={8}
            collisionPadding={12}
            className="glass-strong z-50 max-w-64 rounded-xl px-3 py-2 text-[12.5px] leading-relaxed text-fg data-[state=closed]:animate-[menu-out_100ms_ease-in] data-[state=delayed-open]:animate-[menu-in_140ms_cubic-bezier(0.2,0.8,0.2,1)]"
          >
            {content}
          </RT.Content>
        </RT.Portal>
      </RT.Root>
    </RT.Provider>
  );
}
