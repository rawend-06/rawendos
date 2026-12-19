import { Plus, Star, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { addDays, repeatFreqs, todayLocal, type Task, type TaskList, type TaskRepeat } from '@rawendos/shared';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { inputClass } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { toast } from '@/components/ui/Toaster';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useTaskActions } from '@/features/personal/queries';
import { ChipsInput, Label, RoundCheck, Select, TextArea } from '@/features/personal/ui';
import { undoable } from '@/features/personal/undo';

const freqLabel: Record<TaskRepeat['freq'], [string, string]> = {
  daily: ['Elke dag', 'dagen'],
  weekdays: ['Elke werkdag', 'werkdagen'],
  weekly: ['Elke week', 'weken'],
  monthly: ['Elke maand', 'maanden'],
  yearly: ['Elk jaar', 'jaar'],
};

export const repeatLabel = (r: TaskRepeat) => (r.interval > 1 && r.freq !== 'weekdays' ? `Om de ${r.interval} ${freqLabel[r.freq][1]}` : freqLabel[r.freq][0]);

const dateInput = cn(inputClass, 'min-w-0 px-2.5');

/** Alle details van een taak; wijzigingen worden meteen bewaard. */
export function TaskDialog({ task, subtasks, lists, onClose }: { task: Task | null; subtasks: Task[]; lists: TaskList[]; onClose: () => void }) {
  const actions = useTaskActions();
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [sub, setSub] = useState('');

  useEffect(() => {
    if (task) {
      setTitle(task.title);
      setNotes(task.notes);
    }
  }, [task?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!task) return <Dialog open={false} onOpenChange={onClose} title="" children={null} />;

  const save = (patch: Parameters<typeof actions.update.mutate>[0]['patch']) => actions.update.mutate({ id: task.id, patch }, { onError: (err) => toast.error(errorMessage(err)) });

  const remove = () => {
    actions.remove.mutate(task.id, {
      onSuccess: () => {
        onClose();
        undoable(`"${task.title}" verwijderd.`, () => actions.restore(task.id));
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  const addSub = () => {
    const t = sub.trim();
    if (!t) return;
    actions.create.mutate({ title: t, parentId: task.id, listId: task.listId }, { onSuccess: () => setSub(''), onError: (err) => toast.error(errorMessage(err)) });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Taak" className="sm:w-[min(94vw,34rem)]">
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <RoundCheck checked={!!task.doneAt} onChange={() => save({ done: !task.doneAt })} label="Afgewerkt" size={24} />
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => title.trim() && title.trim() !== task.title && save({ title: title.trim() })}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            aria-label="Titel"
            maxLength={300}
            className={cn(inputClass, 'h-12 flex-1 text-[16px] font-semibold', task.doneAt && 'line-through')}
          />
          <button onClick={() => save({ important: !task.important })} aria-pressed={task.important} aria-label="Belangrijk" className={cn('grid size-10 place-items-center rounded-xl hover:bg-sunken', task.important ? 'text-amber-500' : 'text-subtle')}>
            <Star className={cn('size-5', task.important && 'fill-current')} />
          </button>
        </div>

        {!task.parentId && (
          <div>
            <Label>Subtaken</Label>
            <div className="glass-inset space-y-0.5 rounded-2xl p-2">
              {subtasks.map((s) => (
                <div key={s.id} className="group flex items-center gap-2.5 rounded-lg px-1.5 py-1">
                  <RoundCheck checked={!!s.doneAt} onChange={() => actions.update.mutate({ id: s.id, patch: { done: !s.doneAt } })} label={s.title} size={18} />
                  <span className={cn('min-w-0 flex-1 truncate text-[13.5px]', s.doneAt && 'text-subtle line-through')}>{s.title}</span>
                  <button onClick={() => actions.remove.mutate(s.id)} className="text-subtle opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100 hover:text-danger focus:opacity-100" aria-label={`${s.title} verwijderen`}>
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
              <div className="flex items-center gap-2.5 px-1.5">
                <Plus className="size-[18px] text-subtle" />
                <input value={sub} onChange={(e) => setSub(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addSub())} onBlur={addSub} placeholder="Subtaak toevoegen…" aria-label="Subtaak toevoegen" className="h-8 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-subtle" />
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-[1fr_auto] gap-2">
          <div>
            <Label>Datum</Label>
            <input type="date" value={task.dueDate ?? ''} onChange={(e) => save({ dueDate: e.target.value || null, ...(e.target.value ? {} : { dueTime: null, repeat: null }) })} className={dateInput} />
          </div>
          <div>
            <Label>Uur</Label>
            <input type="time" value={task.dueTime ?? ''} disabled={!task.dueDate} onChange={(e) => save({ dueTime: e.target.value || null })} className={cn(dateInput, 'w-28')} />
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[
            ['Vandaag', 0],
            ['Morgen', 1],
            ['Volgende week', 7],
          ].map(([label, n]) => (
            <button key={label} onClick={() => save({ dueDate: addDays(todayLocal(), n as number) })} className="h-8 rounded-full border border-line px-3 text-[12.5px] font-medium hover:bg-sunken">
              {label}
            </button>
          ))}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label="Herhalen"
            value={task.repeat?.freq ?? ''}
            disabled={!task.dueDate}
            onChange={(e) => save({ repeat: e.target.value ? { freq: e.target.value as TaskRepeat['freq'], interval: task.repeat?.interval ?? 1 } : null })}
          >
            <option value="">{task.dueDate ? 'Niet herhalen' : 'Kies eerst een datum'}</option>
            {repeatFreqs.map((f) => (
              <option key={f} value={f}>
                {freqLabel[f][0]}
              </option>
            ))}
          </Select>
          {task.repeat && task.repeat.freq !== 'weekdays' && (
            <div>
              <Label>Om de hoeveel?</Label>
              <input type="number" min={1} max={365} value={task.repeat.interval} onChange={(e) => save({ repeat: { ...task.repeat!, interval: Math.max(1, Number(e.target.value) || 1) } })} className={inputClass} />
            </div>
          )}
          <div className={cn(task.repeat && task.repeat.freq !== 'weekdays' ? 'sm:col-span-2' : '')}>
            <Label>Herinnering</Label>
            <input type="datetime-local" value={task.remindAt ?? ''} onChange={(e) => save({ remindAt: e.target.value || null })} className={dateInput} />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label>Prioriteit</Label>
            <Segmented
              label="Prioriteit"
              small
              value={String(task.priority) as '0' | '1' | '2' | '3'}
              onChange={(v) => save({ priority: Number(v) })}
              options={[
                { id: '0', label: 'Geen' },
                { id: '1', label: 'Laag' },
                { id: '2', label: 'Middel' },
                { id: '3', label: 'Hoog' },
              ]}
            />
          </div>
          <Select label="Lijst" value={task.listId ?? ''} onChange={(e) => save({ listId: e.target.value ? Number(e.target.value) : null })}>
            <option value="">Geen lijst</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </div>

        <ChipsInput label="Labels" value={task.labels} onChange={(labels) => save({ labels: labels.map((l) => l.toLowerCase().replace(/\s+/g, '-').slice(0, 30)) })} prefix="#" placeholder="bv. thuis" />
        <TextArea label="Notities" value={notes} rows={3} maxLength={10_000} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== task.notes && save({ notes })} />

        <div className="flex items-center gap-2 pt-1">
          <Button variant="ghost" icon={<Trash2 className="size-4 text-danger" />} onClick={remove}>
            Verwijderen
          </Button>
          <span className="flex-1" />
          <Button variant="primary" onClick={onClose}>
            Klaar
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
