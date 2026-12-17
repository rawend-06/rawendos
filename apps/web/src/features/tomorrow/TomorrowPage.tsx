import { Backpack, Bell, CalendarDays, Car, ListChecks, MapPin, MoonStar, Printer, Settings2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { addDays, defaultTomorrowSettings, timePart, todayLocal, type AgendaEvent, type CheckItem, type ColorName } from '@rawendos/shared';
import { Deck } from '@/components/layout/Deck';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Segmented } from '@/components/ui/Segmented';
import { toast } from '@/components/ui/Toaster';
import { usePref } from '@/features/admin/queries';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { colorVar } from '@/features/personal/colors';
import { fullDate, minutesLabel } from '@/features/personal/format';
import { esc, printHtml } from '@/features/personal/print';
import { useCalendars, useDay, useDayItems, useEventActions, useTasks } from '@/features/personal/queries';
import { CheckItems, EmptyState, Label, Select, SwitchRow } from '@/features/personal/ui';
import { TaskRow } from '@/features/tasks/TasksPage';
import { TaskDialog } from '@/features/tasks/TaskDialog';

export function TomorrowSettingsForm() {
  const { value: s, set } = usePref('tomorrow.settings', defaultTomorrowSettings);
  return (
    <div className="space-y-4">
      <SwitchRow label="Avondmelding" hint="Een melding met wat er morgen op je wacht (alleen als er iets is)." checked={s.notify} onChange={(notify) => set({ ...s, notify })} />
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="tm-time">Om</Label>
          <input id="tm-time" type="time" value={s.time} disabled={!s.notify} onChange={(e) => e.target.value && set({ ...s, time: e.target.value })} className="h-11 w-full rounded-[14px] border border-line bg-sunken px-3 text-[15px]" />
        </div>
        <Select label="Extra marge bij vertrekken" value={s.leaveBuffer} onChange={(e) => set({ ...s, leaveBuffer: Number(e.target.value) })}>
          {[0, 5, 10, 15, 20, 30, 45, 60].map((m) => (
            <option key={m} value={m}>
              {m ? minutesLabel(m) : 'Geen'}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}

export function TomorrowPage() {
  const today = todayLocal();
  const [which, setWhich] = useState<'today' | 'tomorrow'>(() => (new Date().getHours() < 4 ? 'today' : 'tomorrow'));
  const date = which === 'today' ? today : addDays(today, 1);
  const { data } = useDay(date);
  const setItems = useDayItems(date);
  const tasks = useTasks();
  const calendars = useCalendars();
  const eventActions = useEventActions();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [openTask, setOpenTask] = useState<string | null>(null);

  const colorOf = (e: AgendaEvent): ColorName => e.color ?? (calendars.data?.find((c) => c.id === e.calendarId)?.color as ColorName) ?? 'blue';
  const events = data?.events ?? [];
  const dayTasks = data?.tasks ?? [];
  const allTasks = tasks.data?.tasks ?? [];
  const withBring = events.filter((e) => e.bring.length > 0);
  const items = data?.items ?? [];
  const totalBring = items.length + withBring.reduce((n, e) => n + e.bring.length, 0);
  const doneBring = items.filter((i) => i.done).length + withBring.reduce((n, e) => n + e.bring.filter((b) => b.done).length, 0);

  /** Meeneemlijst van een afspraak bijwerken (bij herhaling: alleen deze keer). */
  const setBring = (e: AgendaEvent, bring: CheckItem[]) =>
    eventActions.update.mutate({ id: e.id, patch: { bring, scope: e.recurring ? 'this' : 'all', occurrence: e.occurrence } }, { onError: (err) => toast.error(errorMessage(err)) });

  const print = () => {
    if (!data) return;
    const row = (time: string, text: string) => `<div class="row"><span class="time">${esc(time)}</span>${text}</div>`;
    const box = (t: string, done: boolean) => `<div><span class="box">${done ? '✓' : ''}</span>${esc(t)}</div>`;
    const html = [
      `<h1>${esc(fullDate(date).replace(/^./, (c) => c.toUpperCase()))}</h1>`,
      data.leave ? `<p class="muted">Vertrek om <b>${timePart(data.leave.at)}</b> voor ${esc(data.leave.title)}${data.leave.location ? ` (${esc(data.leave.location)})` : ''}</p>` : '',
      events.length ? `<h2>Afspraken</h2>${events.map((e) => row(e.allDay ? 'Hele dag' : `${timePart(e.start)} – ${timePart(e.end)}`, `<b>${esc(e.title)}</b>${e.location ? ` · ${esc(e.location)}` : ''}`)).join('')}` : '',
      dayTasks.length ? `<h2>Taken</h2>${dayTasks.map((t) => box(t.title + (t.dueTime ? ` (${t.dueTime})` : ''), !!t.doneAt)).join('')}` : '',
      totalBring ? `<h2>Meenemen</h2>${[...items, ...withBring.flatMap((e) => e.bring)].map((i) => box(i.text, i.done)).join('')}` : '',
    ].join('');
    printHtml(`Klaarleggen ${date}`, html);
  };

  return (
    <>
      <PageHeader
        eyebrow="Klaarleggen"
        title={<span className="first-letter:uppercase">{fullDate(date)}</span>}
        actions={
          <>
            <Segmented label="Dag" small value={which} onChange={setWhich} options={[{ id: 'today', label: 'Vandaag' }, { id: 'tomorrow', label: 'Morgen' }]} />
            <Button size="icon" variant="ghost" className="size-9" aria-label="Afdrukken" title="Afdrukken" onClick={print} icon={<Printer className="size-[18px]" />} />
            <Button size="icon" variant="ghost" className="size-9" aria-label="Instellingen" title="Avondmelding en marge" onClick={() => setSettingsOpen(true)} icon={<Settings2 className="size-[18px]" />} />
          </>
        }
      />
      <Deck className="grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)]" labels={['Afspraken', 'Taken', 'Meenemen']}>
        <Card className="h-full">
          <CardHeader icon={<CalendarDays />} tone="blue" title="Afspraken" description={events.length ? `${events.length} ${events.length === 1 ? 'afspraak' : 'afspraken'}` : 'Niets gepland'} action={<Link to="/agenda" search={{ date }} className="text-[12.5px] font-medium text-accent">In agenda</Link>} />
          <CardBody className="space-y-3">
            {data?.leave && (
              <div className="flex items-center gap-3 rounded-2xl bg-[linear-gradient(135deg,var(--accent),var(--accent-2))] p-4 text-white shadow-[0_14px_30px_-16px_var(--accent)]">
                <Car className="size-7 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[13px] text-white/80">Vertrek om</p>
                  <p className="text-[28px] leading-none font-bold tabular">{timePart(data.leave.at)}</p>
                  <p className="mt-1 truncate text-[13px] text-white/85">
                    voor {data.leave.title}
                    {data.leave.location && ` · ${data.leave.location}`}
                  </p>
                </div>
              </div>
            )}
            {events.length === 0 ? (
              <EmptyState icon={<MoonStar />} title="Een rustige dag">
                Er staat niets in je agenda.
              </EmptyState>
            ) : (
              <div className="space-y-1.5">
                {events.map((e) => (
                  <div key={e.key} className="flex gap-3 rounded-xl px-2 py-2" style={colorVar(colorOf(e))}>
                    <span className="w-14 shrink-0 pt-0.5 text-[13px] font-semibold tabular">{e.allDay ? 'Dag' : timePart(e.start)}</span>
                    <span className="w-1 shrink-0 rounded-full bg-[var(--c)]" />
                    <div className="min-w-0 flex-1">
                      <p className={cn('truncate text-[14.5px] font-medium', e.status === 'cancelled' && 'line-through opacity-60')}>{e.title}</p>
                      <p className="flex flex-wrap gap-x-3 text-[12.5px] text-muted">
                        {!e.allDay && <span>tot {timePart(e.end)}</span>}
                        {e.location && (
                          <span className="inline-flex min-w-0 items-center gap-1">
                            <MapPin className="size-3 shrink-0" />
                            <span className="truncate">{e.location}</span>
                          </span>
                        )}
                        {e.travelMinutes ? <span>{minutesLabel(e.travelMinutes)} onderweg</span> : null}
                        {e.reminders.length > 0 && <Bell className="size-3" aria-label="Herinnering" />}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardBody>
        </Card>

        <Card className="h-full">
          <CardHeader icon={<ListChecks />} tone="green" title="Taken" description={dayTasks.length ? `${dayTasks.filter((t) => t.doneAt).length} van ${dayTasks.length} gedaan` : 'Geen taken'} action={<Link to="/taken" className="text-[12.5px] font-medium text-accent">Alle taken</Link>} />
          <CardBody>
            {dayTasks.length === 0 ? (
              <EmptyState icon={<ListChecks />} title="Niets te doen">
                Taken met deze datum komen hier.
              </EmptyState>
            ) : (
              <div className="space-y-0.5">
                {dayTasks.map((t) => (
                  <TaskRow key={t.id} task={allTasks.find((x) => x.id === t.id) ?? t} subtasks={allTasks.filter((x) => x.parentId === t.id)} onOpen={() => setOpenTask(t.id)} />
                ))}
              </div>
            )}
          </CardBody>
        </Card>

        <Card className="h-full">
          <CardHeader icon={<Backpack />} tone="amber" title="Meenemen" description={totalBring ? `${doneBring} van ${totalBring} klaar` : 'Vul je lijstje aan'} />
          <CardBody className="space-y-4">
            {totalBring > 0 && (
              <div className="h-1.5 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={totalBring} aria-valuenow={doneBring} aria-label="Klaargelegd">
                <div className="h-full rounded-full bg-success transition-[width] duration-500" style={{ width: `${(doneBring / totalBring) * 100}%` }} />
              </div>
            )}
            <div>
              <p className="mb-1 px-1.5 text-[12.5px] font-medium text-subtle">Algemeen</p>
              <CheckItems items={items} onChange={(v) => setItems.mutate(v, { onError: (err) => toast.error(errorMessage(err)) })} placeholder="bv. sleutels, lunch, gsm-lader…" />
            </div>
            {withBring.map((e) => (
              <div key={e.key}>
                <p className="mb-1 truncate px-1.5 text-[12.5px] font-medium text-subtle">Voor {e.title}</p>
                <CheckItems items={e.bring} onChange={(v) => setBring(e, v)} placeholder="Nog iets…" />
              </div>
            ))}
          </CardBody>
        </Card>
      </Deck>

      <TaskDialog task={allTasks.find((t) => t.id === openTask) ?? null} subtasks={allTasks.filter((x) => x.parentId === openTask)} lists={tasks.data?.lists ?? []} onClose={() => setOpenTask(null)} />
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen} title="Klaarleggen" description="Avondmelding en wanneer je moet vertrekken.">
        <TomorrowSettingsForm />
      </Dialog>
    </>
  );
}
