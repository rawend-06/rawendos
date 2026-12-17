import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { LayoutKey, WidgetLayout, WidgetSize } from '@rawendos/shared';
import { toast } from '@/components/ui/Toaster';
import { api, errorMessage } from '@/lib/api';

export interface WidgetDef {
  id: string;
  title: string;
  description: string;
  defaultSize: WidgetSize;
  defaultVisible?: boolean;
}

export type LayoutItem = WidgetLayout['widgets'][number];

/**
 * Indeling van widgets: bewaard op de server per gebruiker. Nieuwe widgets
 * komen achteraan bij, widgets die niet (meer) bestaan of niet mogen vallen weg.
 */
export function useWidgetLayout(key: LayoutKey, available: WidgetDef[]) {
  const qc = useQueryClient();
  const queryKey = ['layout', key];
  const query = useQuery({ queryKey, queryFn: () => api.get<{ layout: WidgetLayout | null }>(`/api/layout/${key}`), staleTime: Infinity });

  const defaults: LayoutItem[] = useMemo(
    () => available.map((w) => ({ id: w.id, visible: w.defaultVisible ?? true, size: w.defaultSize })),
    [available],
  );

  const items = useMemo(() => {
    const saved = query.data?.layout?.widgets;
    if (!saved) return defaults;
    const known = new Set(available.map((w) => w.id));
    const kept = saved.filter((w) => known.has(w.id));
    const missing = defaults.filter((d) => !kept.some((k) => k.id === d.id));
    return [...kept, ...missing];
  }, [query.data, defaults, available]);

  const save = useMutation({
    mutationFn: (widgets: LayoutItem[] | null): Promise<{ layout: WidgetLayout | null }> =>
      widgets ? api.put(`/api/layout/${key}`, { widgets }) : api.delete(`/api/layout/${key}`),
    onMutate: async (widgets) => {
      await qc.cancelQueries({ queryKey });
      const prev = qc.getQueryData(queryKey);
      qc.setQueryData(queryKey, { layout: widgets ? { widgets } : null });
      return { prev };
    },
    onError: (error, _v, ctx) => {
      qc.setQueryData(queryKey, ctx?.prev);
      toast.error(`Indeling niet bewaard: ${errorMessage(error)}`);
    },
  });

  return {
    items,
    ready: !query.isLoading,
    setItems: (next: LayoutItem[]) => save.mutate(next),
    reset: () => save.mutate(null),
  };
}
