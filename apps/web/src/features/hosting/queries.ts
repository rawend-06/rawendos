import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type {
  BackupInfo,
  ContainerAction,
  ContainerList,
  CreateSiteInput,
  DomainCheck,
  Job,
  JobLine,
  LinkSiteInput,
  LogChunk,
  LogLine,
  ProjectCandidate,
  Site,
  SiteAction,
  SiteHints,
  SiteUptime,
  UpdateSiteInput,
} from '@rawendos/shared';
import { api, ApiError } from '@/lib/api';

export const useSites = () =>
  useQuery({ queryKey: ['sites'], queryFn: () => api.get<Site[]>('/api/sites'), refetchInterval: 30_000, retry: 1 });

export const useContainers = () =>
  useQuery({ queryKey: ['containers'], queryFn: () => api.get<ContainerList>('/api/containers'), refetchInterval: 5000, refetchIntervalInBackground: false, retry: 1 });

export const useProjects = (enabled: boolean) =>
  useQuery({ queryKey: ['projects'], queryFn: () => api.get<ProjectCandidate[]>('/api/projects'), enabled, staleTime: 10_000 });

/** Open poorten en domeinen die RawendOS zelf vindt bij een site. */
export const useSiteHints = (name: string) => useQuery({ queryKey: ['sites', name, 'hints'], queryFn: () => api.get<SiteHints>(`/api/sites/${name}/hints`), staleTime: 15_000, retry: false });

export const useBackups = (name: string | null) =>
  useQuery({ queryKey: ['sites', name, 'backups'], queryFn: () => api.get<BackupInfo[]>(`/api/sites/${name}/backups`), enabled: !!name });

export const useUptime = (name: string | null, range: '24h' | '7d' | '30d') =>
  useQuery({
    queryKey: ['sites', name, 'uptime', range],
    queryFn: () => api.get<SiteUptime>(`/api/sites/${name}/uptime?range=${range}`),
    enabled: !!name,
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });

export const useDomainCheck = (name: string | null, enabled: boolean) =>
  useQuery({ queryKey: ['sites', name, 'domain'], queryFn: () => api.get<DomainCheck>(`/api/sites/${name}/domain-check`), enabled: !!name && enabled, staleTime: 60_000, retry: false });

export function useSiteMutations() {
  const qc = useQueryClient();
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['sites'] }), qc.invalidateQueries({ queryKey: ['projects'] })]);
  return {
    create: useMutation({ mutationFn: (input: CreateSiteInput) => api.post<Site>('/api/sites', input), onSuccess: refresh }),
    link: useMutation({ mutationFn: (input: LinkSiteInput) => api.post<Site>('/api/sites/link', input), onSuccess: refresh }),
    update: useMutation({ mutationFn: ({ name, ...input }: UpdateSiteInput & { name: string }) => api.patch<Site>(`/api/sites/${name}`, input), onSuccess: refresh }),
    action: useMutation({
      mutationFn: ({ name, action }: { name: string; action: SiteAction }) => api.post<{ job: Job | null; site: Site }>(`/api/sites/${name}/actions/${action}`),
      onSuccess: refresh,
    }),
    restore: useMutation({ mutationFn: ({ name, id }: { name: string; id: string }) => api.post<Job>(`/api/sites/${name}/backups/${id}/restore`) }),
    remove: useMutation({ mutationFn: ({ name, purge }: { name: string; purge: boolean }) => api.delete<Job>(`/api/sites/${name}?purge=${purge ? 1 : 0}`), onSuccess: refresh }),
  };
}

export function useContainerAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ name, action }: { name: string; action: ContainerAction }) => api.post(`/api/containers/${encodeURIComponent(name)}/${action}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ['containers'] }),
  });
}

/** Volgt het verslag van een taak tot ze klaar is. */
export function useJob(id: string | null) {
  const [job, setJob] = useState<Job | null>(null);
  const qc = useQueryClient();
  useEffect(() => {
    setJob(null);
    if (!id) return;
    let stop = false;
    let lines: JobLine[] = [];
    const poll = async () => {
      if (stop) return;
      try {
        const next = await api.get<Job>(`/api/jobs/${id}?from=${lines.length}`);
        lines = [...lines, ...next.lines];
        setJob({ ...next, lines });
        if (next.state === 'running') setTimeout(poll, 1000);
        else void qc.invalidateQueries({ queryKey: ['sites'] });
      } catch {
        setTimeout(poll, 3000);
      }
    };
    void poll();
    return () => {
      stop = true;
    };
  }, [id, qc]);
  return job;
}

/**
 * Logs die live bijkomen: eerst de laatste regels, daarna elke 2 seconden de nieuwe.
 * `paused` stopt het ophalen; er blijven hooguit 2000 regels in het geheugen.
 */
export function useLiveLogs(url: string | null, paused: boolean) {
  const [lines, setLines] = useState<LogLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const since = useRef<number | undefined>(undefined);

  useEffect(() => {
    setLines([]);
    setError(null);
    since.current = undefined;
  }, [url]);

  useEffect(() => {
    if (!url || paused) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const sep = url.includes('?') ? '&' : '?';
        const chunk = await api.get<LogChunk>(`${url}${sep}tail=400${since.current ? `&since=${since.current}` : ''}`);
        if (stop) return;
        since.current = chunk.until;
        setError(null);
        if (chunk.lines.length) setLines((prev) => [...prev, ...chunk.lines].slice(-2000));
      } catch (e) {
        if (!stop) setError(e instanceof ApiError ? e.message : 'Logs konden niet geladen worden.');
      }
      if (!stop) timer = setTimeout(poll, 2000);
    };
    void poll();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [url, paused]);

  return { lines, error, clear: () => setLines([]) };
}
