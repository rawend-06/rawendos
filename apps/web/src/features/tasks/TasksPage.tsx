import { Bell, CalendarDays, CheckCheck, Inbox, ListChecks, Plus, Repeat, Search, Star, Sun, Trash2 } from 'lucide-react';
import { useSearch } from '@tanstack/react-router';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { parseQuickAdd, todayLocal, type ColorName, type SmartList, type Task, type TaskList } from '@rawendos/shared';
import { Deck } from '@/components/layout/Deck';
import { PageHeader } from '@/components/layout/PageHeader';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { inputClass } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { colorVar, dotClass } from '@/features/personal/colors';
import { relativeDay } from '@/features/personal/format';
import { useTaskActions, useTasks } from '@/features/personal/queries';
import { ColorPicker, EmptyState, Label, RoundCheck } from '@/features/personal/ui';
import { undoable } from '@/features/personal/undo';
import { TaskDialog, repeatLabel } from './TaskDialog';

type Selection = { smart: SmartList } | { list: number };

const smartMeta: Record<SmartList, { label: string; icon: ReactNode; color: ColorName }> = {
  today: { label: 'Vandaag', icon: <Sun />, color: 'amber' },
  planned: { label: 'Gepland', icon: <CalendarDays />, color: 'blue' },
  important: { label: 'Belangrijk', icon: <Star />, color: 'red' },
  all: { label: 'Alle taken', icon: <Inbox />, color: 'slate' },
  done: { label: 'Afgewerkt', icon: <CheckCheck />, color: 'green' },
};

export function filterTasks(tasks: Task[], sel: Selection, today = todayLocal()) {
  const top = tasks.filter((t) => !t.parentId);
  if ('list' in sel) return top.filter((t) => t.listId === sel.list);
  switch (sel.smart) {
    case 'today':
      return top.filter((t) => !t.doneAt && t.dueDate && t.dueDate <= today);
    case 'planned':
      return top.filter((t) => !t.doneAt && t.dueDate);
    case 'important':
      return top.filter((t) => !t.doneAt && t.important);
    case 'all':
      return top.filter((t) => !t.doneAt);
    case 'done':
      return top.filter((t) => t.doneAt).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
  }
}

