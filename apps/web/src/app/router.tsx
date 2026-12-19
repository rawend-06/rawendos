import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, createRoute, createRouter, lazyRouteComponent, Outlet, redirect, Link, useRouter } from '@tanstack/react-router';
import { LogoMark } from '@/components/brand/LogoMark';
import { AppShell } from '@/components/layout/AppShell';
import { ApiError, errorMessage } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { authStatusQuery } from '@/features/auth/queries';
import { LoginPage } from '@/features/auth/LoginPage';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { ComingSoonPage } from '@/features/placeholder/ComingSoonPage';
import { agendaViews, type AgendaView } from '@rawendos/shared';
import { navItems, type NavItem } from './nav';
import { settingsTabs, type SettingsTab } from '@/features/settings/tabs';

interface RouterContext {
  queryClient: QueryClient;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
  notFoundComponent: NotFound,
  errorComponent: ErrorScreen,
});

const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/setup',
  beforeLoad: async ({ context }) => {
    const status = await context.queryClient.ensureQueryData(authStatusQuery);
    if (!status.setupRequired) throw redirect({ to: status.user ? '/' : '/login' });
  },
  component: lazyRouteComponent(() => import('@/features/auth/SetupPage'), 'SetupPage'),
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => ({
    redirect: typeof search.redirect === 'string' ? search.redirect : undefined,
  }),
  beforeLoad: async ({ context }) => {
    const status = await context.queryClient.ensureQueryData(authStatusQuery);
    if (status.setupRequired) throw redirect({ to: '/setup' });
    if (status.user) throw redirect({ to: '/' });
  },
  component: function Login() {
    const { redirect: target } = loginRoute.useSearch();
    return <LoginPage redirect={target} />;
  },
});

/** Alles hierbinnen vraagt een ingelogde gebruiker. */
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: async ({ context, location }) => {
    const status = await context.queryClient.ensureQueryData(authStatusQuery);
    if (status.setupRequired) throw redirect({ to: '/setup' });
    if (!status.user) {
      throw redirect({ to: '/login', search: { redirect: location.pathname === '/' ? undefined : location.href } });
    }
  },
  component: AppShell,
});

/** Beheeronderdelen: een gebruiker wordt teruggestuurd naar het overzicht (de API weigert het ook). */
const guard = (item: NavItem | undefined) => async ({ context }: { context: RouterContext }) => {
  if (!item?.admin) return;
  const status = await context.queryClient.ensureQueryData(authStatusQuery);
  if (status.user?.role !== 'admin') throw redirect({ to: '/' });
};
const navItem = (id: string) => navItems.find((n) => n.id === id);

// Alleen het overzicht zit in de startbundel; elke andere pagina wordt pas geladen als je ze opent.
const dashboardRoute = createRoute({ getParentRoute: () => appRoute, path: '/', component: DashboardPage });
const settingsRoute = createRoute({ getParentRoute: () => appRoute, path: '/instellingen', validateSearch: (s: Record<string, unknown>): { tab?: SettingsTab } => ({ tab: settingsTabs.some((t) => t.id === s.tab) ? (s.tab as SettingsTab) : undefined }), component: lazyRouteComponent(() => import('@/features/settings/SettingsPage'), 'SettingsPage') });
const serverRoute = createRoute({ getParentRoute: () => appRoute, path: '/server', beforeLoad: guard(navItem('server')), component: lazyRouteComponent(() => import('@/features/server/ServerPage'), 'ServerPage') });
const notificationsRoute = createRoute({ getParentRoute: () => appRoute, path: '/meldingen', component: lazyRouteComponent(() => import('@/features/notifications/NotificationsPage'), 'NotificationsPage') });
const websitesRoute = createRoute({ getParentRoute: () => appRoute, path: '/websites', beforeLoad: guard(navItem('websites')), component: lazyRouteComponent(() => import('@/features/hosting/WebsitesPage'), 'WebsitesPage') });
const containersRoute = createRoute({ getParentRoute: () => appRoute, path: '/containers', beforeLoad: guard(navItem('containers')), component: lazyRouteComponent(() => import('@/features/hosting/ContainersPage'), 'ContainersPage') });

