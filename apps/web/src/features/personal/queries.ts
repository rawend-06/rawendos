import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  defaultAgendaSettings,
  type AgendaEvent,
  type Calendar,
  type CheckItem,
  type Countdown,
  type CountdownInput,
  type EditScope,
  type EventInput,
  type EventPatch,
  type Expense,
  type ExpenseCategory,
  type ExpenseInput,
  type ExpenseMonth,
  type FixedExpense,
  type Note,
  type NoteFolder,
  type NoteInput,
  type SavingsMove,
  type SavingsPot,
  type SearchHit,
  type Task,
  type TaskInput,
  type TaskList,
  type TaskPatch,
  type TomorrowDay,
} from '@rawendos/shared';
import { usePref } from '@/features/admin/queries';
import { api } from '@/lib/api';

const enc = encodeURIComponent;

// ---------------------------------------------------------------- agenda

export const useAgendaSettings = () => usePref('agenda.settings', defaultAgendaSettings);

export const useCalendars = () => useQuery({ queryKey: ['agenda', 'calendars'], queryFn: () => api.get<Calendar[]>('/api/agenda/calendars'), staleTime: 60_000 });

export const useEvents = (from: string, to: string, enabled = true) =>
  useQuery({
    queryKey: ['agenda', 'events', from, to],
    queryFn: () => api.get<AgendaEvent[]>(`/api/agenda/events?from=${from}&to=${to}`),
    placeholderData: keepPreviousData,
    enabled,
    staleTime: 30_000,
  });

export const refreshAgenda = (qc: QueryClient) => Promise.all([qc.invalidateQueries({ queryKey: ['agenda'] }), qc.invalidateQueries({ queryKey: ['day'] })]);

export function useEventActions() {
  const qc = useQueryClient();
  const done = () => void refreshAgenda(qc);
  return {
    create: useMutation({ mutationFn: (e: EventInput) => api.post<AgendaEvent>('/api/agenda/events', e), onSuccess: done }),
    update: useMutation({ mutationFn: ({ id, patch }: { id: string; patch: Partial<EventPatch> }) => api.patch(`/api/agenda/events/${id}`, patch), onSuccess: done }),
    remove: useMutation({
      mutationFn: ({ id, scope, occurrence }: { id: string; scope: EditScope; occurrence: string | null }) =>
        api.delete<{ undo: string | null }>(`/api/agenda/events/${id}?scope=${scope}${occurrence ? `&occurrence=${enc(occurrence)}` : ''}`),
      onSuccess: done,
    }),
    restore: (id: string) => api.post(`/api/agenda/events/${id}/restore`).then(done),
  };
}

export function useCalendarActions() {
  const qc = useQueryClient();
  const done = () => void refreshAgenda(qc);
  return {
    create: useMutation({ mutationFn: (b: { name: string; color: string }) => api.post<Calendar>('/api/agenda/calendars', b), onSuccess: done }),
    subscribe: useMutation({ mutationFn: (b: { name: string; color: string; url: string }) => api.post<Calendar>('/api/agenda/subscriptions', b), onSuccess: done }),
    update: useMutation({ mutationFn: ({ id, ...b }: { id: number; name?: string; color?: string; visible?: boolean }) => api.patch<Calendar>(`/api/agenda/calendars/${id}`, b), onSuccess: done }),
    remove: useMutation({ mutationFn: (id: number) => api.delete(`/api/agenda/calendars/${id}`), onSuccess: done }),
    sync: useMutation({ mutationFn: (id: number) => api.post<{ count: number }>(`/api/agenda/calendars/${id}/sync`), onSuccess: done }),
    share: useMutation({ mutationFn: ({ id, mode }: { id: number; mode: 'full' | 'busy' | null }) => api.put<Calendar>(`/api/agenda/calendars/${id}/share`, { mode }), onSuccess: done }),
    renew: useMutation({ mutationFn: (id: number) => api.post<Calendar>(`/api/agenda/calendars/${id}/share/renew`), onSuccess: done }),
    import: useMutation({ mutationFn: ({ id, ics }: { id: number; ics: string }) => api.post<{ count: number }>(`/api/agenda/calendars/${id}/import`, { ics }), onSuccess: done }),
  };
}

export const useGeocode = (q: string) =>
  useQuery({
    queryKey: ['geocode', q],
    queryFn: () => api.get<{ place: { lat: number; lon: number; label: string } | null }>(`/api/agenda/geocode?q=${enc(q)}`),
    enabled: q.trim().length >= 3,
    staleTime: Infinity,
    retry: false,
  });

// ---------------------------------------------------------------- dag