/** Open taken eerst; daarna op datum, prioriteit en eigen volgorde. */
const order = (a: Task, b: Task) =>
  Number(!!a.doneAt) - Number(!!b.doneAt) ||
  (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
  (a.dueTime ?? '99').localeCompare(b.dueTime ?? '99') ||
  b.priority - a.priority ||
  a.sort - b.sort;

export function TaskRow({ task, subtasks, list, onOpen, compact }: { task: Task; subtasks: Task[]; list?: TaskList; onOpen: () => void; compact?: boolean }) {
  const actions = useTaskActions();
  const today = todayLocal();
  const overdue = !task.doneAt && task.dueDate && task.dueDate < today;
  const openSubs = subtasks.filter((s) => !s.doneAt).length;

  const toggle = () =>
    actions.update.mutate(
      { id: task.id, patch: { done: !task.doneAt } },
      {
        onSuccess: ({ next }) => {
          if (!task.doneAt)
            undoable(next ? `Afgewerkt. Volgende keer: ${relativeDay(next.dueDate!).toLowerCase()}.` : `"${task.title}" afgewerkt.`, async () => {
              if (next) await actions.remove.mutateAsync(next.id);
              await actions.update.mutateAsync({ id: task.id, patch: { done: false } });
            });
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  return (
    <div className={cn('group flex items-start gap-3 rounded-xl px-2 transition-colors hover:bg-sunken', compact ? 'py-1.5' : 'py-2')}>
      <div className="pt-0.5">
        <RoundCheck checked={!!task.doneAt} onChange={toggle} label={task.title} color={list?.color ?? (task.priority >= 3 ? 'red' : task.priority === 2 ? 'orange' : 'blue')} />
      </div>
      <button onClick={onOpen} className="min-w-0 flex-1 text-left">
        <span className={cn('block truncate text-[14px]', task.doneAt ? 'text-subtle line-through' : 'font-medium')}>{task.title}</span>
        {!compact && (
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-muted">
            {task.dueDate && (
              <span className={cn('inline-flex items-center gap-1', overdue && 'font-medium text-danger')}>
                <CalendarDays className="size-3" />
                {relativeDay(task.dueDate)}
                {task.dueTime && ` ${task.dueTime}`}
              </span>
            )}
            {task.repeat && (
              <span className="inline-flex items-center gap-1">
                <Repeat className="size-3" /> {repeatLabel(task.repeat)}
              </span>
            )}
            {task.remindAt && !task.doneAt && <Bell className="size-3" aria-label="Herinnering" />}
            {subtasks.length > 0 && (
              <span>
                {subtasks.length - openSubs}/{subtasks.length} subtaken
              </span>
            )}
            {list && (
              <span className="inline-flex items-center gap-1" style={colorVar(list.color)}>
                <span className={cn(dotClass, 'size-2')} />
                {list.name}
              </span>
            )}
            {task.labels.map((l) => (
              <span key={l} className="text-accent">
                #{l}
              </span>
            ))}
            {task.notes && <span className="max-w-40 truncate text-subtle">{task.notes.split('\n')[0]}</span>}
          </span>
        )}
      </button>
      {task.priority > 0 && !task.doneAt && <span className={cn('pt-0.5 text-[12px] font-bold', task.priority >= 3 ? 'text-danger' : task.priority === 2 ? 'text-warning' : 'text-subtle')}>{'!'.repeat(task.priority)}</span>}
      <button
        onClick={() => actions.update.mutate({ id: task.id, patch: { important: !task.important } })}
        className={cn('grid size-7 shrink-0 place-items-center rounded-lg', task.important ? 'text-amber-500' : 'text-subtle opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100 focus:opacity-100')}
        aria-label={task.important ? 'Niet meer belangrijk' : 'Belangrijk maken'}
        aria-pressed={task.important}
      >
        <Star className={cn('size-4', task.important && 'fill-current')} />
      </button>
    </div>
  );
}

export function TasksPage() {
  const { data, isLoading } = useTasks();
  const actions = useTaskActions();
  const [sel, setSel] = useState<Selection>({ smart: 'today' });
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [newList, setNewList] = useState<{ id?: number; name: string; color: ColorName } | null>(null);
  const [focus, setFocus] = useState({ index: 0, key: 0 });
  const params = useSearch({ strict: false }) as { open?: string };
  useEffect(() => {
    if (params.open) setOpenId(params.open);
  }, [params.open]);

  const tasks = data?.tasks ?? [];
  const lists = data?.lists ?? [];
  const listById = useMemo(() => new Map(lists.map((l) => [l.id, l])), [lists]);
  const subsOf = useMemo(() => {
    const m = new Map<string, Task[]>();
    for (const t of tasks) if (t.parentId) m.set(t.parentId, [...(m.get(t.parentId) ?? []), t]);
    return m;
  }, [tasks]);
  const today = todayLocal();

  const q = query.trim().toLowerCase();
  const shown = (q ? tasks.filter((t) => !t.parentId && (t.title.toLowerCase().includes(q) || t.notes.toLowerCase().includes(q) || t.labels.some((l) => l.includes(q.replace(/^#/, ''))))) : filterTasks(tasks, sel, today)).sort(order);
  const open = shown.filter((t) => !t.doneAt);
  const done = shown.filter((t) => t.doneAt);
  const title = q ? `Zoeken: "${query.trim()}"` : 'list' in sel ? (listById.get(sel.list)?.name ?? 'Lijst') : smartMeta[sel.smart].label;
  const countOf = (s: Selection) => filterTasks(tasks, s, today).filter((t) => !t.doneAt).length;

  const add = (e: FormEvent) => {
    e.preventDefault();
    const raw = text.trim();
    if (!raw) return;
    // "morgen 14u bellen #werk !" → datum, tijd, label en belangrijk worden herkend.
    const p = parseQuickAdd(raw, today);
    const inList = 'list' in sel ? sel.list : null;
    actions.create.mutate(
      {
        title: p.title || raw,
        listId: inList,
        dueDate: p.date ?? (!('list' in sel) && sel.smart === 'today' ? today : null),
        dueTime: p.time,
        labels: p.labels,
        important: p.important || (!('list' in sel) && sel.smart === 'important'),
      },
      { onSuccess: () => setText(''), onError: (err) => toast.error(errorMessage(err)) },
    );
  };

  const clearDone = () => {
    const target = 'list' in sel ? sel.list : 'all';
    actions.clearDone.mutate(target, {
      onSuccess: ({ count, stamp }) => (count ? undoable(`${count} afgewerkte ${count === 1 ? 'taak' : 'taken'} gewist.`, () => actions.undoClear(stamp)) : toast.info('Er zijn geen afgewerkte taken.')),
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  const saveList = (e: FormEvent) => {
    e.preventDefault();
    if (!newList?.name.trim()) return;
    const body = { name: newList.name.trim(), color: newList.color };
    const done = { onSuccess: (l: TaskList) => (setNewList(null), setSel({ list: l.id })), onError: (err: unknown) => toast.error(errorMessage(err)) };
    if (newList.id) actions.updateList.mutate({ id: newList.id, ...body }, done);
    else actions.createList.mutate(body, done);
  };

  const removeList = async (l: TaskList) => {
    if (!(await ask({ title: `Lijst "${l.name}" verwijderen?`, text: 'De taken erin blijven bestaan, zonder lijst.' }))) return;
    actions.removeList.mutate(l.id, { onSuccess: () => (setNewList(null), setSel({ smart: 'all' })), onError: (err) => toast.error(errorMessage(err)) });
  };

  const pick = (s: Selection) => {
    setSel(s);
    setQuery('');
    setFocus((f) => ({ index: 1, key: f.key + 1 }));
  };

  const navItem = (s: Selection, label: string, icon: ReactNode, color: ColorName, key: string) => {
    const active = !q && ('list' in s ? 'list' in sel && sel.list === s.list : 'smart' in sel && sel.smart === s.smart);
    const n = 'smart' in s && s.smart === 'done' ? 0 : countOf(s);
    return (
      <button key={key} onClick={() => pick(s)} className={cn('flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[14px]', active ? 'bg-accent-soft font-semibold text-accent' : 'hover:bg-sunken')} style={colorVar(color)}>
        <span className="grid size-6 place-items-center rounded-lg bg-[color-mix(in_oklab,var(--c)_18%,transparent)] text-[var(--c)] [&_svg]:size-3.5">{icon}</span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {n > 0 && <span className="text-[12px] text-subtle tabular">{n}</span>}
      </button>
    );
  };

  const openTask = tasks.find((t) => t.id === openId) ?? null;

  return (
    <>
      <PageHeader eyebrow="Taken" title={title} description="Typ gewoon: “morgen 14u tandarts bellen #thuis !” en datum, uur, label en belangrijk worden herkend." />
      <Deck className="grid-cols-[minmax(0,16rem)_minmax(0,1fr)]" labels={['Lijsten', 'Taken']} start={1} focus={focus}>
        <Card className="h-full">
          <CardHeader icon={<ListChecks />} tone="green" title="Lijsten" />
          <CardBody className="space-y-4">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Zoek in taken" aria-label="Zoek in taken" className={cn(inputClass, 'h-10 pl-9 text-[14px]')} />
            </div>
            <div className="space-y-0.5">{(Object.keys(smartMeta) as SmartList[]).map((k) => navItem({ smart: k }, smartMeta[k].label, smartMeta[k].icon, smartMeta[k].color, k))}</div>
            <div>
              <p className="mb-1 px-2.5 text-[12px] font-medium text-subtle">Mijn lijsten</p>
              <div className="space-y-0.5">
                {lists.map((l) => (
                  <div key={l.id} className="group relative">
                    {navItem({ list: l.id }, l.name, <span className={dotClass} />, l.color, `l${l.id}`)}
                    <button onClick={() => setNewList({ id: l.id, name: l.name, color: l.color })} className="absolute top-1/2 right-8 -translate-y-1/2 rounded-md px-1.5 text-[11.5px] text-subtle opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100 hover:text-fg focus:opacity-100">
                      wijzig
                    </button>
                  </div>
                ))}
                <button onClick={() => setNewList({ name: '', color: 'blue' })} className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[14px] text-accent hover:bg-sunken">
                  <Plus className="size-4" /> Nieuwe lijst
                </button>
              </div>
            </div>
          </CardBody>
        </Card>

        <Card className="h-full">
          <form onSubmit={add} className="flex shrink-0 gap-2 px-4 pt-4 sm:px-5">
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={'list' in sel || sel.smart !== 'done' ? 'Nieuwe taak…' : 'Nieuwe taak (komt bij Alle taken)…'} aria-label="Nieuwe taak" maxLength={300} className={inputClass} />
            <Button type="submit" variant="primary" size="icon" aria-label="Toevoegen" disabled={!text.trim()} loading={actions.create.isPending} icon={<Plus className="size-5" />} />
          </form>
          <CardBody>
            {isLoading ? null : shown.length === 0 ? (
              <EmptyState icon={<CheckCheck />} title={q ? 'Niets gevonden' : 'smart' in sel && sel.smart === 'today' ? 'Niets meer voor vandaag' : 'Geen taken'}>
                {!q && 'Typ hierboven een taak en druk op Enter.'}
              </EmptyState>
            ) : (
              <div className="space-y-0.5">
                {open.map((t) => (
                  <TaskRow key={t.id} task={t} subtasks={subsOf.get(t.id) ?? []} list={'list' in sel ? undefined : (t.listId ? listById.get(t.listId) : undefined)} onOpen={() => setOpenId(t.id)} />
                ))}
                {done.length > 0 && (
                  <details className="group/done pt-2" open={'smart' in sel && sel.smart === 'done'}>
                    <summary className="flex cursor-pointer list-none items-center gap-2 px-2 py-1.5 text-[13px] font-medium text-muted">
                      <span className="transition-transform group-open/done:rotate-90">›</span> Afgewerkt ({done.length})
                    </summary>
                    {done.map((t) => (
                      <TaskRow key={t.id} task={t} subtasks={subsOf.get(t.id) ?? []} onOpen={() => setOpenId(t.id)} compact />
                    ))}
                  </details>
                )}
              </div>
            )}
          </CardBody>
          {tasks.some((t) => t.doneAt && ('list' in sel ? t.listId === sel.list : true)) && (
            <div className="flex shrink-0 justify-end px-4 pb-3 sm:px-5">
              <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} onClick={clearDone} loading={actions.clearDone.isPending}>
                Afgewerkte wissen
              </Button>
            </div>
          )}
        </Card>
      </Deck>

      <TaskDialog task={openTask} subtasks={openTask ? (subsOf.get(openTask.id) ?? []) : []} lists={lists} onClose={() => setOpenId(null)} />

      <Dialog open={!!newList} onOpenChange={(o) => !o && setNewList(null)} title={newList?.id ? 'Lijst wijzigen' : 'Nieuwe lijst'}>
        {newList && (
          <form onSubmit={saveList} className="space-y-4">
            <div>
              <Label htmlFor="list-name">Naam</Label>
              <input id="list-name" autoFocus maxLength={60} value={newList.name} onChange={(e) => setNewList({ ...newList, name: e.target.value })} placeholder="bv. Boodschappen" className={inputClass} />
            </div>
            <ColorPicker value={newList.color} onChange={(c) => c && setNewList({ ...newList, color: c })} />
            <div className="flex gap-2">
              {newList.id && (
                <Button variant="ghost" icon={<Trash2 className="size-4 text-danger" />} onClick={() => removeList(listById.get(newList.id!)!)}>
                  Verwijderen
                </Button>
              )}
              <span className="flex-1" />
              <Button type="submit" variant="primary" disabled={!newList.name.trim()}>
                Bewaren
              </Button>
            </div>
          </form>
        )}
      </Dialog>
    </>
  );
}

