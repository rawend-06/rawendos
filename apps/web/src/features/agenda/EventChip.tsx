import { MapPin, Repeat } from 'lucide-react';
import type { MouseEvent, PointerEvent } from 'react';
import { timePart, type AgendaEvent, type ColorName } from '@rawendos/shared';
import { cn } from '@/lib/cn';
import { chipClass, colorVar } from '@/features/personal/colors';

export type ColorOf = (e: AgendaEvent) => ColorName;

/** Eén afspraak als blokje (tijdrooster) of als regeltje (maand, hele dag). */
export function EventChip({
  event,
  color,
  block,
  compact,
  continuesBefore,
  continuesAfter,
  time,
  onClick,
  onPointerDown,
}: {
  event: AgendaEvent;
  color: ColorName;
  block?: boolean;
  compact?: boolean;
  continuesBefore?: boolean;
  continuesAfter?: boolean;
  /** Tijd tonen tijdens het slepen. */
  time?: string;
  onClick?: (e: MouseEvent) => void;
  onPointerDown?: (e: PointerEvent) => void;
}) {
  const cancelled = event.status === 'cancelled';
  const tentative = event.status === 'tentative';
  const startTime = time ?? (event.allDay ? '' : timePart(event.start));
  const label = `${event.title}${event.allDay ? '' : `, ${timePart(event.start)} tot ${timePart(event.end)}`}${event.location ? `, ${event.location}` : ''}`;

  return (
    <button
      type="button"
      onClick={onClick}
      onPointerDown={onPointerDown}
      aria-label={label}
      title={label}
      style={colorVar(color)}
      className={cn(
        'group/ev w-full min-w-0 overflow-hidden text-left transition-[filter,box-shadow] hover:brightness-[1.04] focus-visible:outline-2 focus-visible:outline-accent',
        chipClass,
        block ? 'h-full rounded-lg px-1.5 py-1 text-[12px] leading-tight' : 'flex h-[22px] items-center gap-1 rounded-md px-1.5 text-[11.5px]',
        block && !event.readOnly && 'cursor-grab active:cursor-grabbing',
        continuesBefore && 'rounded-t-none',
        continuesAfter && 'rounded-b-none',
        tentative && 'bg-[repeating-linear-gradient(135deg,color-mix(in_oklab,var(--c)_16%,var(--surface-solid))_0_6px,color-mix(in_oklab,var(--c)_8%,var(--surface-solid))_6px_12px)]',
        !event.busy && 'border-dashed bg-[color-mix(in_oklab,var(--c)_8%,var(--surface-solid))]',
        cancelled && 'opacity-55',
        event.kind === 'shift' && 'font-semibold',
      )}
    >
      {block ? (
        <>
          <span className={cn('block truncate font-semibold', cancelled && 'line-through')}>{event.title}</span>
          <span className="block truncate text-[11px] text-muted tabular">
            {startTime}
            {!continuesAfter && !event.allDay && ` – ${timePart(event.end)}`}
          </span>
          {event.location && !compact && (
            <span className="mt-0.5 flex items-center gap-0.5 truncate text-[11px] text-muted">
              <MapPin className="size-3 shrink-0" />
              <span className="truncate">{event.location}</span>
            </span>
          )}
        </>
      ) : (
        <>
          {startTime && <span className="shrink-0 text-muted tabular">{startTime}</span>}
          <span className={cn('min-w-0 flex-1 truncate font-medium', cancelled && 'line-through')}>{event.title}</span>
          {event.recurring && !compact && <Repeat className="size-3 shrink-0 text-subtle" aria-hidden />}
        </>
      )}
    </button>
  );
}
