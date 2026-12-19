import { Navigate, Outlet, useRouterState } from '@tanstack/react-router';
import { motion } from 'motion/react';
import { useState } from 'react';
import { useGlobalShortcuts } from '@/app/shortcuts';
import { UserContext, useAuthStatus } from '@/features/auth/queries';
import { LiveProvider } from '@/features/live/live';
import { ConfirmHost } from '@/features/admin/confirm';
import { AskHost } from '@/components/ui/Ask';
import { ScopeHost } from '@/features/agenda/scope';
import { usePushHost } from '@/features/notifications/push';
import { findNavItem } from '@/app/nav';
import { toneClass } from '@/components/ui/Tile';
import { cn } from '@/lib/cn';
import { useUndoShortcut } from '@/features/personal/undo';
import { ActingBar } from './ActingBar';
import { CommandPalette } from './CommandPalette';
import { MobileNav } from './MobileNav';
import { ShortcutsDialog } from './ShortcutsDialog';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';

export function AppShell() {
  const { data } = useAuthStatus();

  // Na uitloggen (of als de sessie verloopt) meteen terug naar het inlogscherm.
  if (!data?.user) return <Navigate to="/login" />;

  return (
    <UserContext.Provider value={data.user}>
      <LiveProvider>
        <Shell />
      </LiveProvider>
    </UserContext.Provider>
  );
}

function Shell() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const tone = findNavItem(pathname)?.tone ?? 'violet';
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteMode, setPaletteMode] = useState<'search' | 'add'>('search');
  const openPalette = (mode: 'search' | 'add') => {
    setPaletteMode(mode);
    setPaletteOpen(true);
  };
  const [helpOpen, setHelpOpen] = useState(false);

  useUndoShortcut();
  usePushHost();
  useGlobalShortcuts({ openPalette: () => openPalette('search'), openAdd: () => openPalette('add'), openHelp: () => setHelpOpen(true) });

  return (
    // Laptop: één vast scherm. Gsm: de balken blijven staan en de inhoud ertussen scrollt.
    <div className="mx-auto flex h-dvh max-w-[1680px] gap-3 overflow-hidden px-2.5 pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-3 lg:p-3">
      <a
        href="#inhoud"
        className="sr-only z-50 rounded-xl bg-brand px-4 py-2 text-white focus:not-sr-only focus:fixed focus:top-4 focus:left-4"
      >
        Naar de inhoud
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col gap-2 sm:gap-3">
        <Topbar onSearch={() => openPalette('search')} onAdd={() => openPalette('add')} onShortcuts={() => setHelpOpen(true)} />
        <ActingBar />
        <main id="inhoud" className={cn('flex min-h-0 min-w-0 flex-1 flex-col lg:panel lg:overflow-hidden lg:rounded-[20px]', toneClass[tone])}>
          <motion.div
            key={pathname}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }}
            className="flex min-h-0 flex-1 flex-col px-0.5 pt-1 max-lg:overflow-x-hidden max-lg:overflow-y-auto max-lg:pb-3 max-lg:[scrollbar-width:none] lg:p-5"
          >
            <Outlet />
          </motion.div>
        </main>
        <MobileNav />
      </div>
      <CommandPalette open={paletteOpen} mode={paletteMode} onOpenChange={setPaletteOpen} onShowShortcuts={() => setHelpOpen(true)} />
      <ShortcutsDialog open={helpOpen} onOpenChange={setHelpOpen} />
      <AskHost />
      <ConfirmHost />
      <ScopeHost />
    </div>
  );
}
