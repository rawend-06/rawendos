import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Banknote, Landmark, PiggyBank, Plus, Target, Trash2, User, Users } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { todayLocal, type ColorName, type SavingsIcon, type SavingsMove, type SavingsPot } from '@rawendos/shared';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { inputClass } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { toast } from '@/components/ui/Toaster';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { colorVar } from '@/features/personal/colors';
import { centsToInput, euro, parseEuro, relativeDay } from '@/features/personal/format';
import { useSavings, useSavingsActions } from '@/features/personal/queries';
import { ColorPicker, Label, Select } from '@/features/personal/ui';
import { undoable } from '@/features/personal/undo';

const icons: Record<SavingsIcon, { icon: ReactNode; label: string }> = {
  family: { icon: <Users />, label: 'Familie' },
  self: { icon: <User />, label: 'Mezelf' },
  cash: { icon: <Banknote />, label: 'Cash' },
  bank: { icon: <Landmark />, label: 'Bank' },
  piggy: { icon: <PiggyBank />, label: 'Spaarpot' },
  goal: { icon: <Target />, label: 'Doel' },
};

function PotIcon({ pot, size = 'size-9' }: { pot: Pick<SavingsPot, 'icon' | 'color'>; size?: string }) {
  return (
    <span style={colorVar(pot.color)} className={cn('grid shrink-0 place-items-center rounded-xl bg-[color-mix(in_oklab,var(--c)_18%,transparent)] text-[var(--c)] [&_svg]:size-[18px]', size)}>
      {icons[pot.icon]?.icon ?? <PiggyBank />}
    </span>
  );
}

function GoalBar({ pot }: { pot: SavingsPot }) {
  if (!pot.goal) return null;
  const pct = Math.max(0, Math.min(100, (pot.balance / pot.goal) * 100));
  return (
    <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-sunken" role="meter" aria-valuemin={0} aria-valuemax={pot.goal} aria-valuenow={pot.balance} aria-label={`Spaardoel ${pot.name}`} style={colorVar(pot.color)}>
      <span className="block h-full rounded-full bg-[var(--c)] transition-[width] duration-500" style={{ width: `${pct}%` }} />
    </span>
  );
}

/** Naam, icoon, kleur en doel van een potje (nieuw of bestaand). */
function PotForm({ pot, onDone }: { pot?: SavingsPot; onDone: () => void }) {
  const actions = useSavingsActions();
  const [name, setName] = useState(pot?.name ?? '');
  const [icon, setIcon] = useState<SavingsIcon>(pot?.icon ?? 'piggy');
  const [color, setColor] = useState<ColorName>(pot?.color ?? 'teal');
  const [goal, setGoal] = useState(pot?.goal ? centsToInput(pot.goal) : '');

  const save = (e: FormEvent) => {
    e.preventDefault();
    const g = goal.trim() ? parseEuro(goal) : null;
    if (goal.trim() && !g) return toast.error('Geef een geldig spaardoel, of laat het leeg.');
    if (!name.trim()) return toast.error('Geef het potje een naam.');
    actions.savePot.mutate({ id: pot?.id, name: name.trim(), icon, color, goal: g }, { onSuccess: onDone, onError: (err) => toast.error(errorMessage(err)) });
  };

  return (
    <form onSubmit={save} className="space-y-3">
      <div>
        <Label>Naam</Label>
        <input autoFocus={!pot} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="bv. Rijbewijs, vakantie" className={inputClass} />
      </div>
      <div>
        <Label>Icoon</Label>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Icoon">
          {(Object.keys(icons) as SavingsIcon[]).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={icon === k} aria-label={icons[k].label} title={icons[k].label} onClick={() => setIcon(k)} className={cn('rounded-xl p-0.5 ring-2 transition', icon === k ? 'ring-accent' : 'ring-transparent hover:ring-line-strong')}>
              <PotIcon pot={{ icon: k, color }} />
            </button>
          ))}
        </div>
      </div>
      <ColorPicker value={color} onChange={(c) => c && setColor(c)} />
      <div>
        <Label>Spaardoel (niet verplicht)</Label>
        <input inputMode="decimal" value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="bv. 1500" className={cn(inputClass, 'tabular')} />
      </div>
      <Button type="submit" variant="primary" className="w-full" loading={actions.savePot.isPending}>
        {pot ? 'Bewaren' : 'Potje maken'}
      </Button>
    </form>
  );
}

