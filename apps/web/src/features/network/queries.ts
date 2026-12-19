import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type {
  BlockedInfo,
  CreateDeviceInput,
  Device,
  DeviceList,
  DomainCheck,
  EnergyPeriod,
  EnergyReport,
  EnergySettings,
  FirewallRuleInput,
  FirewallStatus,
  Listener,
  MeterInput,
  NetworkOverview,
  NetworkSettings,
  PingPoint,
  SpeedTestState,
  UpdateDeviceInput,
  WatchedDomain,
} from '@rawendos/shared';
import { ask } from '@/components/ui/Ask';
import { toast } from '@/components/ui/Toaster';
import { isCancelled, withConfirm } from '@/features/admin/confirm';
import { api, ApiError, errorMessage } from '@/lib/api';

const enc = encodeURIComponent;

// ---------------------------------------------------------------- netwerk

export type PingRange = '1h' | '24h' | '7d';

export const useNetwork = () => useQuery({ queryKey: ['network', 'overview'], queryFn: () => api.get<NetworkOverview>('/api/network'), refetchInterval: 30_000, retry: 1 });

export const usePing = (range: PingRange) =>
  useQuery({ queryKey: ['network', 'ping', range], queryFn: () => api.get<PingPoint[]>(`/api/network/ping?range=${range}`), refetchInterval: 60_000, placeholderData: keepPreviousData, retry: 1 });

export function useNetworkSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (s: NetworkSettings) => api.put<NetworkSettings>('/api/network/settings', s),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['network'] }),
  });
}

/** Snelheidstest: loopt op de server; we vragen om de seconde of hij klaar is. */
export function useSpeedTest() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['network', 'speed'],
    queryFn: () => api.get<SpeedTestState>('/api/network/speedtest'),
    refetchInterval: (q) => (q.state.data?.running ? 1000 : false),
    retry: 1,
  });
  const start = useMutation({
    mutationFn: () => api.post<SpeedTestState>('/api/network/speedtest'),
    onSuccess: (data) => qc.setQueryData(['network', 'speed'], data),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return { data: query.data, running: !!query.data?.running || start.isPending, start: () => start.mutate() };
}

export const useListeners = () => useQuery({ queryKey: ['network', 'listeners'], queryFn: () => api.get<Listener[]>('/api/network/listeners'), refetchInterval: 60_000, retry: 1 });
export const useWatchedDomains = () => useQuery({ queryKey: ['network', 'domains'], queryFn: () => api.get<WatchedDomain[]>('/api/network/domains') });
export const useWatchedDomain = (domain: string) =>
  useQuery({ queryKey: ['network', 'domain', domain], queryFn: () => api.get<DomainCheck>(`/api/network/domains/check?domain=${enc(domain)}`), staleTime: 5 * 60_000, retry: false });

// ---------------------------------------------------------------- toestellen

export const useDevices = () =>
  useQuery({ queryKey: ['devices'], queryFn: () => api.get<DeviceList>('/api/devices'), refetchInterval: (q) => (q.state.data?.scanning ? 2000 : 20_000), retry: 1 });

export function useDeviceActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['devices'] });
  const set = (data: DeviceList) => qc.setQueryData(['devices'], data);
  return {
    scan: useMutation({ mutationFn: () => api.post<DeviceList>('/api/devices/scan'), onSuccess: set, onError: (e) => toast.error(errorMessage(e)) }),
    seen: useMutation({ mutationFn: () => api.post<DeviceList>('/api/devices/seen'), onSuccess: set }),
    create: useMutation({ mutationFn: (d: CreateDeviceInput) => api.post<Device>('/api/devices', d), onSuccess: refresh }),
    update: useMutation({ mutationFn: ({ mac, ...patch }: UpdateDeviceInput & { mac: string }) => api.patch<Device>(`/api/devices/${enc(mac)}`, patch), onSuccess: refresh }),
    remove: useMutation({ mutationFn: (mac: string) => api.delete(`/api/devices/${enc(mac)}`), onSuccess: refresh }),
  };
}

