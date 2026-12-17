import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { BlockDevice, HistoryRange, MetricsHistory, ProcessList, SystemInfo } from '@rawendos/shared';
import { api } from '@/lib/api';

export const useSystemInfo = () =>
  useQuery({ queryKey: ['system'], queryFn: () => api.get<SystemInfo>('/api/system'), staleTime: 60_000, retry: 1 });

export const useDisks = () =>
  useQuery({ queryKey: ['system', 'disks'], queryFn: () => api.get<BlockDevice[]>('/api/system/disks'), staleTime: 30_000, retry: 1 });

export const useProcesses = (enabled = true) =>
  useQuery({
    queryKey: ['system', 'processes'],
    queryFn: () => api.get<ProcessList>('/api/system/processes'),
    refetchInterval: 4000,
    refetchIntervalInBackground: false,
    enabled,
    retry: 1,
  });

/** Geschiedenis voor 1 uur, 24 uur of 7 dagen (5 minuten komt live binnen). */
export const useHistory = (range: HistoryRange) =>
  useQuery({
    queryKey: ['metrics', 'history', range],
    queryFn: () => api.get<MetricsHistory>(`/api/metrics/history?range=${range}`),
    enabled: range !== '5m',
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });
