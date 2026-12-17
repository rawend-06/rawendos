import { useQueryClient } from '@tanstack/react-query';
import { addMinutes, todayLocal, type QuickKind, type QuickParse } from '@rawendos/shared';
import { toast } from '@/components/ui/Toaster';
import { api, errorMessage } from '@/lib/api';
import { euro, relativeDay } from './format';
import { useAgendaSettings, useCalendars, useCountdownActions, useEventActions, useExpenseActions, useNoteActions, type ExpenseData, useTaskActions } from './queries';
import { undoable } from './undo';

export const quickKindLabel: Record<QuickKind, string> = {
  event: 'Afspraak',
  task: 'Taak',
  note: 'Notitie',
  expense: 'Uitgave',
  countdown: 'Aftellen',
};

/** Korte omschrijving van wat er gemaakt wordt, bv. "morgen 14:00 · @Gent". */
export function quickSummary(p: QuickParse, kind: QuickKind): string {
  const parts: string[] = [];
  if (kind === 'expense') parts.push(p.amount ? euro(p.amount) : 'bedrag ontbreekt');
  if (p.date) parts.push(relativeDay(p.date).toLowerCase());
  else if (kind === 'event') parts.push('vandaag');
  if (p.time && kind !== 'note' && kind !== 'expense') parts.push(p.endTime ? `${p.time}–${p.endTime}` : p.time);
  if (kind === 'event' && !p.time) parts.push('hele dag');
  if (p.location && kind === 'event') parts.push(`@${p.location}`);
  if (p.labels.length) parts.push(p.labels.map((l) => `#${l}`).join(' '));
  if (p.important && kind === 'task') parts.push('belangrijk');
  return parts.join(' · ');
}

/** Wat ontbreekt er om dit soort te kunnen maken? */
export function quickMissing(p: QuickParse, kind: QuickKind): string | null {
  if (kind === 'expense' && !p.amount) return 'Typ een bedrag, bv. €12,50';
  if (kind === 'countdown' && !p.date) return 'Typ een datum, bv. 1 juli';
  if (kind !== 'expense' && !p.title.trim()) return 'Typ ook een titel';
  return null;
}

/** Maakt uit een getypte zin een afspraak, taak, notitie, uitgave of aftelling. */
export function useQuickAdd() {
  const qc = useQueryClient();
  const settings = useAgendaSettings();
  const calendars = useCalendars();
  const events = useEventActions();
  const tasks = useTaskActions();
  const notes = useNoteActions();
  const expenses = useExpenseActions();
  const countdowns = useCountdownActions();

  return async (p: QuickParse, kind: QuickKind) => {
    const today = todayLocal();
    const title = p.title.trim();
    try {
      switch (kind) {
        case 'event': {
          const own = (calendars.data ?? []).filter((c) => c.kind === 'local');
          const calendarId = own.find((c) => c.id === settings.value.defaultCalendarId)?.id ?? own[0]?.id;
          if (!calendarId) throw new Error('Er is nog geen agenda.');
          const date = p.date ?? today;
          const start = p.time ? `${date}T${p.time}` : date;
          const end = p.time ? (p.endTime && p.endTime > p.time ? `${date}T${p.endTime}` : addMinutes(start, 60)) : date;
          const created = await events.create.mutateAsync({
            calendarId,
            title,
            allDay: !p.time,
            start,
            end,
            location: p.location ?? '',
            labels: p.labels,
            reminders: p.time ? [15] : [],
            travelMinutes: null,
            bring: [],
            notes: '',
            url: '',
            attendees: [],
            color: null,
            status: 'confirmed',
            busy: true,
            rrule: null,
            kind: 'event',
          });
          undoable(`Afspraak "${created.title}" op ${relativeDay(date).toLowerCase()}${p.time ? ` om ${p.time}` : ''}.`, () => events.remove.mutateAsync({ id: created.id, scope: 'all', occurrence: null }));
          return;
        }
        case 'task': {
          const t = await tasks.create.mutateAsync({ title, dueDate: p.date, dueTime: p.date ? p.time : null, labels: p.labels, important: p.important });
          undoable(`Taak "${t.title}" toegevoegd.`, () => tasks.remove.mutateAsync(t.id));
          return;
        }
        case 'note': {
          const n = await notes.create.mutateAsync({ content: title, title: '' });
          undoable('Notitie bewaard.', () => notes.remove.mutateAsync(n.id));
          return;
        }
        case 'expense': {
          // Een label dat op een categorie lijkt, vult de categorie in (#eten → Eten).
          const month = (p.date ?? today).slice(0, 7);
          const data = await qc.fetchQuery({ queryKey: ['expenses', month], queryFn: () => api.get<ExpenseData>(`/api/expenses?month=${month}`), staleTime: 60_000 });
          const cat = data.categories.find((c) => p.labels.some((l) => c.name.toLowerCase().startsWith(l.toLowerCase())));
          const e = await expenses.create.mutateAsync({ amount: p.amount!, date: p.date ?? today, description: title, categoryId: cat?.id ?? null });
          undoable(`${euro(e.amount)} genoteerd${cat ? ` bij ${cat.name}` : ''}.`, () => expenses.remove.mutateAsync(e.id));
          return;
        }
        case 'countdown': {
          const c = await countdowns.create.mutateAsync({ title, date: p.date!, time: p.time });
          undoable(`Aftellen naar "${c.title}".`, () => countdowns.remove.mutateAsync(c.id));
          return;
        }
      }
    } catch (err) {
      toast.error(errorMessage(err));
      throw err;
    }
  };
}