export const useDay = (date: string) => useQuery({ queryKey: ['day', date], queryFn: () => api.get<TomorrowDay>(`/api/day?date=${date}`), refetchInterval: 60_000 });

export function useDayItems(date: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (items: CheckItem[]) => api.put<{ items: CheckItem[] }>(`/api/day/${date}/items`, { items }),
    onMutate: (items) => qc.setQueryData<TomorrowDay>(['day', date], (d) => (d ? { ...d, items } : d)),
    onSettled: () => qc.invalidateQueries({ queryKey: ['day', date] }),
  });
}

// ---------------------------------------------------------------- taken

export const useTasks = () => useQuery({ queryKey: ['tasks'], queryFn: () => api.get<{ lists: TaskList[]; tasks: Task[] }>('/api/tasks'), staleTime: 15_000 });

export function useTaskActions() {
  const qc = useQueryClient();
  const done = () => Promise.all([qc.invalidateQueries({ queryKey: ['tasks'] }), qc.invalidateQueries({ queryKey: ['day'] })]);
  /** Meteen tonen, daarna bevestigen door de server. */
  const optimistic = (id: string, patch: TaskPatch) =>
    qc.setQueryData<{ lists: TaskList[]; tasks: Task[] }>(['tasks'], (d) =>
      d
        ? {
            ...d,
            tasks: d.tasks.map((t) => (t.id === id ? { ...t, ...patch, doneAt: patch.done === undefined ? t.doneAt : patch.done ? Date.now() : null } : t)),
          }
        : d,
    );
  return {
    create: useMutation({ mutationFn: (t: Partial<TaskInput> & { title: string }) => api.post<Task>('/api/tasks', t), onSuccess: done }),
    update: useMutation({
      mutationFn: ({ id, patch }: { id: string; patch: TaskPatch }) => api.patch<{ task: Task; next: Task | null }>(`/api/tasks/${id}`, patch),
      onMutate: ({ id, patch }) => optimistic(id, patch),
      onSettled: done,
    }),
    remove: useMutation({ mutationFn: (id: string) => api.delete(`/api/tasks/${id}`), onSuccess: done }),
    restore: (id: string) => api.post(`/api/tasks/${id}/restore`).then(done),
    clearDone: useMutation({ mutationFn: (listId: number | null | 'all') => api.post<{ count: number; stamp: number }>('/api/tasks/clear-done', { listId }), onSuccess: done }),
    undoClear: (stamp: number) => api.post('/api/tasks/clear-done/undo', { stamp }).then(done),
    createList: useMutation({ mutationFn: (b: { name: string; color: string }) => api.post<TaskList>('/api/task-lists', b), onSuccess: done }),
    updateList: useMutation({ mutationFn: ({ id, ...b }: { id: number; name: string; color: string }) => api.put<TaskList>(`/api/task-lists/${id}`, b), onSuccess: done }),
    removeList: useMutation({ mutationFn: (id: number) => api.delete(`/api/task-lists/${id}`), onSuccess: done }),
  };
}

// ---------------------------------------------------------------- notities

export const useNotes = () => useQuery({ queryKey: ['notes'], queryFn: () => api.get<{ folders: NoteFolder[]; notes: Note[] }>('/api/notes'), staleTime: 15_000 });

export function useNoteActions() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['notes'] });
  return {
    create: useMutation({ mutationFn: (n: Partial<NoteInput>) => api.post<Note>('/api/notes', n), onSuccess: done }),
    update: useMutation({
      mutationFn: ({ id, patch }: { id: string; patch: Partial<NoteInput> }) => api.patch<Note>(`/api/notes/${id}`, patch),
      onSuccess: (note) => qc.setQueryData<{ folders: NoteFolder[]; notes: Note[] }>(['notes'], (d) => (d ? { ...d, notes: d.notes.map((n) => (n.id === note.id ? note : n)) } : d)),
    }),
    remove: useMutation({ mutationFn: (id: string) => api.delete(`/api/notes/${id}`), onSuccess: done }),
    restore: (id: string) => api.post(`/api/notes/${id}/restore`).then(done),
    createFolder: useMutation({ mutationFn: (name: string) => api.post<NoteFolder>('/api/note-folders', { name }), onSuccess: done }),
    renameFolder: useMutation({ mutationFn: ({ id, name }: { id: number; name: string }) => api.put<NoteFolder>(`/api/note-folders/${id}`, { name }), onSuccess: done }),
    removeFolder: useMutation({ mutationFn: (id: number) => api.delete(`/api/note-folders/${id}`), onSuccess: done }),
    toClipboard: (text: string) => api.post('/api/clips', { text }),
  };
}

