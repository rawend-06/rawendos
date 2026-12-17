import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, createRoute, createRouter, Outlet, redirect, Link, useRouter } from '@tanstack/react-router';
import { LogoMark } from '@/components/brand/LogoMark';
import { AppShell } from '@/components/layout/AppShell';
import { ApiError, errorMessage } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { authStatusQuery } from '@/features/auth/queries';
import { LoginPage } from '@/features/auth/LoginPage';
import { SetupPage } from '@/features/auth/SetupPage';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { FilesPage } from '@/features/files/FilesPage';
import { ContainersPage } from '@/features/hosting/ContainersPage';
import { WebsitesPage } from '@/features/hosting/WebsitesPage';
import { ComingSoonPage } from '@/features/placeholder/ComingSoonPage';
import { NotificationsPage } from '@/features/notifications/NotificationsPage';
import { ServerPage } from '@/features/server/ServerPage';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { TerminalPage } from '@/features/terminal/TerminalPage';
import { navItems, type NavItem } from './nav';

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
  component: SetupPage,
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

const dashboardRoute = createRoute({ getParentRoute: () => appRoute, path: '/', component: DashboardPage });
const settingsRoute = createRoute({ getParentRoute: () => appRoute, path: '/instellingen', component: SettingsPage });
const serverRoute = createRoute({ getParentRoute: () => appRoute, path: '/server', beforeLoad: guard(navItem('server')), component: ServerPage });
const notificationsRoute = createRoute({ getParentRoute: () => appRoute, path: '/meldingen', component: NotificationsPage });
const websitesRoute = createRoute({ getParentRoute: () => appRoute, path: '/websites', beforeLoad: guard(navItem('websites')), component: WebsitesPage });
const containersRoute = createRoute({ getParentRoute: () => appRoute, path: '/containers', beforeLoad: guard(navItem('containers')), component: ContainersPage });

const filesRoute = createRoute({ getParentRoute: () => appRoute, path: '/bestanden', beforeLoad: guard(navItem('files')), component: FilesPage });
const terminalRoute = createRoute({ getParentRoute: () => appRoute, path: '/terminal', beforeLoad: guard(navItem('terminal')), component: TerminalPage });

const built = new Set(['overview', 'settings', 'server', 'notifications', 'websites', 'containers', 'files', 'terminal']);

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
  appRoute.addChildren([dashboardRoute, settingsRoute, serverRoute, notificationsRoute, websitesRoute, containersRoute, filesRoute, terminalRoute, ...comingSoonRoutes]),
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
