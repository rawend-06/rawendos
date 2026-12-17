import { Hourglass, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { addDays, nowLocal, todayLocal, toMs, type ColorName, type Countdown } from '@rawendos/shared';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { inputClass } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { colorHex, colorVar } from '@/features/personal/colors';
import { daysUntil, fullDate } from '@/features/personal/format';
import { useCountdownActions, useCountdowns } from '@/features/personal/queries';
import { ColorPicker, EmptyState, Label, SwitchRow } from '@/features/personal/ui';
import { undoable } from '@/features/personal/undo';

const EMOJIS = ['🎉', '🎂', '✈️', '🏖️', '🎄', '💍', '🎓', '⚽', '🎵', '🏠', '❤️', '📅'];

/** "nog 12 dagen", "morgen", "vandaag", of uren als het vandaag met een uur is. */
export function countdownText(c: Countdown, now = nowLocal()): { big: string; unit: string; past: boolean } {
  const n = daysUntil(c.date, now.slice(0, 10));
  if (n === 0 && c.time) {
    const mins = Math.round((toMs(`${c.date}T${c.time}`) - toMs(now)) / 60_000);
    if (mins > 0) return mins >= 60 ? { big: String(Math.floor(mins / 60)), unit: Math.floor(mins / 60) === 1 ? 'uur' : 'uur', past: false } : { big: String(mins), unit: 'min', past: false };
  }
  if (n === 0) return { big: 'Vandaag', unit: '', past: false };
  if (n < 0) return { big: String(-n), unit: -n === 1 ? 'dag geleden' : 'dagen geleden', past: true };
  if (n === 1) return { big: '1', unit: 'dag', past: false };
  return { big: String(n), unit: 'dagen', past: false };
}

export function CountdownTile({ c, onClick, small }: { c: Countdown; onClick?: () => void; small?: boolean }) {
  const t = countdownText(c);
  return (
    <button
      onClick={onClick}
      style={{ ...colorVar(c.color), background: `linear-gradient(140deg, color-mix(in oklab, ${colorHex[c.color]} 26%, var(--surface-solid)), color-mix(in oklab, ${colorHex[c.color]} 8%, var(--surface-solid)))` }}
      className={cn('flex w-full flex-col rounded-2xl border border-[color-mix(in_oklab,var(--c)_30%,transparent)] text-left transition-transform hover:-translate-y-0.5', small ? 'gap-0.5 p-3' : 'gap-1 p-4', t.past && 'opacity-60')}
    >
      <span className="flex items-center gap-2">
        {c.emoji && <span className={small ? 'text-[18px]' : 'text-[22px]'}>{c.emoji}</span>}
        <span className={cn('min-w-0 flex-1 truncate font-semibold', small ? 'text-[13.5px]' : 'text-[15px]')}>{c.title}</span>
      </span>
      <span className="flex items-baseline gap-1.5">
        <span className={cn('font-bold tracking-[-0.03em] tabular', small ? 'text-[26px]' : 'text-[38px]')}>{t.big}</span>
        <span className="text-[13px] font-medium text-muted">{t.unit}</span>
      </span>
      <span className="truncate text-[12px] text-muted">
        {fullDate(c.date)}
        {c.time && ` · ${c.time}`}
      </span>
    </button>
  );
}

interface Draft {
  id?: string;
  title: string;
  date: string;
  time: string;
  emoji: string;
  color: ColorName;
  showOnDashboard: boolean;
}

export function CountdownDialog({ draft, onClose }: { draft: Draft | null; onClose: () => void }) {
  const [d, setD] = useState<Draft | null>(draft);
  const actions = useCountdownActions();
  useEffect(() => setD(draft), [draft]);
  if (!d) return <Dialog open={false} onOpenChange={onClose} title="" children={null} />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body = { title: d.title.trim(), date: d.date, time: d.time || null, emoji: d.emoji, color: d.color, showOnDashboard: d.showOnDashboard };
    const fail = (err: unknown) => toast.error(errorMessage(err));
    if (d.id) actions.update.mutate({ id: d.id, patch: body }, { onSuccess: onClose, onError: fail });
    else actions.create.mutate(body, { onSuccess: (c) => (onClose(), undoable(`Aftellen naar "${c.title}" gestart.`, () => actions.remove.mutateAsync(c.id))), onError: fail });
  };
  const remove = () => {
    if (!d.id) return;
    const id = d.id;
    actions.remove.mutate(id, { onSuccess: () => (onClose(), undoable(`"${d.title}" verwijderd.`, () => actions.restore(id))) });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={d.id ? 'Aftellen wijzigen' : 'Nieuw aftellen'}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <Label htmlFor="cd-title">Waarnaar tel je af?</Label>
          <input id="cd-title" autoFocus={!d.id} required maxLength={100} value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} placeholder="bv. Vakantie Spanje" className={inputClass} />
        </div>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <div>
            <Label htmlFor="cd-date">Datum</Label>
            <input id="cd-date" type="date" required value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} className={cn(inputClass, 'px-2.5')} />
          </div>
          <div>
            <Label htmlFor="cd-time">Uur (mag leeg)</Label>
            <input id="cd-time" type="time" value={d.time} onChange={(e) => setD({ ...d, time: e.target.value })} className={cn(inputClass, 'w-28 px-2.5')} />
          </div>
        </div>
        <div>
          <Label>Icoon</Label>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setD({ ...d, emoji: '' })} className={cn('grid size-9 place-items-center rounded-xl text-[12px] text-subtle', !d.emoji ? 'bg-accent-soft ring-2 ring-accent' : 'bg-sunken')}>
              geen
            </button>
            {EMOJIS.map((e) => (
              <button type="button" key={e} onClick={() => setD({ ...d, emoji: e })} className={cn('grid size-9 place-items-center rounded-xl text-[18px]', d.emoji === e ? 'bg-accent-soft ring-2 ring-accent' : 'bg-sunken hover:bg-surface-2')} aria-label={`Icoon ${e}`}>
                {e}
              </button>
            ))}
          </div>
        </div>
        <ColorPicker value={d.color} onChange={(c) => c && setD({ ...d, color: c })} />
        <SwitchRow label="Tonen op het Overzicht" checked={d.showOnDashboard} onChange={(v) => setD({ ...d, showOnDashboard: v })} />
        <div className="flex gap-2 pt-1">
          {d.id && (
            <Button variant="ghost" icon={<Trash2 className="size-4 text-danger" />} onClick={remove}>
              Verwijderen
            </Button>
          )}
          <span className="flex-1" />
          <Button type="submit" variant="primary" disabled={!d.title.trim() || !d.date} loading={actions.create.isPending || actions.update.isPending}>
            Bewaren
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export const newCountdownDraft = (): Draft => ({ title: '', date: addDays(todayLocal(), 30), time: '', emoji: '🎉', color: 'blue', showOnDashboard: true });
export const countdownDraftOf = (c: Countdown): Draft => ({ id: c.id, title: c.title, date: c.date, time: c.time ?? '', emoji: c.emoji, color: c.color, showOnDashboard: c.showOnDashboard });

