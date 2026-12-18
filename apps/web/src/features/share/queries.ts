import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Clip, CreatedShareKey, PublicShare, SharedFile, ShareKey, ShareList, UpdateShareInput } from '@rawendos/shared';
import { toast } from '@/components/ui/Toaster';
import { api, ApiError, errorMessage } from '@/lib/api';
import { bytes } from '@/lib/format';
import { upload } from '@/lib/upload';

const onError = (e: unknown) => void toast.error(errorMessage(e));

// ---------------------------------------------------------------- klembord

/** Vaak verversen: wat je op je gsm plakt, moet snel op je laptop staan. */
export const useClips = () => useQuery({ queryKey: ['clips'], queryFn: () => api.get<Clip[]>('/api/clips'), refetchInterval: 5000 });

export function useClipActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['clips'] });
  return {
    add: useMutation({ mutationFn: (text: string) => api.post<Clip>('/api/clips', { text }), onSuccess: refresh, onError }),
    remove: useMutation({ mutationFn: (id: string) => api.delete(`/api/clips/${id}`), onSuccess: refresh, onError }),
    clear: useMutation({ mutationFn: () => api.delete('/api/clips'), onSuccess: refresh, onError }),
  };
}

// ---------------------------------------------------------------- bestanden

export const useShares = () => useQuery({ queryKey: ['shares'], queryFn: () => api.get<ShareList>('/api/shares'), refetchInterval: 15_000 });

export function useShareActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['shares'] });
  const set = (file: SharedFile) => qc.setQueryData<ShareList>(['shares'], (d) => (d ? { ...d, files: d.files.map((f) => (f.id === file.id ? file : f)) } : d));
  return {
    update: useMutation({ mutationFn: ({ id, ...patch }: UpdateShareInput & { id: string }) => api.patch<SharedFile>(`/api/shares/${id}`, patch), onSuccess: set, onError }),
    renew: useMutation({ mutationFn: (id: string) => api.post<SharedFile>(`/api/shares/${id}/renew`), onSuccess: set, onError }),
    remove: useMutation({ mutationFn: (id: string) => api.delete(`/api/shares/${id}`), onSuccess: refresh, onError }),
  };
}

export const linkOf = (f: Pick<SharedFile, 'token'>) => `${location.origin}/d/${f.token}`;

export interface Uploading {
  id: number;
  name: string;
  progress: number;
  cancel: () => void;
}
let nextId = 1;

/** Uploadt bestanden na elkaar, met voortgang. Geeft de gelukte bestanden terug. */
export function useUploads() {
  const qc = useQueryClient();
  const [items, setItems] = useState<Uploading[]>([]);
  const start = async (files: File[]): Promise<SharedFile[]> => {
    const max = qc.getQueryData<ShareList>(['shares'])?.maxFile;
    const queue = files
      .filter((f) => {
        if (max && f.size > max) toast.error(`${f.name} is te groot (hooguit ${bytes(max)}).`);
        return !max || f.size <= max;
      })
      .map((file) => {
        const abort = new AbortController();
        return { file, abort, item: { id: nextId++, name: file.name, progress: 0, cancel: () => abort.abort() } };
      });
    setItems((l) => [...l, ...queue.map((q) => q.item)]);
    const done: SharedFile[] = [];
    for (const { file, abort, item } of queue) {
      try {
        if (abort.signal.aborted) continue;
        done.push(
          await upload<SharedFile>(`/api/shares?name=${encodeURIComponent(file.name)}`, file, {
            signal: abort.signal,
            onProgress: (progress) => setItems((l) => l.map((x) => (x.id === item.id ? { ...x, progress } : x))),
          }),
        );
      } catch (e) {
        if (!(e instanceof ApiError && e.code === 'cancelled')) toast.error(`${file.name}: ${errorMessage(e)}`);
      } finally {
        setItems((l) => l.filter((x) => x.id !== item.id));
        void qc.invalidateQueries({ queryKey: ['shares'] });
      }
    }
    return done;
  };
  return { items, start };
}

// ---------------------------------------------------------------- deelsleutels en openbare link

export const useShareKeys = (enabled: boolean) => useQuery({ queryKey: ['share-keys'], queryFn: () => api.get<ShareKey[]>('/api/share-keys'), enabled });

export function useShareKeyActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['share-keys'] });
  return {
    create: useMutation({ mutationFn: (name: string) => api.post<CreatedShareKey>('/api/share-keys', { name }), onSuccess: refresh, onError }),
    remove: useMutation({ mutationFn: (id: number) => api.delete(`/api/share-keys/${id}`), onSuccess: refresh, onError }),
  };
}

/** Eén keer ophalen: elke keer telt als "bekeken". */
export const usePublicShare = (token: string) =>
  useQuery({ queryKey: ['public-share', token], queryFn: () => api.get<PublicShare>(`/api/public/share/${token}`), staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false });
