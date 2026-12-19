import { createContext, useContext } from 'react';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AuthStatus, LoginInput, LoginResult, PublicUser, SessionInfo, SetupInput, TwoFactorSetup } from '@rawendos/shared';
import { api } from '@/lib/api';
import { passkeyLogin } from './passkeys';

export const authStatusQuery = queryOptions({
  queryKey: ['auth', 'status'],
  queryFn: () => api.get<AuthStatus>('/api/auth/status'),
  staleTime: 60_000,
});

const authStatusHash = JSON.stringify(authStatusQuery.queryKey);

export const useAuthStatus = () => useQuery(authStatusQuery);

/**
 * De ingelogde gebruiker. AppShell geeft die door via context, zodat onderdelen
 * nooit "geen gebruiker" zien terwijl er na het uitloggen wordt doorgestuurd.
 */
export const UserContext = createContext<PublicUser | null>(null);

export function useUser(): PublicUser {
  const user = useContext(UserContext);
  if (!user) throw new Error('useUser buiten de ingelogde app');
  return user;
}

const blank = { setupRequired: false, setupAllowed: false, setupCode: false, passkeys: false, actor: null };

function useSetUser() {
  const qc = useQueryClient();
  return (user: PublicUser | null) =>
    qc.setQueryData<AuthStatus>(authStatusQuery.queryKey, (old) => ({
      ...blank,
      ...old,
      user,
    }));
}

export function useLogin() {
  const setUser = useSetUser();
  return useMutation({
    mutationFn: (input: LoginInput) => api.post<LoginResult>('/api/auth/login', input),
    onSuccess: (result) => {
      if (result.status === 'ok') setUser(result.user);
    },
  });
}

export function usePasskeyLogin() {
  const setUser = useSetUser();
  return useMutation({
    mutationFn: passkeyLogin,
    onSuccess: (result) => {
      if (result.status === 'ok') setUser(result.user);
    },
  });
}

export function useTwoFactorLogin() {
  const setUser = useSetUser();
  return useMutation({
    mutationFn: (input: { ticket: string; code: string }) => api.post<LoginResult>('/api/auth/login/two-factor', input),
    onSuccess: (result) => {
      if (result.status === 'ok') setUser(result.user);
    },
  });
}

export function useSetup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SetupInput) =>
      api.post<LoginResult>('/api/auth/setup', input),
    onSuccess: (result) => {
      if (result.status === 'ok') {
        qc.setQueryData<AuthStatus>(authStatusQuery.queryKey, { ...blank, user: result.user });
      }
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post('/api/auth/logout'),
    onSettled: () => {
      // Alle gegevens van de sessie weggooien. De status zelf blijft bestaan (en wordt
      // bijgewerkt), anders merkt de app niet dat je bent uitgelogd.
      qc.removeQueries({ predicate: (q) => q.queryHash !== authStatusHash });
      qc.setQueryData<AuthStatus>(authStatusQuery.queryKey, (old) => ({ ...blank, passkeys: old?.passkeys ?? false, user: null }));
      // Het cijfertje op het app-icoon hoort bij wie ingelogd was.
      void navigator.clearAppBadge?.().catch(() => {});
    },
  });
}

// ---------------------------------------------------------------- account van een gebruiker openen

/**
 * Na het wisselen van account laadt de app helemaal opnieuw, ook in andere tabbladen. Zo blijven
 * er nooit gegevens of een open formulier van het ene account in het andere hangen.
 */
const switched = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('rawendos-account');
const restart = () => window.location.assign('/');
switched?.addEventListener('message', restart);
const afterSwitch = () => {
  switched?.postMessage('switched');
  restart();
};

export const openAccount = (id: number) => api.post(`/api/users/${id}/open`).then(afterSwitch);

export const useReturnToOwnAccount = () => useMutation({ mutationFn: () => api.post('/api/auth/return').then(afterSwitch) });

/** De beheerder die dit account geopend heeft, of null in je eigen account. */
export const useActor = () => useAuthStatus().data?.actor ?? null;

export function useUpdateProfile() {
  const setUser = useSetUser();
  return useMutation({
    mutationFn: (input: { displayName: string }) => api.patch<PublicUser>('/api/auth/profile', input),
    onSuccess: setUser,
  });
}

export const useChangePassword = () =>
  useMutation({ mutationFn: (input: { current: string; next: string }) => api.post('/api/auth/password', input) });

// ---------------------------------------------------------------- toestellen

export const sessionsQuery = queryOptions({
  queryKey: ['auth', 'sessions'],
  queryFn: () => api.get<SessionInfo[]>('/api/auth/sessions'),
});

export function useRevokeSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/auth/sessions/${id}`),
    onSettled: () => qc.invalidateQueries({ queryKey: sessionsQuery.queryKey }),
  });
}

export function useRevokeOtherSessions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post('/api/auth/sessions/revoke-others'),
    onSettled: () => qc.invalidateQueries({ queryKey: sessionsQuery.queryKey }),
  });
}

// ---------------------------------------------------------------- 2FA

export const useStartTwoFactor = () =>
  useMutation({ mutationFn: () => api.post<TwoFactorSetup>('/api/auth/two-factor/setup') });

export function useEnableTwoFactor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => api.post<{ recoveryCodes: string[] }>('/api/auth/two-factor/enable', { code }),
    onSuccess: () => qc.invalidateQueries({ queryKey: authStatusQuery.queryKey }),
  });
}

export function useDisableTwoFactor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { password: string; code: string }) => api.post('/api/auth/two-factor/disable', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: authStatusQuery.queryKey }),
  });
}