const filesRoute = createRoute({ getParentRoute: () => appRoute, path: '/bestanden', beforeLoad: guard(navItem('files')), component: lazyRouteComponent(() => import('@/features/files/FilesPage'), 'FilesPage') });
const terminalRoute = createRoute({ getParentRoute: () => appRoute, path: '/terminal', beforeLoad: guard(navItem('terminal')), component: lazyRouteComponent(() => import('@/features/terminal/TerminalPage'), 'TerminalPage') });

// Fase 4: persoonlijke hub.
const AgendaPage = lazyRouteComponent(() => import('@/features/agenda/AgendaPage'), 'AgendaPage');
const TomorrowPage = lazyRouteComponent(() => import('@/features/tomorrow/TomorrowPage'), 'TomorrowPage');
const TasksPage = lazyRouteComponent(() => import('@/features/tasks/TasksPage'), 'TasksPage');
const NotesPage = lazyRouteComponent(() => import('@/features/notes/NotesPage'), 'NotesPage');
const CountdownsPage = lazyRouteComponent(() => import('@/features/countdowns/CountdownsPage'), 'CountdownsPage');
const ExpensesPage = lazyRouteComponent(() => import('@/features/expenses/ExpensesPage'), 'ExpensesPage');
// `?date=2027-01-05&view=day` springt in de agenda naar een dag.
const agendaRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/agenda',
  validateSearch: (s: Record<string, unknown>): { date?: string; view?: AgendaView } => ({
    date: typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? s.date : undefined,
    view: agendaViews.includes(s.view as AgendaView) ? (s.view as AgendaView) : undefined,
  }),
  component: AgendaPage,
});
const tomorrowRoute = createRoute({ getParentRoute: () => appRoute, path: '/morgen', component: TomorrowPage });
const openSearch = (s: Record<string, unknown>): { open?: string } => ({ open: typeof s.open === 'string' && /^[\w-]{1,64}$/.test(s.open) ? s.open : undefined });
const tasksRoute = createRoute({ getParentRoute: () => appRoute, path: '/taken', validateSearch: openSearch, component: TasksPage });
const notesRoute = createRoute({ getParentRoute: () => appRoute, path: '/notities', validateSearch: openSearch, component: NotesPage });
const countdownsRoute = createRoute({ getParentRoute: () => appRoute, path: '/aftellen', component: CountdownsPage });
const expensesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/uitgaven',
  validateSearch: (s: Record<string, unknown>): { month?: string } => ({ month: typeof s.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s.month) ? s.month : undefined }),
  component: ExpensesPage,
});

// Fase 5: thuisnetwerk (alleen voor de beheerder).
const networkRoute = createRoute({ getParentRoute: () => appRoute, path: '/netwerk', beforeLoad: guard(navItem('network')), component: lazyRouteComponent(() => import('@/features/network/NetworkPage'), 'NetworkPage') });
const devicesRoute = createRoute({ getParentRoute: () => appRoute, path: '/apparaten', beforeLoad: guard(navItem('devices')), component: lazyRouteComponent(() => import('@/features/devices/DevicesPage'), 'DevicesPage') });
const firewallRoute = createRoute({ getParentRoute: () => appRoute, path: '/firewall', beforeLoad: guard(navItem('firewall')), component: lazyRouteComponent(() => import('@/features/firewall/FirewallPage'), 'FirewallPage') });
const energyRoute = createRoute({ getParentRoute: () => appRoute, path: '/energie', beforeLoad: guard(navItem('energy')), component: lazyRouteComponent(() => import('@/features/energy/EnergyPage'), 'EnergyPage') });