export function CountdownsPage() {
  const { data = [], isLoading } = useCountdowns();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);

  const today = todayLocal();
  const coming = data.filter((c) => c.date >= today).sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));
  const past = data.filter((c) => c.date < today).sort((a, b) => b.date.localeCompare(a.date));

  return (
    <>
      <PageHeader
        eyebrow="Aftellen"
        title="Aftellen"
        description="Hoeveel nachtjes slapen nog? Op de dag zelf krijg je een melding."
        actions={
          <Button variant="primary" size="sm" icon={<Plus className="size-4" />} onClick={() => setDraft(newCountdownDraft())}>
            Nieuw
          </Button>
        }
      />
      <Card className="min-h-0 flex-1">
        <CardBody className="pt-4">
          {isLoading ? null : data.length === 0 ? (
            <EmptyState icon={<Hourglass />} title="Nog niets om naar af te tellen">
              Een verjaardag, vakantie of concert? Tik op Nieuw.
            </EmptyState>
          ) : (
            <div className="space-y-6">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {coming.map((c) => (
                  <CountdownTile key={c.id} c={c} onClick={() => setDraft(countdownDraftOf(c))} />
                ))}
              </div>
              {past.length > 0 && (
                <div>
                  <p className="mb-2 text-[13px] font-semibold text-muted">Voorbij</p>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                    {past.map((c) => (
                      <CountdownTile key={c.id} c={c} small onClick={() => setDraft(countdownDraftOf(c))} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </CardBody>
      </Card>
      <CountdownDialog draft={draft} onClose={() => setDraft(null)} />
    </>
  );
}