/** Aanzetten via Wake-on-LAN, met een melding zodra het toestel echt online komt. */
export function useWake() {
  const qc = useQueryClient();
  const { data } = useDevices();
  const waiting = useRef(new Map<string, string>());
  useEffect(() => {
    for (const d of data?.devices ?? []) {
      const name = waiting.current.get(d.mac);
      if (name && d.online) {
        waiting.current.delete(d.mac);
        toast.success(`${name} staat aan.`);
      }
    }
  }, [data]);
  return useMutation({
    mutationFn: ({ mac }: { mac: string; name: string }) => api.post(`/api/devices/${enc(mac)}/wake`),
    onSuccess: (_r, { mac, name }) => {
      waiting.current.set(mac, name);
      toast.success(`Startsignaal verstuurd naar ${name}. Opstarten duurt meestal een minuut.`);
      setTimeout(() => void qc.invalidateQueries({ queryKey: ['devices'] }), 8000);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

// ---------------------------------------------------------------- firewall

export const useFirewall = () => useQuery({ queryKey: ['firewall', 'status'], queryFn: () => api.get<FirewallStatus>('/api/firewall'), refetchInterval: 60_000, retry: 1 });
export const useBlocked = () => useQuery({ queryKey: ['firewall', 'blocked'], queryFn: () => api.get<BlockedInfo>('/api/firewall/blocked'), refetchInterval: 60_000, retry: 1 });

/**
 * Wijzigingen aan de firewall: eerst je wachtwoord, en bij gevaar om jezelf buiten te
 * sluiten nog een extra vraag. Geeft true terug als het gelukt is.
 */
export function useFirewallChange() {
  const qc = useQueryClient();
  return async (call: (force: boolean) => Promise<FirewallStatus>, done: string): Promise<boolean> => {
    const reason = 'Je past de firewall van je server aan.';
    try {
      const status = await withConfirm(() => call(false), reason).catch(async (e: unknown) => {
        if (!(e instanceof ApiError) || e.code !== 'lockout') throw e;
        if (!(await ask({ title: 'Toch doorgaan?', text: e.message, action: 'Doorgaan' }))) throw new ApiError(0, 'cancelled', 'Geannuleerd.');
        return withConfirm(() => call(true), reason);
      });
      qc.setQueryData(['firewall', 'status'], status);
      toast.success(done);
      return true;
    } catch (e) {
      if (!isCancelled(e)) toast.error(errorMessage(e));
      return false;
    }
  };
}

export const firewallApi = {
  toggle: (enabled: boolean) => () => api.put<FirewallStatus>('/api/firewall', { enabled }),
  add: (rule: FirewallRuleInput) => (force: boolean) => api.post<FirewallStatus>(`/api/firewall/rules${force ? '?force=1' : ''}`, rule),
  remove: (id: string) => (force: boolean) => api.delete<FirewallStatus>(`/api/firewall/rules?id=${enc(id)}${force ? '&force=1' : ''}`),
};

// ---------------------------------------------------------------- energie

export const useEnergy = (period: EnergyPeriod, date?: string) =>
  useQuery({ queryKey: ['energy', period, date ?? 'nu'], queryFn: () => api.get<EnergyReport>(`/api/energy?period=${period}${date ? `&date=${date}` : ''}`), refetchInterval: 60_000, placeholderData: keepPreviousData, retry: 1 });

export function useEnergyActions() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['energy'] });
    // De eerste meting van een nieuwe meter is er even later.
    setTimeout(() => void qc.invalidateQueries({ queryKey: ['energy'] }), 1500);
  };
  return {
    settings: useMutation({ mutationFn: (s: EnergySettings) => api.put<EnergySettings>('/api/energy/settings', s), onSuccess: refresh }),
    save: useMutation({ mutationFn: ({ id, meter }: { id: number | null; meter: MeterInput }) => (id === null ? api.post<{ id: number }>('/api/energy/meters', meter) : api.put<{ id: number }>(`/api/energy/meters/${id}`, meter)), onSuccess: refresh }),
    remove: useMutation({ mutationFn: (id: number) => api.delete(`/api/energy/meters/${id}`), onSuccess: refresh }),
    test: useMutation({ mutationFn: (meter: MeterInput) => api.post<{ watts: number }>('/api/energy/meters/test', meter) }),
  };
}
