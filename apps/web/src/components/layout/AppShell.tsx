import { Navigate, Outlet, useRouterState } from '@tanstack/react-router';
import { motion } from 'motion/react';
import { useState } from 'react';
import { useGlobalShortcuts } from '@/app/shortcuts';
import { UserContext, useAuthStatus } from '@/features/auth/queries';
import { CommandPalette } from './CommandPalette';
import { MobileNav } from './MobileNav';
import { ShortcutsDialog } from './ShortcutsDialog';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';

export function AppShell() {
  const { data } = useAuthStatus();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  useGlobalShortcuts({ openPalette: () => setPaletteOpen(true), openHelp: () => setHelpOpen(true) });

  // Na uitloggen (of als de sessie verloopt) meteen terug naar het inlogscherm.
  if (!data?.user) return <Navigate to="/login" />;

  return (
    <UserContext.Provider value={data.user}>
    <div className="mx-auto flex min-h-dvh max-w-[1680px] gap-3 p-3">
      <a
        href="#inhoud"
        className="sr-only z-50 rounded-xl bg-accent px-4 py-2 text-white focus:not-sr-only focus:fixed focus:top-4 focus:left-4"
      >
        Naar de inhoud
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <Topbar onSearch={() => setPaletteOpen(true)} onShortcuts={() => setHelpOpen(true)} />
        <main id="inhoud" className="min-w-0 flex-1 pb-24 lg:pb-4">
          <motion.div
            key={pathname}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.32, ease: [0.2, 0.8, 0.2, 1] }}
          >
            <Outlet />
          </motion.div>
        </main>
      </div>
      <MobileNav />
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} onShowShortcuts={() => setHelpOpen(true)} />
      <ShortcutsDialog open={helpOpen} onOpenChange={setHelpOpen} />
    </div>
    </UserContext.Provider>
  );
}
