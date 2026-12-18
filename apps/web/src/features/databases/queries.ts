import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreatedDb, DbBackup, DbServerList, DbTable, Job, NewDbInput, QueryResult } from '@rawendos/shared';
import { toast } from '@/components/ui/Toaster';
import { isCancelled, withConfirm } from '@/features/admin/confirm';
import { api, ApiError, errorMessage } from '@/lib/api';

export interface Target {
  server: string;
  database: string;
}
const enc = encodeURIComponent;

export const useDatabases = () => useQuery({ queryKey: ['databases', 'list'], queryFn: () => api.get<DbServerList>('/api/databases'), staleTime: 30_000, retry: 1 });

export const useTables = (t: Target | null) =>
  useQuery({ queryKey: ['databases', 'tables', t?.server, t?.database], queryFn: () => api.get<DbTable[]>(`/api/databases/tables?server=${enc(t!.server)}&database=${enc(t!.database)}`), enabled: !!t, retry: false });

export const useDbBackups = (enabled: boolean) => useQuery({ queryKey: ['databases', 'backups'], queryFn: () => api.get<DbBackup[]>('/api/databases/backups'), enabled });

export function useDbActions() {
  const qc = useQueryClient();
  return {
    query: useMutation({
      mutationFn: (v: Target & { sql: string; write: boolean }) => withConfirm(() => api.post<QueryResult>('/api/databases/query', v), 'Deze query mag je database wijzigen.'),
      onSuccess: (_r, v) => v.write && void qc.invalidateQueries({ queryKey: ['databases'], predicate: (q) => q.queryKey[1] !== 'backups' }),
    }),
    create: useMutation({
      mutationFn: (v: NewDbInput) => withConfirm(() => api.post<CreatedDb>('/api/databases', v), 'Je maakt een nieuwe database.'),
      onSuccess: () => qc.invalidateQueries({ queryKey: ['databases', 'list'] }),
    }),
    backup: useMutation({ mutationFn: (t: Target) => api.post<Job>('/api/databases/backups', t), onError: (e) => toast.error(errorMessage(e)) }),
    removeBackup: useMutation({
      mutationFn: (id: string) => withConfirm(() => api.delete(`/api/databases/backups/${enc(id)}`), 'Je wist een backup.'),
      onSuccess: () => qc.invalidateQueries({ queryKey: ['databases', 'backups'] }),
      onError: (e) => isCancelled(e) || toast.error(errorMessage(e)),
    }),
  };
}

/** Geeft de CSV als tekst, en of er te veel rijen waren. */
export async function exportCsv(v: Target & { sql: string }): Promise<{ text: string; truncated: boolean }> {
  const res = await fetch('/api/databases/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v) });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
    throw new ApiError(res.status, err?.error ?? 'error', err?.message ?? 'Exporteren lukte niet.');
  }
  return { text: await res.text(), truncated: res.headers.get('X-Truncated') === '1' };
}

/** Bij SQLite is de naam een volledig pad; dan volstaat de bestandsnaam. */
export const shortName = (name: string) => name.split(/[\\/]/).pop() || name;
