import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AppAction, AppId, AppList, InstallAppInput, Job } from '@rawendos/shared';
import { toast } from '@/components/ui/Toaster';
import { isCancelled, withConfirm } from '@/features/admin/confirm';
import { api, errorMessage } from '@/lib/api';

export const useApps = () => useQuery({ queryKey: ['apps'], queryFn: () => api.get<AppList>('/api/apps'), refetchInterval: (q) => (q.state.data?.apps.some((a) => a.busy) ? 2500 : 20_000), retry: 1 });

export const useAppValues = (id: AppId, enabled: boolean) => useQuery({ queryKey: ['apps', id, 'values'], queryFn: () => api.get<Record<string, string>>(`/api/apps/${id}/values`), enabled, retry: false, gcTime: 0 });

export function useAppActions() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['apps'] });
    void qc.invalidateQueries({ queryKey: ['containers'] });
    void qc.invalidateQueries({ queryKey: ['databases'] });
  };
  const onError = (e: unknown) => void (isCancelled(e) || toast.error(errorMessage(e)));
  return {
    refresh,
    install: useMutation({ mutationFn: ({ id, input }: { id: AppId; input: InstallAppInput }) => withConfirm(() => api.put<Job>(`/api/apps/${id}`, input), 'Je installeert een app op je server.'), onSuccess: refresh }),
    action: useMutation({ mutationFn: ({ id, action }: { id: AppId; action: AppAction }) => api.post<Job>(`/api/apps/${id}/${action}`), onSuccess: refresh, onError }),
    remove: useMutation({ mutationFn: ({ id, purge }: { id: AppId; purge: boolean }) => withConfirm(() => api.delete<Job>(`/api/apps/${id}?purge=${purge ? 1 : 0}`), 'Je verwijdert een app van je server.'), onSuccess: refresh, onError }),
    secrets: useMutation({ mutationFn: (id: AppId) => withConfirm(() => api.get<{ label: string; value: string }[]>(`/api/apps/${id}/secrets`), 'Je bekijkt de wachtwoorden van een app.'), onError, gcTime: 0 }),
  };
}

/** Sterk wachtwoord zonder tekens die in een .env-bestand iets anders betekenen. */
export function randomPassword(length = 20): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  // Bytes boven het laatste volledige veelvoud overslaan, zodat elk teken even vaak voorkomt.
  const limit = 256 - (256 % chars.length);
  let out = '';
  while (out.length < length) for (const b of crypto.getRandomValues(new Uint8Array(length))) if (b < limit && out.length < length) out += chars[b % chars.length];
  return out;
}
