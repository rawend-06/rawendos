import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AppNotification } from '@rawendos/shared';
import { toast } from '@/components/ui/Toaster';
import { api, errorMessage } from '@/lib/api';

export interface NotificationList {
  items: AppNotification[];
  unread: number;
}

const key = ['notifications'];

export const useNotifications = () =>
  useQuery({ queryKey: key, queryFn: () => api.get<NotificationList>('/api/notifications'), staleTime: 30_000 });

/** Wijzigingen meteen tonen en daarna met de server gelijkzetten. */
function useNotificationMutation<V>(fn: (v: V) => Promise<unknown>, apply: (list: NotificationList, v: V) => NotificationList) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<NotificationList>(key);
      if (prev) qc.setQueryData(key, apply(prev, v));
      return { prev };
    },
    onError: (error, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
      toast.error(errorMessage(error));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}

const unreadOf = (items: AppNotification[]) => items.filter((n) => !n.readAt).length;

export const useMarkRead = () =>
  useNotificationMutation(
    (id: number) => api.post(`/api/notifications/${id}/read`),
    (list, id) => {
      const items = list.items.map((n) => (n.id === id && !n.readAt ? { ...n, readAt: Date.now() } : n));
      return { items, unread: unreadOf(items) };
    },
  );

export const useMarkAllRead = () =>
  useNotificationMutation(
    () => api.post('/api/notifications/read-all'),
    (list) => ({ items: list.items.map((n) => ({ ...n, readAt: n.readAt ?? Date.now() })), unread: 0 }),
  );

export const useRemoveNotification = () =>
  useNotificationMutation(
    (id: number) => api.delete(`/api/notifications/${id}`),
    (list, id) => {
      const items = list.items.filter((n) => n.id !== id);
      return { items, unread: unreadOf(items) };
    },
  );

export const useClearNotifications = () =>
  useNotificationMutation(
    () => api.delete('/api/notifications'),
    () => ({ items: [], unread: 0 }),
  );
