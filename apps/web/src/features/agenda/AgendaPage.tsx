import { Briefcase, CalendarCog, ChevronLeft, ChevronRight, MoreHorizontal, Plus, Search, Settings2, X } from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { useSearch } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDays,
  addMonths,
  diffDays,
  holidaysBetween,
  startOfMonth,
  startOfWeek,
  todayLocal,
  type AgendaEvent,
  type AgendaView,
  type ColorName,
  type LocalDate,
  type ShiftTemplate,
} from '@rawendos/shared';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Segmented } from '@/components/ui/Segmented';
import { toast } from '@/components/ui/Toaster';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useMediaQuery } from '@/lib/use-media-query';
import { chipClass, colorVar } from '@/features/personal/colors';
import { dayMonth, monthYear, relativeDay } from '@/features/personal/format';
import { useAgendaSettings, useCalendarActions, useCalendars, useEventActions, useEvents, useSearch as useHubSearch } from '@/features/personal/queries';
import { undoable } from '@/features/personal/undo';
import { AgendaSettingsForm, viewLabels } from './AgendaSettings';
import { CalendarsDialog } from './CalendarsDialog';
import { EventDialog, type EventDraft } from './EventDialog';
import { ListView, MonthView, YearView } from './MonthViews';
import { askScope } from './scope';
import { TimeGrid } from './TimeGrid';

function rangeOf(view: AgendaView, cursor: LocalDate, weekStart: 0 | 1): { from: LocalDate; to: LocalDate } {
  switch (view) {
    case 'day':
      return { from: cursor, to: cursor };
    case '3days':
      return { from: cursor, to: addDays(cursor, 2) };
    case 'week': {
      const from = startOfWeek(cursor, weekStart);
      return { from, to: addDays(from, 6) };
    }
    case 'month': {
      const from = startOfWeek(startOfMonth(cursor), weekStart);
      return { from, to: addDays(from, 41) };
    }
    case 'year':
      return { from: `${cursor.slice(0, 4)}-01-01`, to: `${cursor.slice(0, 4)}-12-31` };
    case 'list':
      return { from: cursor, to: addDays(cursor, 59) };
  }
}

function step(view: AgendaView, cursor: LocalDate, dir: 1 | -1): LocalDate {
  switch (view) {
    case 'day':
      return addDays(cursor, dir);
    case '3days':
      return addDays(cursor, 3 * dir);
    case 'week':
      return addDays(cursor, 7 * dir);
    case 'month':
      return addMonths(startOfMonth(cursor), dir);
    case 'year':
      return addMonths(cursor, 12 * dir);
    case 'list':
      return addDays(cursor, 30 * dir);
  }
}

function titleOf(view: AgendaView, cursor: LocalDate, from: LocalDate, to: LocalDate) {
  if (view === 'year') return cursor.slice(0, 4);
  if (view === 'month') return monthYear(cursor);
  if (view === 'day') return relativeDay(cursor);
  if (from.slice(0, 7) === to.slice(0, 7)) return monthYear(from);
  return `${dayMonth(from)} – ${dayMonth(to)} ${to.slice(0, 4)}`.replace(/^(\d+) (\w+) – (\d+) \2/, '$1 – $3 $2');
}

