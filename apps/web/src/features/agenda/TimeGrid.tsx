import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { addDays, addMinutes, datePart, nowLocal, todayLocal, type AgendaEvent, type Holiday, type LocalDate } from '@rawendos/shared';
import { cn } from '@/lib/cn';
import { dayMonth, dayNameShort } from '@/features/personal/format';
import { onDay, placeDay } from './layout';
import { EventChip, type ColorOf } from './EventChip';

const HOUR = 48; // px per uur
const SNAP = 15; // minuten

interface Drag {
  kind: 'move' | 'resize' | 'create';
  event?: AgendaEvent;
  pointerId: number;
  startX: number;
  startY: number;
  /** Minuten vanaf middernacht waar je begon. */
  originMin: number;
  originDay: number;
  dMin: number;
  dDay: number;
  moved: boolean;
  touch: boolean;
}

const snap = (m: number) => Math.round(m / SNAP) * SNAP;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const minutesOf = (value: string) => Number(value.slice(11, 13)) * 60 + Number(value.slice(14, 16));
const timeOf = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export function TimeGrid({
  days,
  events,
  holidays,
  colorOf,
  startHour,
  onOpen,
  onCreate,
  onChange,
  onDayClick,
}: {
  days: LocalDate[];
  events: AgendaEvent[];
  holidays: Holiday[];
  colorOf: ColorOf;
  startHour: number;
  onOpen: (e: AgendaEvent) => void;
  onCreate: (start: string, end: string, allDay: boolean) => void;
  /** Afspraak verslepen of verlengen. */
  onChange: (e: AgendaEvent, start: string, end: string) => void;
  onDayClick: (d: LocalDate) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const [now, setNow] = useState(nowLocal());
  const today = todayLocal();

  useEffect(() => {
    const t = setInterval(() => setNow(nowLocal()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Naar het beginuur scrollen (of naar nu, als vandaag in beeld is).
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const showsToday = days.includes(today);
    const hour = showsToday ? Math.max(0, Math.min(Number(now.slice(11, 13)) - 2, 24)) : startHour;
    el.scrollTop = Math.max(0, Math.min(hour, startHour + 6) * HOUR - 8);
  }, [days[0], days.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const colWidth = () => (grid.current ? grid.current.clientWidth / days.length : 1);
  const pointToGrid = (clientX: number, clientY: number) => {
    const rect = grid.current!.getBoundingClientRect();
    return { day: clamp(Math.floor((clientX - rect.left) / colWidth()), 0, days.length - 1), min: clamp(((clientY - rect.top) / HOUR) * 60, 0, 1440) };
  };

  const begin = (e: ReactPointerEvent, kind: Drag['kind'], event?: AgendaEvent) => {
    if (e.button !== 0) return;
    // Op een gsm: tikken opent, slepen is scrollen.
    if (kind !== 'create') e.stopPropagation();
    if (e.pointerType === 'touch' && kind !== 'create') return;
    if (event?.readOnly && kind !== 'create') return;
    const p = pointToGrid(e.clientX, e.clientY);
    setDrag({ kind, event, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, originMin: p.min, originDay: p.day, dMin: 0, dDay: 0, moved: false, touch: e.pointerType === 'touch' });
  };

  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      const moved = d.moved || Math.abs(e.clientX - d.startX) + Math.abs(e.clientY - d.startY) > 5;
      if (!moved) return;
      // Met een vinger is bewegen gewoon scrollen.
      if (d.touch) return setDrag(null);
      const p = pointToGrid(e.clientX, e.clientY);
      setDrag({ ...d, moved, dMin: snap(p.min - d.originMin), dDay: d.kind === 'move' ? p.day - d.originDay : 0 });
    };
    const up = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      setDrag(null);
      if (d.kind === 'create') {
        const day = days[d.originDay]!;
        if (!d.moved) {
          const s = clamp(Math.floor(d.originMin / 30) * 30, 0, 1380);
          onCreate(`${day}T${timeOf(s)}`, addMinutes(`${day}T${timeOf(s)}`, 60), false);
        } else {
          const a = snap(Math.min(d.originMin, d.originMin + d.dMin));
          const b = Math.max(a + SNAP, snap(Math.max(d.originMin, d.originMin + d.dMin)));
          onCreate(`${day}T${timeOf(a)}`, b >= 1440 ? `${addDays(day, 1)}T00:00` : `${day}T${timeOf(b)}`, false);
        }
        return;
      }
      const ev = d.event!;
      if (!d.moved) return onOpen(ev);
      if (d.kind === 'move' && (d.dMin || d.dDay)) {
        const shift = d.dMin + d.dDay * 1440;
        onChange(ev, addMinutes(ev.start, shift), addMinutes(ev.end, shift));
      } else if (d.kind === 'resize' && d.dMin) {
        const end = addMinutes(ev.end, d.dMin);
        onChange(ev, ev.start, end > addMinutes(ev.start, SNAP) ? end : addMinutes(ev.start, SNAP));
      }
    };
    const cancel = (e: KeyboardEvent) => e.key === 'Escape' && setDrag(null);
    const lost = () => setDrag(null);
    window.addEventListener('pointercancel', lost);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', cancel);
    return () => {
      window.removeEventListener('pointercancel', lost);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', cancel);
    };
  }, [drag !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  const allDayEvents = days.map((d) => onDay(events, d).filter((e) => e.allDay));
  const maxAllDay = Math.max(0, ...allDayEvents.map((l) => l.length));
  const columns = `3rem repeat(${days.length}, minmax(0, 1fr))`;
  const narrow = days.length > 3;

  return (
    <div className="flex min-h-0 flex-1 flex-col select-none">
      {/* koppen */}
      <div className="grid shrink-0 overflow-y-hidden border-b border-line [scrollbar-gutter:stable] [scrollbar-width:thin]" style={{ gridTemplateColumns: columns }}>
        <div />
        {days.map((d) => {
          const hol = holidays.find((h) => h.date === d);
          return (
            <button key={d} onClick={() => onDayClick(d)} className="min-w-0 px-1 pt-1 pb-2 text-center" title={hol?.name}>
              <span className={cn('block text-[11.5px] font-medium uppercase', d === today ? 'text-accent' : 'text-subtle')}>{dayNameShort(d)}</span>
              <span className={cn('mx-auto mt-0.5 grid size-8 place-items-center rounded-full text-[16px] font-semibold tabular', d === today ? 'bg-brand text-white' : 'text-fg hover:bg-sunken')}>{Number(d.slice(8))}</span>
              {!narrow && <span className="block text-[11px] text-subtle">{dayMonth(d)}</span>}
            </button>
          );
        })}
      </div>

      {/* hele-dag-rij */}
      {(maxAllDay > 0 || holidays.some((h) => days.includes(h.date))) && (
        <div className="grid max-h-28 shrink-0 overflow-y-auto border-b border-line py-1 [scrollbar-gutter:stable] [scrollbar-width:thin]" style={{ gridTemplateColumns: columns }}>
          <div className="pt-1 pr-1 text-right text-[10.5px] text-subtle">hele dag</div>
          {days.map((d, i) => {
            const hol = holidays.filter((h) => h.date === d);
            return (
              <div key={d} className="min-w-0 space-y-0.5 px-0.5" onDoubleClick={() => onCreate(d, d, true)}>
                {hol.map((h) => (
                  <div key={h.name} className={cn('truncate rounded-md px-1.5 py-0.5 text-[11.5px] font-medium', h.official ? 'bg-success/15 text-success' : 'bg-sunken text-muted')} title={h.name}>
                    {h.name}
                  </div>
                ))}
                {allDayEvents[i]!.slice(0, 3).map((e) => (
                  <EventChip key={e.key} event={e} color={colorOf(e)} compact onClick={() => onOpen(e)} />
                ))}
                {allDayEvents[i]!.length > 3 && (
                  <button onClick={() => onDayClick(d)} className="px-1 text-[11px] font-medium text-muted">
                    +{allDayEvents[i]!.length - 3} meer
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* uren */}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable] [scrollbar-width:thin]">
        <div className="relative grid" style={{ gridTemplateColumns: columns, height: HOUR * 24 }}>
          <div className="relative">
            {Array.from({ length: 23 }, (_, h) => (
              <span key={h} className="absolute right-1.5 -translate-y-1/2 text-[10.5px] text-subtle tabular" style={{ top: (h + 1) * HOUR }}>
                {String(h + 1).padStart(2, '0')}:00
              </span>
            ))}
          </div>
          <div ref={grid} className="relative col-span-full col-start-2 grid" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
            {/* uurlijnen */}
            <div className="pointer-events-none absolute inset-0" aria-hidden>
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} className="border-t border-line" style={{ height: HOUR }}>
                  <div className="border-b border-dashed border-line/60" style={{ height: HOUR / 2 }} />
                </div>
              ))}
            </div>
            {days.map((d, col) => {
              const placed = placeDay(events, d);
              const creating = drag?.kind === 'create' && drag.originDay === col && drag.moved ? drag : null;
              return (
                <div key={d} className={cn('relative border-l border-line', d === today && 'bg-accent-soft/40')} onPointerDown={(e) => begin(e, 'create')}>
                  {placed.map((p) => {
                    const dragging = drag?.event?.key === p.event.key && drag.moved ? drag : null;
                    const top = p.top + (dragging?.kind === 'move' ? dragging.dMin : 0);
                    const bottom = p.bottom + (dragging ? dragging.dMin : 0);
                    const height = Math.max(20, ((bottom - top) / 60) * HOUR);
                    const shiftCols = dragging?.kind === 'move' ? dragging.dDay : 0;
                    return (
                      <div
                        key={p.event.key}
                        className={cn('absolute z-[1] px-px', dragging && 'z-10 opacity-90')}
                        style={{
                          top: (top / 60) * HOUR,
                          height,
                          left: `calc(${(p.column / p.columns) * 100}% + ${shiftCols * 100}%)`,
                          width: `${(1 / p.columns) * 100}%`,
                        }}
                      >
                        <EventChip
                          event={p.event}
                          color={colorOf(p.event)}
                          block
                          continuesBefore={p.continuesBefore}
                          continuesAfter={p.continuesAfter}
                          time={dragging ? `${timeOf(clamp(snap(minutesOf(p.event.start) + dragging.dMin * (dragging.kind === 'move' ? 1 : 0)), 0, 1439))}` : undefined}
                          onPointerDown={(e) => begin(e, 'move', p.event)}
                          onClick={(e) => {
                            // Klik met de muis gaat via pointerup; aanraken of toetsenbord hier.
                            if (e.detail === 0 || p.event.readOnly || (e.nativeEvent as PointerEvent).pointerType === 'touch') onOpen(p.event);
                          }}
                        />
                        {!p.event.readOnly && !p.continuesAfter && (
                          <div className="absolute inset-x-1 bottom-0 h-2 cursor-ns-resize" onPointerDown={(e) => begin(e, 'resize', p.event)} aria-hidden />
                        )}
                      </div>
                    );
                  })}
                  {creating && (
                    <div
                      className="pointer-events-none absolute inset-x-1 z-10 rounded-lg border-2 border-accent bg-accent-soft"
                      style={{ top: (Math.min(creating.originMin, creating.originMin + creating.dMin) / 60) * HOUR, height: (Math.abs(creating.dMin) / 60) * HOUR }}
                    />
                  )}
                  {d === datePart(now) && (
                    <div className="pointer-events-none absolute inset-x-0 z-[2] flex items-center" style={{ top: (minutesOf(now) / 60) * HOUR }} aria-hidden>
                      <span className="-ml-1 size-2 rounded-full bg-danger" />
                      <span className="h-0.5 flex-1 bg-danger" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

