import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DirListing, FileContent, FileEntry, FileRoot, FileSearchResult, HealthReport, Job, MaintenanceTask, PrefKey, PrefValue, TerminalSession, TrashItem, UpdatesInfo } from '@rawendos/shared';
import { api, ApiError } from '@/lib/api';

const enc = encodeURIComponent;

// ---------------------------------------------------------------- voorkeuren

export function usePref<K extends PrefKey>(key: K, fallback: PrefValue<K>) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['prefs', key], queryFn: () => api.get<{ value: PrefValue<K> | null }>(`/api/prefs/${key}`), staleTime: Infinity });
  const save = useMutation({
    mutationFn: (value: PrefValue<K>) => api.put<{ value: PrefValue<K> }>(`/api/prefs/${key}`, { value }),
    onMutate: (value) => qc.setQueryData(['prefs', key], { value }),
    onError: () => qc.invalidateQueries({ queryKey: ['prefs', key] }),
  });
  return { value: query.data?.value ?? fallback, loaded: query.isSuccess, set: (v: PrefValue<K>) => save.mutate(v) };
}

// ---------------------------------------------------------------- bestanden

export const useFileRoots = () => useQuery({ queryKey: ['files', 'roots'], queryFn: () => api.get<FileRoot[]>('/api/files/roots'), staleTime: 300_000, retry: 1 });

export const useDir = (path: string | null) =>
  useQuery({ queryKey: ['files', 'dir', path], queryFn: () => api.get<DirListing>(`/api/files/list?path=${enc(path!)}`), enabled: !!path, placeholderData: keepPreviousData, retry: false });

export const useFileSearch = (path: string | null, q: string) =>
  useQuery({ queryKey: ['files', 'search', path, q], queryFn: () => api.get<FileSearchResult>(`/api/files/search?path=${enc(path!)}&q=${enc(q)}`), enabled: !!path && q.length >= 2, retry: false });

export const useTrash = (enabled: boolean) => useQuery({ queryKey: ['files', 'trash'], queryFn: () => api.get<TrashItem[]>('/api/trash'), enabled });

export const readFile = (path: string) => api.get<FileContent>(`/api/files/read?path=${enc(path)}`);
export const downloadUrl = (path: string, inline = false) => `/api/files/download?path=${enc(path)}${inline ? '&inline=1' : ''}`;

export function useFileActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['files'] });
  const useAction = <I, O>(fn: (input: I) => Promise<O>) => useMutation({ mutationFn: fn, onSuccess: refresh });
  return {
    create: useAction((b: { dir: string; name: string; kind: 'file' | 'dir' }) => api.post<FileEntry>('/api/files/create', b)),
    move: useAction((b: { from: string; to: string }) => api.post<FileEntry>('/api/files/move', b)),
    chmod: useAction((b: { path: string; mode: string }) => api.post<FileEntry>('/api/files/chmod', b)),
    trash: useAction((path: string) => api.post<TrashItem>('/api/files/trash', { path })),
    write: useAction((b: { path: string; content: string; expectedModifiedAt?: number }) => api.put<FileEntry>('/api/files/write', b)),
    restore: useAction((id: string) => api.post<FileEntry>(`/api/trash/${id}/restore`)),
    purge: useAction((id: string) => api.delete(`/api/trash/${id}`)),
    empty: useAction(() => api.delete<{ removed: number }>('/api/trash')),
    refresh,
  };
}

/** Eén bestand uploaden met voortgang. `name` mag submappen bevatten (map uploaden). */
export function uploadFile(dir: string, name: string, file: Blob, onProgress: (loaded: number) => void): Promise<FileEntry> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/files/upload?dir=${enc(dir)}&name=${enc(name)}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      let data: { message?: string; error?: string } | null = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* geen json */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as unknown as FileEntry);
      else reject(new ApiError(xhr.status, data?.error ?? 'error', data?.message ?? `Upload mislukt (${xhr.status}).`));
    };
    xhr.onerror = () => reject(new ApiError(0, 'offline', 'De verbinding viel weg tijdens het uploaden.'));
    xhr.send(file);
  });
}

// ---------------------------------------------------------------- terminal

export const useTerminals = () => useQuery({ queryKey: ['terminal', 'sessions'], queryFn: () => api.get<TerminalSession[]>('/api/terminal/sessions'), retry: 1 });

// ---------------------------------------------------------------- onderhoud

export const useHealth = () => useQuery({ queryKey: ['maintenance', 'health'], queryFn: () => api.get<HealthReport>('/api/system/maintenance/health'), staleTime: 60_000, retry: 1 });
export const useUpdates = (enabled: boolean) =>
  useQuery({ queryKey: ['maintenance', 'updates'], queryFn: () => api.get<UpdatesInfo>('/api/system/maintenance/updates'), enabled, staleTime: 60_000 });
export const startMaintenance = (task: MaintenanceTask) => api.post<Job>(`/api/system/maintenance/${task}`);