// Fase 6: delen, printer (voor iedereen), databases en apps (beheerder).
const idParam = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : undefined);
const shareRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/delen',
  // `shared=1` komt van het deelmenu op Android, zie public/share-target.js.
  validateSearch: (s: Record<string, unknown>): { open?: string; shared?: boolean } => ({ open: idParam(s.open), shared: s.shared ? true : undefined }),
  component: lazyRouteComponent(() => import('@/features/share/SharePage'), 'SharePage'),
});
const printerRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/printer',
  validateSearch: (s: Record<string, unknown>): { share?: string } => ({ share: idParam(s.share) }),
  component: lazyRouteComponent(() => import('@/features/printer/PrinterPage'), 'PrinterPage'),
});
const databasesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/databases',
  beforeLoad: guard(navItem('databases')),
  validateSearch: (s: Record<string, unknown>): { server?: string; db?: string } => ({ server: typeof s.server === 'string' ? s.server : undefined, db: typeof s.db === 'string' ? s.db : undefined }),
  component: lazyRouteComponent(() => import('@/features/databases/DatabasesPage'), 'DatabasesPage'),
});
const appsRoute = createRoute({ getParentRoute: () => appRoute, path: '/apps', beforeLoad: guard(navItem('apps')), component: lazyRouteComponent(() => import('@/features/apps/AppsPage'), 'AppsPage') });

/** Openbare link naar een gedeeld bestand: zonder inloggen. */
const publicShareRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/d/$token',
  component: lazyRouteComponent(() => import('@/features/share/PublicSharePage'), 'PublicSharePage'),
});

const built = new Set(['overview', 'settings', 'server', 'notifications', 'websites', 'containers', 'files', 'terminal', 'agenda', 'tomorrow', 'tasks', 'notes', 'countdowns', 'expenses', 'network', 'devices', 'firewall', 'energy', 'share', 'printer', 'databases', 'apps']);

// Onderdelen uit latere fases krijgen voorlopig een "komt eraan"-pagina.
const comingSoonRoutes = navItems
  .filter((item) => !built.has(item.id))
  .map((item) =>
    createRoute({
      getParentRoute: () => appRoute,
      path: item.path,
      beforeLoad: guard(item),
      component: () => <ComingSoonPage item={item} />,
    }),
  );

const routeTree = rootRoute.addChildren([
  setupRoute,
  loginRoute,
  publicShareRoute,
  appRoute.addChildren([dashboardRoute, settingsRoute, serverRoute, notificationsRoute, websitesRoute, containersRoute, filesRoute, terminalRoute, agendaRoute, tomorrowRoute, tasksRoute, notesRoute, countdownsRoute, expensesRoute, networkRoute, devicesRoute, firewallRoute, energyRoute, shareRoute, printerRoute, databasesRoute, appsRoute, ...comingSoonRoutes]),
]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: 'intent',
    scrollRestoration: true,
  });
}

/** Bv. server onbereikbaar: rustig melden en opnieuw laten proberen. */
function ErrorScreen({ error, reset }: { error: unknown; reset: () => void }) {
  const router = useRouter();
  const offline = error instanceof ApiError && (error.status === 0 || error.status >= 502);
  return (
    <div className="grid min-h-dvh place-items-center p-6">
      <div className="glass max-w-sm rounded-3xl p-8 text-center">
        <LogoMark size={48} className="mx-auto" />
        <h1 className="mt-5 text-xl font-semibold tracking-[-0.02em]">
          {offline ? 'Server niet bereikbaar' : 'Er ging iets mis'}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          {offline
            ? 'RawendOS kan je server nu niet bereiken. Controleer je verbinding of probeer zo opnieuw.'
            : errorMessage(error)}
        </p>
        <Button
          variant="primary"
          className="mt-6"
          onClick={() => {
            reset();
            void router.invalidate();
          }}
        >
          Opnieuw proberen
        </Button>
      </div>
    </div>
  );
}

function NotFound() {
  return (
    <div className="grid min-h-[60dvh] place-items-center p-6 text-center">
      <div>
        <p className="text-gradient text-6xl font-bold tracking-tight">404</p>
        <p className="mt-2 text-muted">Deze pagina bestaat niet.</p>
        <Link to="/" className="mt-6 inline-block">
          <Button variant="primary">Naar het overzicht</Button>
        </Link>
      </div>
    </div>
  );
}
