import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AgentStatus, AppNotification, HistoryPoint, MetricsSnapshot } from '@rawendos/shared';
import { toast } from '@/components/ui/Toaster';
import { useUser } from '@/features/auth/queries';
import { api } from '@/lib/api';

/** Ruwe punten voor de live-grafieken: 5 minuten aan 1 meting per 2 seconden. */
const MAX_POINTS = 150;

export interface LiveState {
  /** Verbinding met de stroom van RawendOS zelf (niet de agent). */
  connected: boolean;
  /** Status van de agent op de server; null voor gebruikers zonder beheerrechten. */
  status: AgentStatus | null;
  snapshot: MetricsSnapshot | null;
  points: HistoryPoint[];
}

const initial: LiveState = { connected: false, status: null, snapshot: null, points: [] };
const LiveContext = createContext<LiveState>(initial);

export const useLive = () => useContext(LiveContext);

export function toPoint(s: MetricsSnapshot): HistoryPoint {
  return {
    t: s.time,
    cpu: s.cpu.usage,
    mem: s.memory.total ? (s.memory.used / s.memory.total) * 100 : 0,
    temp: s.cpuTemp,
    rx: s.network.rxPerSec,
    tx: s.network.txPerSec,
    read: s.disk.readPerSec,
    write: s.disk.writePerSec,
  };
}

/**
 * Eén Server-Sent-Events-verbinding voor het hele paneel. De beheerder krijgt
 * metingen en de status van de server; iedereen krijgt zijn eigen meldingen.
 */
export function LiveProvider({ children }: { children: ReactNode }) {
  const { role } = useUser();
  const qc = useQueryClient();
  const [state, setState] = useState<LiveState>(initial);

  useEffect(() => {
    let closed = false;

    if (role === 'admin') {
      // Startpunten zodat de grafieken niet leeg beginnen.
      api
        .get<{ points: HistoryPoint[] }>('/api/metrics/history?range=5m')
        .then(({ points }) => {
          if (closed) return;
          setState((s) => {
            const after = s.points[0]?.t ?? Infinity;
            return { ...s, points: [...points.filter((p) => p.t < after), ...s.points].slice(-MAX_POINTS) };
          });
        })
        .catch(() => {});
    }

    const source = new EventSource('/api/stream');
    source.onopen = () => {
      setState((s) => ({ ...s, connected: true }));
      // Wat binnenkwam terwijl de verbinding weg was, alsnog ophalen.
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    };
    source.onerror = () => setState((s) => ({ ...s, connected: false }));

    source.addEventListener('status', (e) => {
      const status = JSON.parse((e as MessageEvent<string>).data) as AgentStatus;
      setState((s) => ({ ...s, status }));
    });

    source.addEventListener('snapshot', (e) => {
      const snapshot = JSON.parse((e as MessageEvent<string>).data) as MetricsSnapshot;
      setState((s) => {
        const last = s.points[s.points.length - 1];
        const points = last && last.t >= snapshot.time ? s.points : [...s.points, toPoint(snapshot)].slice(-MAX_POINTS);
        return { ...s, snapshot, points };
      });
    });

    source.addEventListener('notification', (e) => {
      const n = JSON.parse((e as MessageEvent<string>).data) as AppNotification;
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      const show = n.level === 'danger' || n.level === 'warning' ? toast.error : n.level === 'success' ? toast.success : toast.info;
      show(n.title);
    });

    return () => {
      closed = true;
      source.close();
    };
  }, [role, qc]);

  const value = useMemo(() => state, [state]);
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}