/** Kleine maandkalender om snel naar een dag te gaan (zijkant op een groot scherm). */
function MiniMonth({ cursor, weekStart, onPick }: { cursor: LocalDate; weekStart: 0 | 1; onPick: (d: LocalDate) => void }) {
  const [month, setMonth] = useState(startOfMonth(cursor));
  useEffect(() => setMonth(startOfMonth(cursor)), [cursor.slice(0, 7)]); // eslint-disable-line react-hooks/exhaustive-deps
  const first = startOfWeek(month, weekStart);
  const today = todayLocal();
  return (
    <div>
      <div className="mb-1 flex items-center">
        <span className="flex-1 text-[13px] font-semibold capitalize">{monthYear(month)}</span>
        <button className="grid size-7 place-items-center rounded-lg hover:bg-sunken" aria-label="Vorige maand" onClick={() => setMonth(addMonths(month, -1))}>
          <ChevronLeft className="size-4" />
        </button>
        <button className="grid size-7 place-items-center rounded-lg hover:bg-sunken" aria-label="Volgende maand" onClick={() => setMonth(addMonths(month, 1))}>
          <ChevronRight className="size-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-[11.5px]">
        {['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'].map((_, i) => (
          <span key={i} className="pb-1 text-subtle">
            {(weekStart === 1 ? ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'] : ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'])[i]}
          </span>
        ))}
        {Array.from({ length: 42 }, (_, i) => {
          const d = addDays(first, i);
          return (
            <button
              key={d}
              onClick={() => onPick(d)}
              className={cn(
                'mx-auto grid size-7 place-items-center rounded-full tabular',
                d === today ? 'bg-brand font-semibold text-white' : d === cursor ? 'bg-accent-soft font-semibold text-accent' : d.slice(0, 7) === month.slice(0, 7) ? 'hover:bg-sunken' : 'text-subtle/60 hover:bg-sunken',
              )}
            >
              {Number(d.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function AgendaPage() {
  const params = useSearch({ strict: false }) as { date?: string; view?: AgendaView };
  const settings = useAgendaSettings();
  const s = settings.value;
  const phone = useMediaQuery('(max-width: 639px)');
  const wide = useMediaQuery('(min-width: 1280px)');
  const [view, setView] = useState<AgendaView | null>(null);
  const [cursor, setCursor] = useState<LocalDate>(params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : todayLocal());
  const [editing, setEditing] = useState<{ event: AgendaEvent | null; draft: EventDraft | null } | null>(null);
  const [calendarsOpen, setCalendarsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shift, setShift] = useState<ShiftTemplate | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const searchBox = useRef<HTMLInputElement>(null);

  // Startweergave uit de instellingen (op een gsm wordt "week" 3 dagen).
  useEffect(() => {
    if (view || !settings.loaded) return;
    const start = params.view ?? s.startView;
    setView(phone && start === 'week' ? '3days' : start);
  }, [settings.loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  // Vanuit zoeken (Ctrl+K) naar een dag springen.
  useEffect(() => {
    if (params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)) {
      setCursor(params.date);
      if (params.view) setView(params.view);
    }
  }, [params.date, params.view]);

  const current = view ?? 'week';
  const { from, to } = rangeOf(current, cursor, s.weekStart);
  const calendars = useCalendars();
  const events = useEvents(from, to, !!view);
  const actions = useEventActions();
  const calendarActions = useCalendarActions();
  const list = events.data ?? [];
  const holidays = useMemo(() => (s.showHolidays ? holidaysBetween(from, to) : []), [s.showHolidays, from, to]);
  const calendarList = calendars.data ?? [];
  const colorFor = useMemo(() => new Map(calendarList.map((c) => [c.id, c.color as ColorName])), [calendarList]);
  const colorOf = (e: AgendaEvent): ColorName => e.color ?? colorFor.get(e.calendarId) ?? 'blue';
  const ownCalendars = calendarList.filter((c) => c.kind === 'local');
  const defaultCalendarId = ownCalendars.find((c) => c.id === s.defaultCalendarId)?.id ?? ownCalendars[0]?.id ?? 0;
  const search = useHubSearch(searching ? query : '');
  const hits = (search.data ?? []).filter((h) => h.kind === 'event');

  const go = (d: LocalDate, v?: AgendaView) => {
    setCursor(d);
    if (v) setView(v);
  };

  const create = (start: string, end: string, allDay: boolean) => {
    if (shift) return addShift(start.slice(0, 10));
    setEditing({ event: null, draft: { start, end, allDay, calendarId: defaultCalendarId } });
  };

  const addShift = async (day: LocalDate) => {
    if (!shift) return;
    const start = `${day}T${shift.start}`;
    let end = `${day}T${shift.end}`;
    if (end <= start) end = `${addDays(day, 1)}T${shift.end}`;
    try {
      const created = await actions.create.mutateAsync({
        calendarId: defaultCalendarId,
        title: shift.label,
        allDay: false,
        start,
        end,
        color: shift.color,
        kind: 'shift',
        location: '',
        travelMinutes: null,
        reminders: [],
        bring: [],
        notes: '',
        url: '',
        attendees: [],
        labels: [],
        status: 'confirmed',
        busy: true,
        rrule: null,
      });
      undoable(`${shift.label} op ${relativeDay(day).toLowerCase()}.`, () => actions.remove.mutateAsync({ id: created.id, scope: 'all', occurrence: null }));
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  /** Slepen of verlengen in het rooster. */
  const change = async (e: AgendaEvent, start: string, end: string) => {
    let scope: 'this' | 'following' | 'all' = 'all';
    if (e.recurring) {
      const picked = await askScope('Welke keren verplaatsen?');
      if (!picked) return;
      scope = picked;
    }
    try {
      await actions.update.mutateAsync({ id: e.id, patch: { start, end, allDay: false, scope, occurrence: e.occurrence } });
      if (!e.recurring) undoable(`"${e.title}" verplaatst naar ${relativeDay(start.slice(0, 10)).toLowerCase()} ${start.slice(11)}.`, () => actions.update.mutateAsync({ id: e.id, patch: { start: e.start, end: e.end, allDay: false, scope: 'all', occurrence: null } }));
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  // Sneltoetsen binnen de agenda: pijltjes, t = vandaag, n = nieuw, d/w/m/j/l = weergave.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || document.querySelector('[role="dialog"]')) return;
      const views: Record<string, AgendaView> = { d: 'day', '3': '3days', w: 'week', m: 'month', j: 'year', l: 'list' };
      if (e.key === 'ArrowLeft') setCursor((c) => step(current, c, -1));
      else if (e.key === 'ArrowRight') setCursor((c) => step(current, c, 1));
      else if (e.key === 't') setCursor(todayLocal());
      else if (e.key === 'n') create(`${cursor}T09:00`, `${cursor}T10:00`, false);
      else if (views[e.key]) setView(views[e.key]!);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const viewOptions = (phone ? (['day', '3days', 'month', 'year', 'list'] as const) : (['day', '3days', 'week', 'month', 'year', 'list'] as const)).map((id) => ({ id, label: viewLabels[id] }));
  const days = current === 'day' || current === '3days' || current === 'week' ? Array.from({ length: diffDays(from, to) + 1 }, (_, i) => addDays(from, i)) : [];

  const body = !view ? null : days.length ? (
    <TimeGrid
      days={days}
      events={list}
      holidays={holidays}
      colorOf={colorOf}
      startHour={s.dayStartHour}
      onOpen={(event) => setEditing({ event, draft: null })}
      onCreate={create}
      onChange={change}
      onDayClick={(d) => (shift ? addShift(d) : go(d, 'day'))}
    />
  ) : current === 'month' ? (
    <MonthView
      month={startOfMonth(cursor)}
      events={list}
      holidays={holidays}
      colorOf={colorOf}
      weekStart={s.weekStart}
      onOpen={(event) => setEditing({ event, draft: null })}
      onDayClick={(d) => (shift ? addShift(d) : go(d, 'day'))}
      onCreate={(d) => (shift ? addShift(d) : create(`${d}T09:00`, `${d}T10:00`, false))}
    />
  ) : current === 'year' ? (
    <YearView year={Number(cursor.slice(0, 4))} events={list} holidays={holidays} weekStart={s.weekStart} onDayClick={(d) => go(d, 'day')} onMonthClick={(d) => go(d, 'month')} />
  ) : (
    <ListView from={from} events={list} holidays={holidays} colorOf={colorOf} onOpen={(event) => setEditing({ event, draft: null })} />
  );

  return (
    <>
      <PageHeader
        eyebrow="Agenda"
        title={<span className="capitalize">{titleOf(current, cursor, from, to)}</span>}
        actions={
          <>
            <div className="flex items-center gap-1">
              <Button size="icon" variant="ghost" className="size-9" aria-label="Vorige" onClick={() => setCursor(step(current, cursor, -1))} icon={<ChevronLeft className="size-[18px]" />} />
              <Button size="sm" variant="secondary" onClick={() => setCursor(todayLocal())}>
                Vandaag
              </Button>
              <Button size="icon" variant="ghost" className="size-9" aria-label="Volgende" onClick={() => setCursor(step(current, cursor, 1))} icon={<ChevronRight className="size-[18px]" />} />
            </div>
            {phone ? (
              <ActionMenu
                trigger={<Button size="icon" variant={shift || searching ? 'primary' : 'ghost'} className="size-9" aria-label="Meer" icon={<MoreHorizontal className="size-[18px]" />} />}
                actions={[
                  { label: 'Zoeken in agenda', icon: <Search />, onSelect: () => (setSearching(true), setTimeout(() => searchBox.current?.focus(), 80)) },
                  { label: shift ? 'Diensten sluiten' : 'Werkdiensten', icon: <Briefcase />, onSelect: () => setShift((v) => (v ? null : (s.shifts[0] ?? null))) },
                  { label: 'Agenda’s beheren', icon: <CalendarCog />, onSelect: () => setCalendarsOpen(true) },
                  { label: 'Instellingen', icon: <Settings2 />, onSelect: () => setSettingsOpen(true) },
                ]}
              />
            ) : (
              <>
              <Button size="icon" variant={searching ? 'primary' : 'ghost'} className="size-9" aria-label="Zoeken in agenda" onClick={() => (setSearching((v) => !v), setTimeout(() => searchBox.current?.focus(), 50))} icon={<Search className="size-[18px]" />} />
              <Button size="icon" variant={shift ? 'primary' : 'ghost'} className="size-9" aria-label="Werkdiensten" title="Werkdiensten" onClick={() => setShift((v) => (v ? null : (s.shifts[0] ?? null)))} icon={<Briefcase className="size-[18px]" />} />
              <Button size="icon" variant="ghost" className="size-9" aria-label="Agenda’s beheren" title="Agenda’s" onClick={() => setCalendarsOpen(true)} icon={<CalendarCog className="size-[18px]" />} />
              <Button size="icon" variant="ghost" className="size-9" aria-label="Agenda-instellingen" title="Instellingen" onClick={() => setSettingsOpen(true)} icon={<Settings2 className="size-[18px]" />} />
              </>
            )}
            {phone ? (
              <Button size="icon" variant="primary" className="size-9" aria-label="Nieuwe afspraak" icon={<Plus className="size-[18px]" />} onClick={() => create(`${cursor}T09:00`, `${cursor}T10:00`, false)} disabled={!ownCalendars.length} />
            ) : (
              <Button size="sm" variant="primary" icon={<Plus className="size-4" />} onClick={() => create(`${cursor}T09:00`, `${cursor}T10:00`, false)} disabled={!ownCalendars.length}>
                Nieuw
              </Button>
            )}
          </>
        }
      />

      <div className="flex min-h-0 flex-1 gap-3">
        {wide && (
          <Card className="w-64 shrink-0">
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 [scrollbar-width:thin]">
              <MiniMonth cursor={cursor} weekStart={s.weekStart} onPick={(d) => go(d)} />
              <div>
                <div className="mb-1.5 flex items-center">
                  <span className="flex-1 text-[13px] font-semibold">Agenda’s</span>
                  <button onClick={() => setCalendarsOpen(true)} className="text-[12.5px] font-medium text-accent">
                    Beheren
                  </button>
                </div>
                {calendarList.map((c) => (
                  <label key={c.id} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-1.5 py-1.5 hover:bg-sunken" style={colorVar(c.color as ColorName)}>
                    <input type="checkbox" checked={c.visible} onChange={(e) => calendarActions.update.mutate({ id: c.id, visible: e.target.checked })} className="size-4 accent-[var(--c)]" />
                    <span className="min-w-0 flex-1 truncate text-[13.5px]">{c.name}</span>
                    {c.syncError && <span className="text-[11px] text-danger" title={c.syncError}>!</span>}
                  </label>
                ))}
              </div>
            </div>
          </Card>
        )}

        <Card className="min-w-0 flex-1">
          <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 pt-3 sm:px-4">
            <Segmented label="Weergave" small value={current} onChange={(v) => setView(v)} options={viewOptions} />
            {events.isFetching && <span className="size-1.5 animate-pulse rounded-full bg-accent" aria-label="Laden" />}
          </div>

          {shift && (
            <div className="mx-3 mt-2 flex flex-wrap items-center gap-1.5 rounded-2xl bg-accent-soft px-3 py-2 sm:mx-4">
              <span className="mr-1 text-[12.5px] font-medium text-accent">Tik op een dag voor:</span>
              {s.shifts.map((sh) => (
                <button
                  key={sh.id}
                  onClick={() => setShift(sh)}
                  style={colorVar(sh.color)}
                  className={cn('h-7 rounded-full px-3 text-[12.5px] font-semibold', sh.id === shift.id ? 'bg-[var(--c)] text-white' : chipClass + ' rounded-full border-l-0')}
                >
                  {sh.label} {sh.start}–{sh.end}
                </button>
              ))}
              {!s.shifts.length && <span className="text-[12.5px] text-muted">Nog geen diensten: voeg ze toe bij instellingen.</span>}
              <span className="flex-1" />
              <button onClick={() => setShift(null)} className="grid size-7 place-items-center rounded-full hover:bg-surface-2" aria-label="Diensten sluiten">
                <X className="size-4" />
              </button>
            </div>
          )}

          {searching && (
            <div className="relative mx-3 mt-2 sm:mx-4">
              <input ref={searchBox} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Zoek een afspraak…" aria-label="Zoek een afspraak" className="h-10 w-full rounded-xl border border-line bg-sunken px-3 text-[14px] outline-none focus:border-accent/60" onKeyDown={(e) => e.key === 'Escape' && setSearching(false)} />
              {query.trim().length >= 2 && (
                <div className="glass-strong absolute inset-x-0 top-11 z-20 max-h-72 overflow-y-auto rounded-2xl p-1.5">
                  {hits.length === 0 ? (
                    <p className="p-3 text-[13px] text-muted">{search.isFetching ? 'Zoeken…' : 'Niets gevonden.'}</p>
                  ) : (
                    hits.map((h) => (
                      <button
                        key={h.id}
                        className="flex w-full flex-col rounded-xl px-3 py-2 text-left hover:bg-sunken"
                        onClick={() => {
                          if (h.date) go(h.date, 'day');
                          setSearching(false);
                          setQuery('');
                        }}
                      >
                        <span className="truncate text-[14px] font-medium">{h.title}</span>
                        <span className="truncate text-[12px] text-muted">{h.detail}</span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex min-h-0 flex-1 flex-col px-2 pt-2 pb-2 sm:px-3">{body}</div>
        </Card>
      </div>

      <EventDialog
        open={!!editing}
        onClose={() => setEditing(null)}
        event={editing?.event ?? null}
        draft={editing?.draft ?? null}
        calendars={calendarList}
        defaultCalendarId={defaultCalendarId}
      />
      <CalendarsDialog open={calendarsOpen} onClose={() => setCalendarsOpen(false)} calendars={calendarList} />
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen} title="Agenda-instellingen" className="sm:w-[min(94vw,34rem)]">
        <AgendaSettingsForm calendars={calendarList} />
      </Dialog>
    </>
  );
}
