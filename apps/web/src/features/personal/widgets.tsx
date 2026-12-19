import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowRight, CalendarDays, Car, Hourglass, ListChecks, NotebookPen, Plus } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { holidaysBetween, parseQuickAdd, timePart, todayLocal, type AgendaEvent, type ColorName } from '@rawendos/shared';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { inputClass } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { CountdownTile } from '@/features/countdowns/CountdownsPage';
import { TaskRow } from '@/features/tasks/TasksPage';
import { colorVar } from './colors';
import { useCalendars, useCountdowns, useDay, useNoteActions, useTaskActions, useTasks } from './queries';
import { undoable } from './undo';

function More({ to, children }: { to: '/agenda' | '/taken' | '/aftellen' | '/notities' | '/morgen'; children: ReactNode }) {
  return (
    <Link to={to} className="flex h-8 items-center gap-1 rounded-full bg-accent-soft px-3 text-[12.5px] font-medium text-accent hover:bg-[var(--brand-2)] hover:text-white">
      {children} <ArrowRight className="size-3.5" />
    </Link>
  );
}

/** Vandaag: afspraken van vandaag, wanneer vertrekken en een feestdag. */
export function TodayWidget() {
  const today = todayLocal();
  const { data } = useDay(today);
  const calendars = useCalendars();
  const colorOf = (e: AgendaEvent): ColorName => e.color ?? (calendars.data?.find((c) => c.id === e.calendarId)?.color as ColorName) ?? 'blue';
  const now = `${today}T${new Date().toTimeString().slice(0, 5)}`;
  const events = (data?.events ?? []).filter((e) => e.allDay || e.end > now);
  const holiday = holidaysBetween(today, today)[0];
  const passed = (data?.events.length ?? 0) - events.length;

  return (
    <Card className="h-full">
      <CardHeader icon={<CalendarDays />} tone="blue" title="Vandaag" description={holiday ? holiday.name : events.length ? `Nog ${events.length} ${events.length === 1 ? 'afspraak' : 'afspraken'}` : 'Niets meer gepland'} action={<More to="/agenda">Agenda</More>} />
      <CardBody className="space-y-2">
        {data?.leave && data.leave.at > now && (
          <div className="flex items-center gap-2.5 rounded-xl bg-accent-soft px-3 py-2 text-[13px] text-accent">
            <Car className="size-4 shrink-0" />
            <span className="truncate">
              Vertrek om <b className="tabular">{timePart(data.leave.at)}</b> voor {data.leave.title}
            </span>
          </div>
        )}
        {events.length === 0 ? (
          <p className="py-4 text-center text-[13px] text-muted">{passed ? 'Je afspraken van vandaag zijn voorbij.' : 'Een vrije dag in je agenda.'}</p>
        ) : (
          events.slice(0, 5).map((e) => (
            <Link key={e.key} to="/agenda" search={{ date: today, view: 'day' }} className="flex items-center gap-3 rounded-xl px-1.5 py-1.5 hover:bg-sunken" style={colorVar(colorOf(e))}>
              <span className="w-11 shrink-0 text-[13px] font-semibold tabular">{e.allDay ? 'Dag' : timePart(e.start)}</span>
              <span className="h-7 w-1 shrink-0 rounded-full bg-[var(--c)]" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-medium">{e.title}</span>
                {e.location && <span className="block truncate text-[12px] text-muted">{e.location}</span>}
              </span>
            </Link>
          ))
        )}
        {events.length > 5 && <p className="px-1.5 text-[12px] text-subtle">en nog {events.length - 5}…</p>}
      </CardBody>
    </Card>
  );
}