type Mode = 'in' | 'out' | 'move';

function PotDialog({ pot, pots, moves, onClose }: { pot: SavingsPot; pots: SavingsPot[]; moves: SavingsMove[]; onClose: () => void }) {
  const actions = useSavingsActions();
  const [mode, setMode] = useState<Mode>('in');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(todayLocal());
  const others = pots.filter((p) => p.id !== pot.id);
  const [to, setTo] = useState<number | null>(others[0]?.id ?? null);
  const [editing, setEditing] = useState(false);
  const fail = (err: unknown) => toast.error(errorMessage(err));
  const potName = (id: number) => pots.find((p) => p.id === id)?.name ?? 'ander potje';
  const own = moves.filter((m) => m.potId === pot.id);

  // Bij een verplaatsing: de andere helft zoeken om te tonen waarheen of vanwaar.
  const partner = (m: SavingsMove) => (m.transferId ? moves.find((x) => x.transferId === m.transferId && x.id !== m.id) : undefined);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const cents = parseEuro(amount);
    if (!cents) return toast.error('Geef een geldig bedrag, bv. 20 of 12,50.');
    if (mode === 'move' && !to) return toast.error('Kies naar welk potje.');
    const body = { potId: pot.id, amount: mode === 'out' ? -cents : cents, date, note: note.trim(), toPotId: mode === 'move' ? to : null };
    actions.addMove.mutate(body, {
      onSuccess: (created) => {
        setAmount('');
        setNote('');
        const msg = mode === 'in' ? `${euro(cents)} bij ${pot.name}.` : mode === 'out' ? `${euro(cents)} uit ${pot.name}.` : `${euro(cents)} naar ${potName(to!)}.`;
        undoable(msg, () => actions.removeMove.mutateAsync(created[0]!.id));
      },
      onError: fail,
    });
  };

  const remove = (m: SavingsMove) =>
    actions.removeMove.mutate(m.id, { onSuccess: () => undoable(m.transferId ? 'Verplaatsing verwijderd.' : 'Boeking verwijderd.', () => actions.restoreMove(m.id)), onError: fail });

  const deletePot = async () => {
    const warn = pot.balance !== 0 ? `Er zit nog ${euro(pot.balance)} in; die boekingen verdwijnen mee. ` : '';
    if (!(await ask({ title: `Potje "${pot.name}" verwijderen?`, text: `${warn}Dit kan je niet ongedaan maken.` }))) return;
    actions.removePot.mutate(pot.id, { onSuccess: () => (onClose(), toast.success(`${pot.name} verwijderd.`)), onError: fail });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={pot.name} description={pot.goal ? `${euro(pot.balance)} van ${euro(pot.goal, { round: true })}` : `${euro(pot.balance)} gespaard`}>
      {editing ? (
        <div className="space-y-4">
          <PotForm pot={pot} onDone={() => setEditing(false)} />
          <div className="flex gap-2 border-t border-line pt-3">
            <Button variant="ghost" icon={<Trash2 className="size-4 text-danger" />} onClick={deletePot}>
              Potje verwijderen
            </Button>
            <span className="flex-1" />
            <Button variant="ghost" onClick={() => setEditing(false)}>
              Terug
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <GoalBar pot={pot} />
          <form onSubmit={submit} className="space-y-2.5">
            <Segmented
              label="Wat wil je doen?"
              value={mode}
              onChange={setMode}
              options={[
                { id: 'in', label: 'Erbij' },
                { id: 'out', label: 'Eruit' },
                ...(others.length ? [{ id: 'move' as const, label: 'Verplaatsen' }] : []),
              ]}
            />
            <div className="grid grid-cols-[7.5rem_1fr] gap-2">
              <input autoFocus inputMode="decimal" aria-label="Bedrag" placeholder="€ 0,00" value={amount} onChange={(e) => setAmount(e.target.value)} className={cn(inputClass, 'text-right font-semibold tabular')} />
              {mode === 'move' ? (
                <Select aria-label="Naar welk potje" value={to ?? ''} onChange={(e) => setTo(Number(e.target.value))}>
                  {others.map((p) => (
                    <option key={p.id} value={p.id}>
                      naar {p.name}
                    </option>
                  ))}
                </Select>
              ) : (
                <input aria-label="Notitie" placeholder={mode === 'in' ? 'bv. zakgeld, verjaardag' : 'bv. nieuwe gsm'} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
              )}
            </div>
            <div className="flex gap-2">
              <input type="date" aria-label="Datum" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className={cn(inputClass, 'min-w-0 px-2.5')} />
              <Button type="submit" variant="primary" loading={actions.addMove.isPending} icon={mode === 'in' ? <ArrowDownLeft className="size-4" /> : mode === 'out' ? <ArrowUpRight className="size-4" /> : <ArrowLeftRight className="size-4" />}>
                {mode === 'in' ? 'Erbij' : mode === 'out' ? 'Eruit' : 'Verplaatsen'}
              </Button>
            </div>
          </form>

          <div>
            <p className="mb-1 text-[12.5px] font-medium text-muted">Geschiedenis</p>
            {own.length === 0 ? (
              <p className="py-4 text-center text-[13px] text-subtle">Nog niets geboekt in dit potje.</p>
            ) : (
              <div className="max-h-56 space-y-0.5 overflow-y-auto pr-1">
                {own.map((m) => {
                  const p = partner(m);
                  const label = p ? (m.amount < 0 ? `Naar ${potName(p.potId)}` : `Van ${potName(p.potId)}`) : m.note || (m.amount > 0 ? 'Erbij' : 'Eruit');
                  return (
                    <div key={m.id} className="group flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-sunken">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px]">{label}</span>
                        <span className="block text-[11.5px] text-subtle">
                          {relativeDay(m.date)}
                          {p && m.note ? ` · ${m.note}` : ''}
                        </span>
                      </span>
                      <span className={cn('text-[13.5px] font-semibold tabular', m.amount > 0 ? 'text-success' : 'text-fg')}>{euro(m.amount, { sign: true })}</span>
                      <button onClick={() => remove(m)} className="text-subtle opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100 hover:text-danger focus:opacity-100" aria-label="Boeking verwijderen">
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <button onClick={() => setEditing(true)} className="text-[13px] font-medium text-accent">
            Naam, icoon of spaardoel aanpassen
          </button>
        </div>
      )}
    </Dialog>
  );
}

/** Spaarpotjes: geld bij je ouders, bij jezelf, cash… los van je uitgaven. */
export function SavingsCard({ className }: { className?: string }) {
  const { data } = useSavings();
  const [openId, setOpenId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const pots = data?.pots ?? [];
  const total = pots.reduce((n, p) => n + p.balance, 0);
  const open = pots.find((p) => p.id === openId);
  // De lijst komt al gesorteerd binnen (nieuwste eerst).
  const lastMove = (potId: number) => {
    const m = data?.moves.find((x) => x.potId === potId);
    return m ? `Laatst ${relativeDay(m.date).toLowerCase()}` : 'Nog leeg';
  };

  return (
    <Card className={cn('h-full', className)}>
      <CardHeader
        icon={<PiggyBank />}
        tone="teal"
        title="Sparen"
        description={data ? `${euro(total)} in totaal` : ' '}
        action={<Button size="icon" variant="ghost" className="size-8" aria-label="Nieuw spaarpotje" title="Nieuw potje" onClick={() => setCreating(true)} icon={<Plus className="size-4" />} />}
      />
      <CardBody className="space-y-1">
        {pots.map((p) => (
          <button key={p.id} onClick={() => setOpenId(p.id)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-sunken">
            <PotIcon pot={p} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium">{p.name}</span>
              {p.goal ? <GoalBar pot={p} /> : <span className="block truncate text-[12px] text-muted">{lastMove(p.id)}</span>}
            </span>
            <span className={cn('text-[14px] font-semibold tabular', p.balance < 0 && 'text-danger')}>{euro(p.balance)}</span>
          </button>
        ))}
      </CardBody>

      {open && <PotDialog key={open.id} pot={open} pots={pots} moves={data?.moves ?? []} onClose={() => setOpenId(null)} />}
      <Dialog open={creating} onOpenChange={setCreating} title="Nieuw spaarpotje" description="Bijvoorbeeld voor je rijbewijs, een reis of een nieuwe gsm.">
        {creating && <PotForm onDone={() => setCreating(false)} />}
      </Dialog>
    </Card>
  );
}
