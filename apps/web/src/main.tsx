import '@/lib/insecure';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { MotionConfig } from 'motion/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { createAppRouter } from '@/app/router';
import { ThemeProvider } from '@/app/theme';
import { Toaster } from '@/components/ui/Toaster';
import { authStatusQuery } from '@/features/auth/queries';
import { ApiError } from '@/lib/api';
import { watchKeyboard } from '@/lib/keyboard';
import '@/styles/global.css';

const queryClient: QueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, error) => !(error instanceof ApiError && error.status < 500 && error.status > 0) && count < 2,
      refetchOnWindowFocus: true,
    },
  },
  queryCache: new QueryCache({
    // Sessie verlopen of uitgelogd op een ander toestel: terug naar het inlogscherm.
    onError: (error) => {
      if (error instanceof ApiError && error.status === 401) {
        queryClient.setQueryData(authStatusQuery.queryKey, (old) => (old ? { ...old, user: null } : old));
      }
    },
  }),
});

watchKeyboard();

const router = createAppRouter(queryClient);

// Nieuwe versie van de app wordt op de achtergrond geladen en bij de volgende start gebruikt.
if (import.meta.env.PROD) registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <MotionConfig reducedMotion="user">
          <RouterProvider router={router} />
          <Toaster />
        </MotionConfig>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
);