/** Taken voor vandaag (en te laat), afvinken en toevoegen. */
export function TasksWidget() {
  const { data } = useTasks();
  const actions = useTaskActions();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const today = todayLocal();
  const all = data?.tasks ?? [];
  const open = all.filter((t) => !t.parentId && !t.doneAt && (t.important || (t.dueDate && t.dueDate <= today))).sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9') || b.priority - a.priority);
  const doneToday = all.filter((t) => t.doneAt && new Date(t.doneAt).toLocaleDateString('sv-SE') === today).length;

  const add = (e: FormEvent) => {
    e.preventDefault();
    const raw = text.trim();
    if (!raw) return;
    const p = parseQuickAdd(raw, today);
    actions.create.mutate({ title: p.title || raw, dueDate: p.date ?? today, dueTime: p.time, labels: p.labels, important: p.important }, { onSuccess: () => setText(''), onError: (err) => toast.error(errorMessage(err)) });
  };

  return (
    <Card className="h-full">
      <CardHeader icon={<ListChecks />} tone="green" title="Taken" description={open.length ? `${open.length} voor vandaag${doneToday ? ` · ${doneToday} gedaan` : ''}` : doneToday ? `Alles gedaan (${doneToday})` : 'Niets voor vandaag'} action={<More to="/taken">Alle</More>} />
      <form onSubmit={add} className="flex shrink-0 gap-2 px-4 pt-3 sm:px-5">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Taak voor vandaag…" aria-label="Nieuwe taak" maxLength={300} className={cn(inputClass, 'h-9 text-[14px]')} />
        <Button type="submit" size="icon" variant="secondary" className="size-9" aria-label="Toevoegen" disabled={!text.trim()} icon={<Plus className="size-4" />} />
      </form>
      <CardBody className="pt-2">
        {open.slice(0, 6).map((t) => (
          <TaskRow key={t.id} task={t} subtasks={all.filter((s) => s.parentId === t.id)} onOpen={() => void navigate({ to: '/taken', search: { open: t.id } })} compact />
        ))}
      </CardBody>
    </Card>
  );
}

/** Eerstvolgende aftellingen die op het Overzicht mogen. */
export function CountdownsWidget() {
  const { data = [] } = useCountdowns();
  const today = todayLocal();
  const list = data.filter((c) => c.showOnDashboard && c.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  return (
    <Card className="h-full">
      <CardHeader icon={<Hourglass />} tone="pink" title="Aftellen" action={<More to="/aftellen">Alle</More>} />
      <CardBody>
        {list.length === 0 ? (
          <p className="py-4 text-center text-[13px] text-muted">
            Niets om naar af te tellen.{' '}
            <Link to="/aftellen" className="font-medium text-accent">
              Voeg iets toe
            </Link>
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            {list.slice(0, 4).map((c) => (
              <Link key={c.id} to="/aftellen" className="block">
                <CountdownTile c={c} small />
              </Link>
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/** Snel iets opschrijven; komt als nieuwe notitie bij Notities. */
export function QuickNoteWidget() {
  const actions = useNoteActions();
  const [text, setText] = useState('');
  const save = () => {
    const t = text.trim();
    if (!t) return;
    actions.create.mutate(
      { content: t },
      {
        onSuccess: (n) => {
          setText('');
          undoable('Notitie bewaard.', () => actions.remove.mutateAsync(n.id));
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };
  return (
    <Card className="h-full">
      <CardHeader icon={<NotebookPen />} tone="amber" title="Snelle notitie" action={<More to="/notities">Notities</More>} />
      <CardBody className="flex flex-col gap-2">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === 'Enter' && (e.preventDefault(), save())}
          placeholder="Schrijf iets op… (Ctrl+Enter bewaart)"
          aria-label="Snelle notitie"
          maxLength={20_000}
          className={cn(inputClass, 'h-auto min-h-20 flex-1 resize-none py-2.5 text-[14px] leading-relaxed')}
        />
        <Button variant="primary" size="sm" className="shrink-0 self-end" disabled={!text.trim()} loading={actions.create.isPending} onClick={save}>
          Bewaren
        </Button>
      </CardBody>
    </Card>
  );
}
