import { Copy, ExternalLink, MapPin, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  addDays,
  addMinutes,
  datePart,
  diffDays,
  diffMinutes,
  eventStatuses,
  eventStatusLabels,
  timePart,
  type AgendaEvent,
  type Calendar,
  type CheckItem,
  type ColorName,
  type EditScope,
  type EventInput,
  type EventStatus,
} from '@rawendos/shared';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { inputClass } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { colorVar } from '@/features/personal/colors';
import { minutesLabel, reminderLabel } from '@/features/personal/format';
import { useEventActions, useGeocode } from '@/features/personal/queries';
import { CheckItems, ChipsInput, ColorPicker, Label, Select, SwitchRow, TextArea } from '@/features/personal/ui';
import { undoable } from '@/features/personal/undo';
import { buildRule, presetLabel, readRule, type RepeatPreset, type RepeatState } from './rrule';
import { askScope } from './scope';

export type EventDraft = Partial<EventInput> & { start: string; end: string; allDay: boolean };

const REMINDERS = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080];
const TRAVEL = [5, 10, 15, 20, 30, 45, 60, 90, 120];
const PRESETS: RepeatPreset[] = ['none', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly', 'yearly'];

interface Form {
  calendarId: number;
  title: string;
  allDay: boolean;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  location: string;
  travelMinutes: number | null;
  reminders: number[];
  bring: CheckItem[];
  notes: string;
  url: string;
  attendees: string[];
  labels: string[];
  color: ColorName | null;
  status: EventStatus;
  busy: boolean;
  repeat: RepeatState;
}

function toForm(e: EventDraft, calendarId: number): Form {
  return {
    calendarId: e.calendarId ?? calendarId,
    title: e.title ?? '',
    allDay: e.allDay,
    startDate: datePart(e.start),
    startTime: e.allDay ? '09:00' : timePart(e.start),
    endDate: datePart(e.end),
    endTime: e.allDay ? '10:00' : timePart(e.end),
    location: e.location ?? '',
    travelMinutes: e.travelMinutes ?? null,
    reminders: e.reminders ?? (e.allDay ? [] : [15]),
    bring: e.bring ?? [],
    notes: e.notes ?? '',
    url: e.url ?? '',
    attendees: e.attendees ?? [],
    labels: e.labels ?? [],
    color: e.color ?? null,
    status: e.status ?? 'confirmed',
    busy: e.busy ?? true,
    repeat: readRule(e.rrule ?? null),
  };
}

function fromForm(f: Form, kind: EventInput['kind']): EventInput {
  const start = f.allDay ? f.startDate : `${f.startDate}T${f.startTime}`;
  const end = f.allDay ? f.endDate : `${f.endDate}T${f.endTime}`;
  return {
    calendarId: f.calendarId,
    title: f.title.trim(),
    allDay: f.allDay,
    start,
    end,
    location: f.location.trim(),
    travelMinutes: f.travelMinutes,
    reminders: [...f.reminders].sort((a, b) => a - b),
    bring: f.bring,
    notes: f.notes,
    url: f.url.trim(),
    attendees: f.attendees,
    labels: f.labels,
    color: f.color,
    status: f.status,
    busy: f.busy,
    rrule: buildRule(f.repeat, f.startDate, f.allDay, f.startTime),
    kind,
  };
}

/** Kaartje van OpenStreetMap, pas geladen als je erom vraagt. */
function MapPreview({ query }: { query: string }) {
  const { data, isFetching } = useGeocode(query);
  const place = data?.place;
  if (isFetching && !place) return <p className="text-[12.5px] text-subtle">Plaats zoeken…</p>;
  if (!place) return <p className="text-[12.5px] text-subtle">Deze plaats vind ik niet op de kaart.</p>;
  const d = 0.008;
  const src = `https://www.openstreetmap.org/export/embed.html?bbox=${place.lon - d * 1.6},${place.lat - d},${place.lon + d * 1.6},${place.lat + d}&layer=mapnik&marker=${place.lat},${place.lon}`;
  return (
    <div className="overflow-hidden rounded-2xl border border-line">
      <iframe title={`Kaart van ${place.label}`} src={src} className="h-44 w-full" loading="lazy" referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin" />
      <div className="flex items-center gap-2 px-3 py-2 text-[12.5px] text-muted">
        <span className="min-w-0 flex-1 truncate">{place.label}</span>
        <a className="inline-flex shrink-0 items-center gap-1 font-medium text-accent" href={`https://www.openstreetmap.org/directions?to=${place.lat},${place.lon}`} target="_blank" rel="noreferrer">
          Route <ExternalLink className="size-3" />
        </a>
      </div>
    </div>
  );
}

export function EventDialog({
  open,
  onClose,
  event,
  draft,
  calendars,
  defaultCalendarId,
}: {
  open: boolean;
  onClose: () => void;
  /** Bestaande afspraak (keer) die je wijzigt. */
  event: AgendaEvent | null;
  /** Nieuwe afspraak: voorgestelde waarden. */
  draft: EventDraft | null;
  calendars: Calendar[];
  defaultCalendarId: number;
}) {
  const own = calendars.filter((c) => c.kind === 'local');
  const source = event ?? draft;
  const [form, setForm] = useState<Form | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const actions = useEventActions();
  const readOnly = !!event?.readOnly;

  useEffect(() => {
    if (!open || !source) return;
    setForm(toForm(source, own.some((c) => c.id === defaultCalendarId) ? defaultCalendarId : (own[0]?.id ?? defaultCalendarId)));
    setShowMap(false);
    setError(null);
    // Meer velden openklappen als ze al iets bevatten.
    setMore(!!(source.notes || source.url || source.attendees?.length || source.labels?.length || source.bring?.length || source.travelMinutes || (source.status && source.status !== 'confirmed') || source.busy === false));
  }, [open, source]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => (f ? { ...f, [key]: value } : f));

  /** Begin verschuiven = einde mee laten schuiven (zelfde duur). */
  const setStart = (date: string, time: string) =>
    setForm((f) => {
      if (!f) return f;
      if (f.allDay) {
        const len = diffDays(f.startDate, f.endDate);
        return { ...f, startDate: date, endDate: addDays(date, Math.max(0, len)) };
      }
      const len = Math.max(5, diffMinutes(`${f.startDate}T${f.startTime}`, `${f.endDate}T${f.endTime}`));
      const end = addMinutes(`${date}T${time}`, len);
      return { ...f, startDate: date, startTime: time, endDate: datePart(end), endTime: timePart(end) };
    });

  const calendarColor = useMemo(() => calendars.find((c) => c.id === form?.calendarId)?.color ?? 'blue', [calendars, form?.calendarId]);

  if (!form) return null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (readOnly) return onClose();
    setError(null);
    if (!form.title.trim()) return setError('Geef de afspraak een titel.');
    const input = fromForm(form, event?.kind ?? draft?.kind ?? 'event');
    if (input.allDay ? input.end < input.start : input.end <= input.start) return setError('Het einde moet na het begin liggen.');
    try {
      if (!event) {
        const created = await actions.create.mutateAsync(input);
        undoable(`"${created.title}" staat in je agenda.`, () => actions.remove.mutateAsync({ id: created.id, scope: 'all', occurrence: null }));
      } else {
        let scope: EditScope = 'all';
        if (event.recurring) {
          const picked = await askScope('Wat wil je aanpassen?');
          if (!picked) return;
          scope = picked;
        }
        // Bij "alleen deze keer" geen herhaling meesturen.
        const patch = scope === 'this' ? { ...input, rrule: undefined } : input;
        await actions.update.mutateAsync({ id: event.id, patch: { ...patch, scope, occurrence: event.occurrence } });
        toast.success('Afspraak bewaard.');
      }
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const remove = async () => {
    if (!event) return;
    let scope: EditScope = 'all';
    if (event.recurring) {
      const picked = await askScope('Wat wil je verwijderen?');
      if (!picked) return;
      scope = picked;
    }
    try {
      const { undo } = await actions.remove.mutateAsync({ id: event.id, scope, occurrence: event.occurrence });
      onClose();
      if (undo) undoable(`"${event.title}" verwijderd.`, () => actions.restore(undo));
      else toast.success(scope === 'this' ? 'Deze keer is verwijderd.' : 'Verwijderd.');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const copy = async () => {
    if (!event) return;
    try {
      const input = fromForm(form, event.kind);
      const created = await actions.create.mutateAsync({ ...input, title: `${input.title} (kopie)`, rrule: null, calendarId: own.some((c) => c.id === input.calendarId) ? input.calendarId : (own[0]?.id ?? input.calendarId) });
      onClose();
      undoable('Kopie gemaakt.', () => actions.remove.mutateAsync({ id: created.id, scope: 'all', occurrence: null }));
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const dateInput = cn(inputClass, 'min-w-0 px-2.5 [color-scheme:light] dark:[color-scheme:dark]');

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title={readOnly ? event!.title : event ? 'Afspraak wijzigen' : 'Nieuwe afspraak'} description={readOnly ? 'Uit een abonnement: alleen bekijken.' : undefined} className="sm:w-[min(94vw,36rem)]">
      <form onSubmit={submit} className="space-y-4">
        <fieldset disabled={readOnly} className="space-y-4">
          <input autoFocus={!event} value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Titel" aria-label="Titel" maxLength={200} className={cn(inputClass, 'h-12 text-[17px] font-semibold')} />

          <div className="glass-inset space-y-3 rounded-2xl p-3">
            <SwitchRow label="Hele dag" checked={form.allDay} onChange={(v) => set('allDay', v)} />
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <input type="date" aria-label="Begindatum" required value={form.startDate} onChange={(e) => e.target.value && setStart(e.target.value, form.startTime)} className={dateInput} />
              {!form.allDay && <input type="time" aria-label="Beginuur" required value={form.startTime} onChange={(e) => e.target.value && setStart(form.startDate, e.target.value)} className={cn(dateInput, 'w-28')} />}
              <input type="date" aria-label="Einddatum" required min={form.startDate} value={form.endDate} onChange={(e) => e.target.value && set('endDate', e.target.value)} className={dateInput} />
              {!form.allDay && <input type="time" aria-label="Einduur" required value={form.endTime} onChange={(e) => e.target.value && set('endTime', e.target.value)} className={cn(dateInput, 'w-28')} />}
            </div>
            <Select
              aria-label="Herhalen"
              value={form.repeat.preset}
              onChange={(e) => set('repeat', { ...form.repeat, preset: e.target.value as RepeatPreset })}
            >
              {[...PRESETS, ...(form.repeat.preset === 'custom' ? (['custom'] as const) : [])].map((p) => (
                <option key={p} value={p}>
                  {presetLabel(p, form.startDate)}
                </option>
              ))}
            </Select>
            {form.repeat.preset !== 'none' && (
              <div className="grid grid-cols-[1fr_1fr] gap-2">
                <Select
                  aria-label="Herhalen tot"
                  value={form.repeat.end.kind}
                  onChange={(e) => {
                    const kind = e.target.value as 'never' | 'until' | 'count';
                    set('repeat', { ...form.repeat, end: kind === 'until' ? { kind, date: addDays(form.startDate, 90) } : kind === 'count' ? { kind, count: 10 } : { kind } });
                  }}
                >
                  <option value="never">Altijd</option>
                  <option value="until">Tot een datum</option>
                  <option value="count">Aantal keer</option>
                </Select>
                {form.repeat.end.kind === 'until' && (
                  <input type="date" aria-label="Laatste dag" min={form.startDate} value={form.repeat.end.date} onChange={(e) => e.target.value && set('repeat', { ...form.repeat, end: { kind: 'until', date: e.target.value } })} className={dateInput} />
                )}
                {form.repeat.end.kind === 'count' && (
                  <input type="number" aria-label="Aantal keer" min={1} max={999} value={form.repeat.end.count} onChange={(e) => set('repeat', { ...form.repeat, end: { kind: 'count', count: Number(e.target.value) || 1 } })} className={inputClass} />
                )}
              </div>
            )}
          </div>

          <div>
            <Label htmlFor="ev-loc">Locatie</Label>
            <div className="flex gap-2">
              <input id="ev-loc" value={form.location} onChange={(e) => set('location', e.target.value)} placeholder="Adres of plaats" maxLength={300} className={inputClass} />
              <Button size="icon" variant={showMap ? 'primary' : 'secondary'} disabled={form.location.trim().length < 3} onClick={() => setShowMap((v) => !v)} aria-label="Kaart tonen" icon={<MapPin className="size-4" />} />
            </div>
            {showMap && form.location.trim().length >= 3 && (
              <div className="mt-2">
                <MapPreview query={form.location.trim()} />
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Agenda" value={form.calendarId} onChange={(e) => set('calendarId', Number(e.target.value))} disabled={readOnly}>
              {(readOnly ? calendars : own).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <div>
              <Label>Herinneringen</Label>
              <div className="flex flex-wrap gap-1.5">
                {form.reminders.map((m) => (
                  <button key={m} type="button" onClick={() => set('reminders', form.reminders.filter((x) => x !== m))} className="h-8 rounded-full bg-accent-soft px-3 text-[12.5px] font-medium text-accent" title="Weghalen">
                    {reminderLabel(m)} ×
                  </button>
                ))}
                {form.reminders.length < 5 && (
                  <select aria-label="Herinnering toevoegen" value="" onChange={(e) => e.target.value && set('reminders', [...new Set([...form.reminders, Number(e.target.value)])])} className="h-8 rounded-full border border-dashed border-line-strong bg-transparent px-2 text-[12.5px] text-muted">
                    <option value="">+ Toevoegen</option>
                    {REMINDERS.filter((m) => !form.reminders.includes(m)).map((m) => (
                      <option key={m} value={m}>
                        {reminderLabel(m)}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          </div>

          {!more ? (
            <button type="button" onClick={() => setMore(true)} className="text-[13px] font-medium text-accent">
              Meer: meeneemlijst, reistijd, notities, link, met wie, labels, kleur, status…
            </button>
          ) : (
            <div className="space-y-4">
              <div>
                <Label>Meeneemlijst</Label>
                <div className="glass-inset rounded-2xl p-2">
                  <CheckItems items={form.bring} onChange={(v) => set('bring', v)} placeholder="Iets om mee te nemen…" />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Select label="Reistijd" value={form.travelMinutes ?? ''} onChange={(e) => set('travelMinutes', e.target.value ? Number(e.target.value) : null)}>
                  <option value="">Geen</option>
                  {TRAVEL.map((m) => (
                    <option key={m} value={m}>
                      {minutesLabel(m)}
                    </option>
                  ))}
                </Select>
                <Select label="Status" value={form.status} onChange={(e) => set('status', e.target.value as EventStatus)}>
                  {eventStatuses.map((s) => (
                    <option key={s} value={s}>
                      {eventStatusLabels[s]}
                    </option>
                  ))}
                </Select>
              </div>
              <SwitchRow label="Bezet" hint={form.busy ? 'Anderen zien je als bezet.' : 'Je blijft beschikbaar (vrij).'} checked={form.busy} onChange={(v) => set('busy', v)} />
              <ChipsInput label="Met wie" value={form.attendees} onChange={(v) => set('attendees', v)} placeholder="Naam en Enter" max={40} />
              <ChipsInput label="Labels" value={form.labels} onChange={(v) => set('labels', v.map((l) => l.toLowerCase().replace(/\s+/g, '-').slice(0, 30)))} placeholder="bv. werk" prefix="#" />
              <div>
                <Label htmlFor="ev-url">Link</Label>
                <input id="ev-url" type="url" value={form.url} onChange={(e) => set('url', e.target.value)} placeholder="https://…" className={inputClass} />
              </div>
              <TextArea label="Notities" value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={3} maxLength={20_000} />
              <div style={colorVar(calendarColor)}>
                <ColorPicker value={form.color} onChange={(c) => set('color', c)} allowNone label="Kleur (leeg = kleur van de agenda)" />
              </div>
            </div>
          )}
        </fieldset>

        {readOnly && event?.url && (
          <a href={event.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] font-medium text-accent">
            Link openen <ExternalLink className="size-3.5" />
          </a>
        )}

        {error && (
          <p className="text-[13px] text-danger" role="alert">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {event && !readOnly && (
            <>
              <Button variant="ghost" size="icon" onClick={remove} aria-label="Verwijderen" title="Verwijderen" icon={<Trash2 className="size-4 text-danger" />} />
              <Button variant="ghost" size="icon" onClick={copy} aria-label="Kopiëren" title="Kopiëren" icon={<Copy className="size-4" />} />
            </>
          )}
          <div className="flex-1" />
          <Button variant="ghost" onClick={onClose}>
            {readOnly ? 'Sluiten' : 'Annuleren'}
          </Button>
          {!readOnly && (
            <Button type="submit" variant="primary" loading={actions.create.isPending || actions.update.isPending}>
              Bewaren
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
