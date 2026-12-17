import { useLayoutEffect, useRef, useState } from 'react';
import { addDays, addMonths, diffDays, startOfWeek, timePart, todayLocal, type AgendaEvent, type Holiday, type LocalDate } from '@rawendos/shared';
import { cn } from '@/lib/cn';
import { colorVar, dotClass } from '@/features/personal/colors';
import { dayNameShort, monthName, relativeDay } from '@/features/personal/format';
import { EventChip, type ColorOf } from './EventChip';
import { onDay } from './layout';

/** Maandraster: 6 weken. Hoeveel afspraken per dag passen, hangt af van de hoogte. */
export function MonthView({
  month,
  events,
  holidays,
  colorOf,
  weekStart,
  onOpen,
  onDayClick,
  onCreate,
}: {
  month: LocalDate;
  events: AgendaEvent[];
  holidays: Holiday[];
  colorOf: ColorOf;
  weekStart: 0 | 1;
  onOpen: (e: AgendaEvent) => void;
  onDayClick: (d: LocalDate) => void;
  /** Klik op een lege plek van een dag. */
  onCreate: (d: LocalDate) => void;
}) {
  const first = startOfWeek(month, weekStart);
  const days = Array.from({ length: 42 }, (_, i) => addDays(first, i));
  const today = todayLocal();
  const box = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(3);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setFit(Math.max(0, Math.floor((el.clientHeight / 6 - 28) / 24))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid shrink-0 grid-cols-7 border-b border-line pb-1.5">
        {days.slice(0, 7).map((d) => (
          <span key={d} className="text-center text-[11.5px] font-medium text-subtle uppercase">
            {dayNameShort(d)}
          </span>
        ))}
      </div>
      <div ref={box} className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6">
        {days.map((d) => {
          const list = onDay(events, d).sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start));
          const hol = holidays.filter((h) => h.date === d);
          const inMonth = d.slice(0, 7) === month.slice(0, 7);
          const room = Math.max(0, fit - hol.length);
          const shown = list.length > room ? list.slice(0, Math.max(0, room - 1)) : list;
          return (
            <div
              key={d}
              onClick={(e) => e.target === e.currentTarget && onCreate(d)}
              className={cn('min-h-0 min-w-0 overflow-hidden border-r border-b border-line p-1 [&:nth-child(7n)]:border-r-0', !inMonth && 'bg-sunken/60')}
            >
              <button
                onClick={() => onDayClick(d)}
                className={cn(
                  'mb-0.5 grid h-6 min-w-6 place-items-center rounded-full px-1 text-[12.5px] font-semibold tabular',
                  d === today ? 'bg-brand text-white' : inMonth ? 'text-fg hover:bg-sunken' : 'text-subtle hover:bg-sunken',
                )}
                aria-label={relativeDay(d)}
              >
                {Number(d.slice(8))}
              </button>
              <div className="space-y-0.5">
                {hol.map((h) => (
                  <div key={h.name} className={cn('truncate rounded-md px-1.5 text-[11px] leading-[20px] font-medium', h.official ? 'bg-success/15 text-success' : 'bg-sunken text-muted')} title={h.name}>
                    {h.name}
                  </div>
                ))}
                {shown.map((e) => (
                  <EventChip key={e.key} event={e} color={colorOf(e)} onClick={() => onOpen(e)} compact />
                ))}
                {list.length > shown.length && (
                  <button onClick={() => onDayClick(d)} className="w-full truncate rounded-md px-1.5 text-left text-[11px] leading-[20px] font-medium text-muted hover:bg-sunken">
                    {shown.length === 0 ? `${list.length} afspr.` : `+${list.length - shown.length} meer`}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Jaaroverzicht: 12 kleine maanden met stipjes voor dagen met afspraken. */
export function YearView({ year, events, holidays, weekStart, onDayClick, onMonthClick }: { year: number; events: AgendaEvent[]; holidays: Holiday[]; weekStart: 0 | 1; onDayClick: (d: LocalDate) => void; onMonthClick: (d: LocalDate) => void }) {
  const today = todayLocal();
  const busy = new Map<LocalDate, number>();
  for (const e of events) {
    const last = e.allDay ? e.end : e.end.slice(0, 10);
    for (let d = e.start.slice(0, 10); d <= last && busy.size < 5000; d = addDays(d, 1)) busy.set(d, (busy.get(d) ?? 0) + 1);
  }
  const official = new Set(holidays.filter((h) => h.official).map((h) => h.date));
  return (
    <div className="grid min-h-0 flex-1 grid-cols-2 gap-x-4 gap-y-3 overflow-y-auto p-1 [scrollbar-width:thin] sm:grid-cols-3 xl:grid-cols-4">
      {Array.from({ length: 12 }, (_, m) => {
        const month = `${year}-${String(m + 1).padStart(2, '0')}-01`;
        const first = startOfWeek(month, weekStart);
        const end = addMonths(month, 1);
        const weeks = Math.ceil(diffDays(first, end) / 7);
        return (
          <div key={m} className="min-w-0">
            <button onClick={() => onMonthClick(month)} className="mb-1 px-1 text-[13px] font-semibold capitalize hover:text-accent">
              {monthName(month)}
            </button>
            <div className="grid grid-cols-7 text-center text-[11px]">
              {Array.from({ length: 7 }, (_, i) => (
                <span key={i} className="text-subtle">
                  {dayNameShort(addDays(first, i)).slice(0, 2)}
                </span>
              ))}
              {Array.from({ length: weeks * 7 }, (_, i) => {
                const d = addDays(first, i);
                const inMonth = d.slice(0, 7) === month.slice(0, 7);
                const n = busy.get(d) ?? 0;
                return (
                  <button
                    key={d}
                    onClick={() => onDayClick(d)}
                    disabled={!inMonth}
                    aria-label={inMonth ? `${relativeDay(d)}${n ? `, ${n} afspraken` : ''}` : undefined}
                    className={cn(
                      'relative mx-auto grid size-6 place-items-center rounded-full tabular',
                      !inMonth && 'invisible',
                      d === today ? 'bg-brand font-semibold text-white' : official.has(d) ? 'font-semibold text-success' : 'hover:bg-sunken',
                    )}
                  >
                    {Number(d.slice(8))}
                    {n > 0 && d !== today && <span className={cn(dotClass, 'absolute bottom-0 size-1')} style={colorVar('blue')} />}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Lijst: alles vanaf een dag, per dag gegroepeerd. */
export function ListView({ from, events, holidays, colorOf, onOpen }: { from: LocalDate; events: AgendaEvent[]; holidays: Holiday[]; colorOf: ColorOf; onOpen: (e: AgendaEvent) => void }) {
  const byDay = new Map<LocalDate, AgendaEvent[]>();
  for (const e of [...events].sort((a, b) => a.start.localeCompare(b.start))) {
    const d = e.start.slice(0, 10) < from ? from : e.start.slice(0, 10);
    byDay.set(d, [...(byDay.get(d) ?? []), e]);
  }
  for (const h of holidays) if (!byDay.has(h.date)) byDay.set(h.date, []);
  const days = [...byDay.keys()].sort();
  if (!days.length) return <p className="grid flex-1 place-items-center text-[14px] text-muted">Niets gepland in deze periode.</p>;
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1 [scrollbar-width:thin]">
      {days.map((d) => (
        <section key={d}>
          <h3 className="sticky top-0 z-[1] mb-1.5 flex items-baseline gap-2 bg-[color-mix(in_oklab,var(--surface-solid)_80%,transparent)] py-1 text-[13px] font-semibold backdrop-blur">
            {relativeDay(d)}
            <span className="font-normal text-subtle">{d.split('-').reverse().join('/')}</span>
            {holidays
              .filter((h) => h.date === d)
              .map((h) => (
                <span key={h.name} className={cn('text-[12px] font-medium', h.official ? 'text-success' : 'text-muted')}>
                  {h.name}
                </span>
              ))}
          </h3>
          <div className="space-y-1">
            {(byDay.get(d) ?? []).map((e) => (
              <button key={e.key} onClick={() => onOpen(e)} style={colorVar(colorOf(e))} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-sunken">
                <span className="w-24 shrink-0 text-[12.5px] text-muted tabular">{e.allDay ? 'Hele dag' : `${timePart(e.start)} – ${timePart(e.end)}`}</span>
                <span className="h-8 w-1 shrink-0 rounded-full bg-[var(--c)]" />
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate text-[14px] font-medium', e.status === 'cancelled' && 'line-through opacity-60')}>{e.title}</span>
                  {(e.location || e.status === 'tentative') && <span className="block truncate text-[12.5px] text-muted">{[e.status === 'tentative' ? 'Onder voorbehoud' : '', e.location].filter(Boolean).join(' · ')}</span>}
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