// ---------------------------------------------------------------- aftellen

export const useCountdowns = () => useQuery({ queryKey: ['countdowns'], queryFn: () => api.get<Countdown[]>('/api/countdowns'), staleTime: 60_000 });

export function useCountdownActions() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['countdowns'] });
  return {
    create: useMutation({ mutationFn: (c: Partial<CountdownInput> & { title: string; date: string }) => api.post<Countdown>('/api/countdowns', c), onSuccess: done }),
    update: useMutation({ mutationFn: ({ id, patch }: { id: string; patch: Partial<CountdownInput> }) => api.patch<Countdown>(`/api/countdowns/${id}`, patch), onSuccess: done }),
    remove: useMutation({ mutationFn: (id: string) => api.delete(`/api/countdowns/${id}`), onSuccess: done }),
    restore: (id: string) => api.post(`/api/countdowns/${id}/restore`).then(done),
  };
}

// ---------------------------------------------------------------- uitgaven

export interface ExpenseData {
  summary: ExpenseMonth;
  expenses: Expense[];
  categories: ExpenseCategory[];
  fixed: FixedExpense[];
}

export const useExpenses = (month: string) =>
  useQuery({ queryKey: ['expenses', month], queryFn: () => api.get<ExpenseData>(`/api/expenses?month=${month}`), placeholderData: keepPreviousData, staleTime: 15_000 });

export function useExpenseActions() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['expenses'] });
  return {
    create: useMutation({ mutationFn: (e: Partial<ExpenseInput> & { amount: number; date: string }) => api.post<Expense>('/api/expenses', e), onSuccess: done }),
    update: useMutation({ mutationFn: ({ id, patch }: { id: string; patch: Partial<ExpenseInput> }) => api.patch<Expense>(`/api/expenses/${id}`, patch), onSuccess: done }),
    remove: useMutation({ mutationFn: (id: string) => api.delete(`/api/expenses/${id}`), onSuccess: done }),
    restore: (id: string) => api.post(`/api/expenses/${id}/restore`).then(done),
    saveCategory: useMutation({
      mutationFn: ({ id, ...b }: Omit<ExpenseCategory, 'id'> & { id?: number }) => (id ? api.put<ExpenseCategory>(`/api/expense-categories/${id}`, b) : api.post<ExpenseCategory>('/api/expense-categories', b)),
      onSuccess: done,
    }),
    removeCategory: useMutation({ mutationFn: (id: number) => api.delete(`/api/expense-categories/${id}`), onSuccess: done }),
    saveFixed: useMutation({
      mutationFn: ({ id, ...b }: Omit<FixedExpense, 'id' | 'startMonth'> & { id?: string }) => (id ? api.put<FixedExpense>(`/api/fixed-expenses/${id}`, b) : api.post<FixedExpense>('/api/fixed-expenses', b)),
      onSuccess: done,
    }),
    removeFixed: useMutation({ mutationFn: (id: string) => api.delete(`/api/fixed-expenses/${id}`), onSuccess: done }),
  };
}

// ---------------------------------------------------------------- sparen

export interface SavingsData {
  pots: SavingsPot[];
  moves: SavingsMove[];
}
export const useSavings = () => useQuery({ queryKey: ['savings'], queryFn: () => api.get<SavingsData>('/api/savings'), staleTime: 15_000 });

export function useSavingsActions() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['savings'] });
  return {
    addMove: useMutation({
      mutationFn: (m: { potId: number; amount: number; date: string; note?: string; toPotId?: number | null }) => api.post<SavingsMove[]>('/api/savings/moves', m),
      onSuccess: done,
    }),
    removeMove: useMutation({ mutationFn: (id: string) => api.delete(`/api/savings/moves/${id}`), onSuccess: done }),
    restoreMove: (id: string) => api.post(`/api/savings/moves/${id}/restore`).then(done),
    savePot: useMutation({
      mutationFn: ({ id, ...b }: Omit<SavingsPot, 'id' | 'balance'> & { id?: number }) => (id ? api.put<SavingsPot>(`/api/savings/pots/${id}`, b) : api.post<SavingsPot>('/api/savings/pots', b)),
      onSuccess: done,
    }),
    removePot: useMutation({ mutationFn: (id: number) => api.delete(`/api/savings/pots/${id}`), onSuccess: done }),
  };
}

// ---------------------------------------------------------------- zoeken

export const useSearch = (q: string) =>
  useQuery({ queryKey: ['search', q], queryFn: () => api.get<SearchHit[]>(`/api/search?q=${enc(q)}`), enabled: q.trim().length >= 2, placeholderData: keepPreviousData, staleTime: 10_000 });
