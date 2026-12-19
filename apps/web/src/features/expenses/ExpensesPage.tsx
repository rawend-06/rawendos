import { ChevronLeft, ChevronRight, Download, PiggyBank, Plus, Repeat, Settings2, Tags, Trash2, Wallet } from 'lucide-react';
import { useSearch } from '@tanstack/react-router';
import { useEffect, useState, type FormEvent } from 'react';
import { addMonths, todayLocal, type ColorName, type Expense, type ExpenseCategory, type FixedExpense } from '@rawendos/shared';
import { Deck } from '@/components/layout/Deck';
import { PageHeader } from '@/components/layout/PageHeader';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { inputClass } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { toast } from '@/components/ui/Toaster';
import { usePref } from '@/features/admin/queries';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { colorVar, dotClass } from '@/features/personal/colors';
import { centsToInput, euro, monthShort, monthYear, parseEuro, relativeDay } from '@/features/personal/format';
import { useExpenseActions, useExpenses, type ExpenseData } from '@/features/personal/queries';
import { SavingsCard } from './SavingsCard';
import { ColorPicker, EmptyState, Label, Select, Switch } from '@/features/personal/ui';
import { undoable } from '@/features/personal/undo';

const thisMonth = () => todayLocal().slice(0, 7);

/** Staafjes van de laatste 6 maanden; één kleur, met budget als stippellijn. */
function HistoryChart({ history, budget, current }: { history: ExpenseData['summary']['history']; budget: number | null; current: string }) {
  const max = Math.max(1, budget ?? 0, ...history.map((h) => h.spent));
  return (
    <figure>
      <figcaption className="mb-2 text-[12.5px] font-medium text-muted">Laatste 6 maanden</figcaption>
      <div className="relative flex h-32 items-end gap-2 border-b border-line">
        {budget !== null && budget > 0 && (
          <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-warning/70" style={{ bottom: `${(budget / max) * 100}%` }}>
            <span className="absolute -top-4 right-0 text-[10.5px] text-warning">budget</span>
          </div>
        )}
        {history.map((h) => (
          <div key={h.month} className="group relative flex h-full flex-1 flex-col justify-end" title={`${monthYear(`${h.month}-01`)}: ${euro(h.spent)}`}>
            <span className="pointer-events-none absolute -top-1 left-1/2 z-10 -translate-x-1/2 -translate-y-full rounded-lg bg-surface-solid px-2 py-1 text-[11.5px] font-medium whitespace-nowrap opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
              {euro(h.spent)}
            </span>
            <div
              className={cn('rounded-t-[4px] transition-[height] duration-500', h.month === current ? 'bg-accent' : 'bg-accent/40', budget && h.spent > budget && 'bg-danger/70')}
              style={{ height: `${Math.max(h.spent ? 2 : 0, (h.spent / max) * 100)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-2">
        {history.map((h) => (
          <span key={h.month} className={cn('flex-1 text-center text-[11px] capitalize', h.month === current ? 'font-semibold text-fg' : 'text-subtle')}>
            {monthShort(`${h.month}-01`)}
          </span>
        ))}
      </div>
      {/* Een tabel negeert "height: 1px", daarom zit ze in een verborgen blok. */}
      <div className="sr-only">
        <table>
          <caption>Uitgaven per maand</caption>
          <tbody>
            {history.map((h) => (
              <tr key={h.month}>
                <th>{h.month}</th>
                <td>{euro(h.spent)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

function ExpenseForm({ categories, month, onDone }: { categories: ExpenseCategory[]; month: string; onDone?: () => void }) {
  const actions = useExpenseActions();
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [date, setDate] = useState(month === thisMonth() ? todayLocal() : `${month}-01`);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const cents = parseEuro(amount);
    if (!cents) return toast.error('Geef een geldig bedrag, bv. 12,50.');
    actions.create.mutate(
      { amount: cents, description: description.trim(), categoryId, date },
      {
        onSuccess: (x) => {
          setAmount('');
          setDescription('');
          onDone?.();
          undoable(`${euro(x.amount)} toegevoegd.`, () => actions.remove.mutateAsync(x.id));
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <form onSubmit={submit} className="grid grid-cols-[7rem_1fr] gap-2">
      <input inputMode="decimal" aria-label="Bedrag" placeholder="€ 0,00" value={amount} onChange={(e) => setAmount(e.target.value)} className={cn(inputClass, 'text-right font-semibold tabular')} />
      <input aria-label="Omschrijving" placeholder="Waaraan?" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
      <Select aria-label="Categorie" value={categoryId ?? ''} onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : null)} className="col-span-2">
        <option value="">Geen categorie</option>
        {categories.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </Select>
      <div className="col-span-2 flex gap-2">
        <input type="date" aria-label="Datum" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className={cn(inputClass, 'min-w-0 px-2.5')} />
        <Button type="submit" variant="primary" size="icon" aria-label="Toevoegen" loading={actions.create.isPending} icon={<Plus className="size-5" />} />
      </div>
    </form>
  );
}

function EditExpense({ expense, categories, onClose }: { expense: Expense | null; categories: ExpenseCategory[]; onClose: () => void }) {
  const actions = useExpenseActions();
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [date, setDate] = useState('');
  const [loaded, setLoaded] = useState<string | null>(null);
  if (expense && loaded !== expense.id) {
    setLoaded(expense.id);
    setAmount(centsToInput(expense.amount));
    setDescription(expense.description);
    setCategoryId(expense.categoryId);
    setDate(expense.date);
  }
  if (!expense) return <Dialog open={false} onOpenChange={onClose} title="" children={null} />;

  const save = (e: FormEvent) => {
    e.preventDefault();
    const cents = parseEuro(amount);
    if (!cents) return toast.error('Geef een geldig bedrag.');
    actions.update.mutate({ id: expense.id, patch: { amount: cents, description: description.trim(), categoryId, date } }, { onSuccess: () => (setLoaded(null), onClose()), onError: (err) => toast.error(errorMessage(err)) });
  };
  const remove = () =>
    actions.remove.mutate(expense.id, {
      onSuccess: () => {
        setLoaded(null);
        onClose();
        undoable(`${euro(expense.amount)} verwijderd.`, () => actions.restore(expense.id));
      },
    });

  return (
    <Dialog open onOpenChange={(o) => !o && (setLoaded(null), onClose())} title="Uitgave wijzigen" description={expense.fixedId ? 'Automatisch geboekt vanuit een vaste uitgave.' : undefined}>
      <form onSubmit={save} className="space-y-3">
        <div className="grid grid-cols-[8rem_1fr] gap-2">
          <input inputMode="decimal" aria-label="Bedrag" value={amount} onChange={(e) => setAmount(e.target.value)} className={cn(inputClass, 'text-right font-semibold tabular')} />
          <input aria-label="Omschrijving" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
        </div>
        <Select label="Categorie" value={categoryId ?? ''} onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : null)}>
          <option value="">Geen categorie</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <div>
          <Label>Datum</Label>
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className={inputClass} />
        </div>
        <div className="flex gap-2 pt-1">
          <Button variant="ghost" icon={<Trash2 className="size-4 text-danger" />} onClick={remove}>
            Verwijderen
          </Button>
          <span className="flex-1" />
          <Button type="submit" variant="primary">
            Bewaren
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function CategoriesDialog({ open, onClose, categories }: { open: boolean; onClose: () => void; categories: ExpenseCategory[] }) {
  const actions = useExpenseActions();
  const [name, setName] = useState('');
  const [color, setColor] = useState<ColorName>('teal');
  const fail = (err: unknown) => toast.error(errorMessage(err));
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title="Categorieën" description="Met een eigen budget per categorie zie je meteen waar het te veel wordt.">
      <div className="space-y-2">
        {categories.map((c) => (
          <div key={c.id} className="flex items-center gap-2" style={colorVar(c.color)}>
            <select aria-label={`Kleur van ${c.name}`} value={c.color} onChange={(e) => actions.saveCategory.mutate({ ...c, color: e.target.value as ColorName }, { onError: fail })} className="size-8 shrink-0 cursor-pointer appearance-none rounded-full bg-[var(--c)] text-transparent">
              {['blue', 'cyan', 'teal', 'green', 'lime', 'amber', 'orange', 'red', 'pink', 'violet', 'slate'].map((x) => (
                <option key={x} value={x} style={{ color: 'initial' }}>
                  {x}
                </option>
              ))}
            </select>
            <input defaultValue={c.name} aria-label="Naam" maxLength={40} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== c.name && actions.saveCategory.mutate({ ...c, name: e.target.value.trim() }, { onError: fail })} className={cn(inputClass, 'h-9 flex-1')} />
            <input
              defaultValue={c.budget ? centsToInput(c.budget) : ''}
              aria-label={`Budget voor ${c.name}`}
              placeholder="budget"
              inputMode="decimal"
              onBlur={(e) => {
                const b = e.target.value.trim() ? parseEuro(e.target.value) : null;
                if (b !== c.budget) actions.saveCategory.mutate({ ...c, budget: b }, { onError: fail });
              }}
              className={cn(inputClass, 'h-9 w-24 text-right tabular')}
            />
            <Button size="icon" variant="ghost" className="size-9" aria-label={`${c.name} verwijderen`} onClick={async () => (await ask({ title: `Categorie "${c.name}" verwijderen?`, text: 'De uitgaven blijven, zonder categorie.' })) && actions.removeCategory.mutate(c.id, { onError: fail })} icon={<Trash2 className="size-4" />} />
          </div>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) actions.saveCategory.mutate({ name: name.trim(), color, budget: null }, { onSuccess: () => setName(''), onError: fail });
          }}
          className="space-y-3 border-t border-line pt-3"
        >
          <div className="flex gap-2">
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Nieuwe categorie" aria-label="Nieuwe categorie" className={inputClass} />
            <Button type="submit" variant="secondary" disabled={!name.trim()}>
              Toevoegen
            </Button>
          </div>
          <ColorPicker value={color} onChange={(c) => c && setColor(c)} />
        </form>
      </div>
    </Dialog>
  );
}

function FixedCard({ fixed, categories }: { fixed: FixedExpense[]; categories: ExpenseCategory[] }) {
  const actions = useExpenseActions();
  const [adding, setAdding] = useState(false);
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [day, setDay] = useState(1);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const fail = (err: unknown) => toast.error(errorMessage(err));
  const total = fixed.filter((f) => f.active).reduce((s, f) => s + f.amount, 0);

  const add = (e: FormEvent) => {
    e.preventDefault();
    const cents = parseEuro(amount);
    if (!cents || !description.trim()) return toast.error('Vul een bedrag en een omschrijving in.');
    actions.saveFixed.mutate({ amount: cents, description: description.trim(), day, categoryId, active: true }, { onSuccess: () => (setAdding(false), setAmount(''), setDescription('')), onError: fail });
  };

  return (
    <Card className="h-full">
      <CardHeader icon={<Repeat />} tone="violet" title="Vaste uitgaven" description={`${euro(total)} per maand`} action={<Button size="icon" variant="ghost" className="size-8" aria-label="Vaste uitgave toevoegen" title="Toevoegen" onClick={() => setAdding((v) => !v)} icon={<Plus className="size-4" />} />} />
      <CardBody className="space-y-3">
        {adding && (
          <form onSubmit={add} className="glass-inset space-y-2 rounded-2xl p-3">
            <div className="grid grid-cols-[6.5rem_1fr] gap-2">
              <input autoFocus inputMode="decimal" placeholder="€ 0,00" aria-label="Bedrag" value={amount} onChange={(e) => setAmount(e.target.value)} className={cn(inputClass, 'h-10 text-right tabular')} />
              <input placeholder="bv. Netflix, huur" aria-label="Omschrijving" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} className={cn(inputClass, 'h-10')} />
            </div>
            <div className="grid grid-cols-[6.5rem_1fr] gap-2">
              <Select aria-label="Dag van de maand" value={day} onChange={(e) => setDay(Number(e.target.value))}>
                {Array.from({ length: 28 }, (_, i) => (
                  <option key={i} value={i + 1}>
                    de {i + 1}e
                  </option>
                ))}
              </Select>
              <Select aria-label="Categorie" value={categoryId ?? ''} onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : null)}>
                <option value="">Geen categorie</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
            <p className="text-[12px] text-subtle">Wordt elke maand op die dag vanzelf geboekt.</p>
            <Button type="submit" variant="primary" size="sm" className="w-full" loading={actions.saveFixed.isPending}>
              Toevoegen
            </Button>
          </form>
        )}
        {fixed.length === 0 && !adding ? (
          <p className="py-6 text-center text-[13px] text-muted">Abonnementen, huur, verzekering… voeg ze één keer toe.</p>
        ) : (
          <div className="space-y-1">
            {fixed.map((f) => (
              <div key={f.id} className={cn('group flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-sunken', !f.active && 'opacity-55')}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-medium">{f.description}</p>
                  <p className="text-[12px] text-muted">
                    <span className="font-semibold text-fg tabular">{euro(f.amount)}</span> · elke {f.day}e{f.categoryId ? ` · ${categories.find((c) => c.id === f.categoryId)?.name ?? ''}` : ''}
                  </p>
                </div>
                <Switch checked={f.active} onChange={(active) => actions.saveFixed.mutate({ ...f, active }, { onError: fail })} label={`${f.description} actief`} />
                <button onClick={async () => (await ask({ title: `"${f.description}" niet meer elke maand boeken?`, text: 'Wat al geboekt is, blijft staan.', action: 'Niet meer boeken' })) && actions.removeFixed.mutate(f.id)} className="text-subtle opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100 hover:text-danger focus:opacity-100" aria-label={`${f.description} verwijderen`}>
                  <Trash2 className="size-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

export function ExpensesPage() {
  const params = useSearch({ strict: false }) as { month?: string };
  const [month, setMonth] = useState(params.month ?? thisMonth());
  useEffect(() => {
    if (params.month) setMonth(params.month);
  }, [params.month]);
  const { data } = useExpenses(month);
  const budgetPref = usePref('expenses.settings', { budget: null });
  const [editing, setEditing] = useState<Expense | null>(null);
  const [catsOpen, setCatsOpen] = useState(false);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [budgetText, setBudgetText] = useState('');
  const [filter, setFilter] = useState<'all' | number>('all');
  const [exportOpen, setExportOpen] = useState(false);
  const [exportRange, setExportRange] = useState<'month' | 'year' | 'all'>('month');

  const s = data?.summary;
  const categories = data?.categories ?? [];
  const catById = new Map(categories.map((c) => [c.id, c]));
  const expenses = (data?.expenses ?? []).filter((e) => filter === 'all' || (filter === -1 ? e.categoryId === null : e.categoryId === filter)).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const budget = s?.budget ?? null;
  const left = budget !== null && s ? budget - s.spent : null;
  const pct = budget && s ? Math.min(100, (s.spent / budget) * 100) : 0;
  const isNow = month === thisMonth();
  const exportUrl = () => {
    const [from, to] = exportRange === 'month' ? [month, month] : exportRange === 'year' ? [`${month.slice(0, 4)}-01`, `${month.slice(0, 4)}-12`] : ['2000-01', `${Number(todayLocal().slice(0, 4)) + 1}-12`];
    return `/api/expenses/export?from=${from}&to=${to}`;
  };

  // Gegroepeerd per dag voor de lijst.
  const byDay = new Map<string, Expense[]>();
  for (const e of expenses) byDay.set(e.date, [...(byDay.get(e.date) ?? []), e]);

  return (
    <>
      <PageHeader
        eyebrow="Uitgaven"
        title={<span className="capitalize">{monthYear(`${month}-01`)}</span>}
        actions={
          <>
            <div className="flex items-center gap-1">
              <Button size="icon" variant="ghost" className="size-9" aria-label="Vorige maand" onClick={() => setMonth(addMonths(`${month}-01`, -1).slice(0, 7))} icon={<ChevronLeft className="size-[18px]" />} />
              <Button size="sm" variant="secondary" disabled={isNow} onClick={() => setMonth(thisMonth())}>
                Deze maand
              </Button>
              <Button size="icon" variant="ghost" className="size-9" aria-label="Volgende maand" onClick={() => setMonth(addMonths(`${month}-01`, 1).slice(0, 7))} icon={<ChevronRight className="size-[18px]" />} />
            </div>
            <Button size="icon" variant="ghost" className="size-9" aria-label="Categorieën" title="Categorieën" onClick={() => setCatsOpen(true)} icon={<Tags className="size-[18px]" />} />
            <Button size="icon" variant="ghost" className="size-9" aria-label="Exporteren als CSV" title="CSV voor Excel" onClick={() => setExportOpen(true)} icon={<Download className="size-[18px]" />} />
          </>
        }
      />
      <Deck className="grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_minmax(0,1fr)]" labels={['Overzicht', 'Uitgaven', 'Sparen', 'Vaste uitgaven']}>
        <Card className="h-full row-span-2">
          <CardHeader
            icon={<PiggyBank />}
            tone="green"
            title="Deze maand"
            action={
              <Button size="icon" variant="ghost" className="size-8" aria-label="Budget instellen" title="Budget" onClick={() => (setBudgetText(budget ? centsToInput(budget) : ''), setBudgetOpen(true))} icon={<Settings2 className="size-4" />} />
            }
          />
          <CardBody className="space-y-5">
            <div>
              <p className="text-[34px] font-bold tracking-[-0.03em] tabular">{euro(s?.spent ?? 0)}</p>
              {budget !== null ? (
                <>
                  <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-sunken" role="meter" aria-valuemin={0} aria-valuemax={budget} aria-valuenow={s?.spent ?? 0} aria-label="Budget gebruikt">
                    <div className={cn('h-full rounded-full transition-[width] duration-500', pct >= 100 ? 'bg-danger' : pct >= 85 ? 'bg-warning' : 'bg-success')} style={{ width: `${pct}%` }} />
                  </div>
                  <p className={cn('mt-1.5 text-[13px]', left! < 0 ? 'font-medium text-danger' : 'text-muted')}>{left! < 0 ? `${euro(-left!)} over je budget van ${euro(budget)}` : `Nog ${euro(left!)} van ${euro(budget)}`}</p>
                </>
              ) : (
                <button className="mt-1 text-[13px] font-medium text-accent" onClick={() => (setBudgetText(''), setBudgetOpen(true))}>
                  Stel een maandbudget in
                </button>
              )}
            </div>
            {s && <HistoryChart history={s.history} budget={budget} current={month} />}
            {s && s.byCategory.length > 0 && (
              <div>
                <p className="mb-2 text-[12.5px] font-medium text-muted">Per categorie</p>
                <div className="space-y-2">
                  {s.byCategory.map((b) => {
                    const c = b.categoryId ? catById.get(b.categoryId) : null;
                    const over = c?.budget && b.spent > c.budget;
                    return (
                      <button key={b.categoryId ?? 0} onClick={() => setFilter(filter === (b.categoryId ?? -1) ? 'all' : (b.categoryId ?? -1))} className="block w-full text-left" style={colorVar(c?.color ?? 'slate')}>
                        <span className="flex items-center gap-2 text-[13px]">
                          <span className={dotClass} />
                          <span className="min-w-0 flex-1 truncate">{c?.name ?? 'Geen categorie'}</span>
                          <span className={cn('font-medium tabular', over && 'text-danger')}>{euro(b.spent)}</span>
                          {c?.budget ? <span className="text-[11.5px] text-subtle tabular">/ {euro(c.budget, { round: true })}</span> : null}
                        </span>
                        <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-sunken">
                          <span className="block h-full rounded-full bg-[var(--c)]" style={{ width: `${Math.min(100, (b.spent / Math.max(1, c?.budget ?? s.spent)) * 100)}%` }} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </CardBody>
        </Card>

        <Card className="h-full row-span-2">
          <div className="shrink-0 space-y-3 px-4 pt-4 sm:px-5">
            <ExpenseForm key={month} categories={categories} month={month} />
            {filter !== 'all' && (
              <button onClick={() => setFilter('all')} className="text-[12.5px] font-medium text-accent">
                Filter: {filter === -1 ? 'geen categorie' : catById.get(filter)?.name} · wissen
              </button>
            )}
          </div>
          <CardBody>
            {expenses.length === 0 ? (
              <EmptyState icon={<Wallet />} title="Nog geen uitgaven">
                Tip: typ in de zoekbalk (Ctrl+K) “€12,50 frituur”.
              </EmptyState>
            ) : (
              <div className="space-y-3">
                {[...byDay].map(([day, list]) => (
                  <div key={day}>
                    <p className="mb-1 flex px-2 text-[12px] font-medium text-subtle">
                      <span className="flex-1">{relativeDay(day)}</span>
                      <span className="tabular">{euro(list.reduce((n, e) => n + e.amount, 0))}</span>
                    </p>
                    {list.map((e) => {
                      const c = e.categoryId ? catById.get(e.categoryId) : null;
                      return (
                        <button key={e.id} onClick={() => setEditing(e)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-sunken" style={colorVar(c?.color ?? 'slate')}>
                          <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-[color-mix(in_oklab,var(--c)_18%,transparent)] text-[var(--c)]">{e.fixedId ? <Repeat className="size-4" /> : <Wallet className="size-4" />}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[14px] font-medium">{e.description || c?.name || 'Uitgave'}</span>
                            <span className="block truncate text-[12px] text-muted">{c?.name ?? 'Geen categorie'}</span>
                          </span>
                          <span className="text-[14px] font-semibold tabular">{euro(e.amount)}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </CardBody>
        </Card>

        <SavingsCard />
        <FixedCard fixed={data?.fixed ?? []} categories={categories} />
      </Deck>

      <EditExpense expense={editing} categories={categories} onClose={() => setEditing(null)} />
      <CategoriesDialog open={catsOpen} onClose={() => setCatsOpen(false)} categories={categories} />

      <Dialog open={budgetOpen} onOpenChange={setBudgetOpen} title="Maandbudget" description="Hoeveel wil je per maand maximaal uitgeven? Laat leeg voor geen budget.">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const b = budgetText.trim() ? parseEuro(budgetText) : null;
            if (budgetText.trim() && !b) return toast.error('Geef een geldig bedrag.');
            budgetPref.set({ budget: b });
            setBudgetOpen(false);
            toast.success(b ? `Budget: ${euro(b)} per maand.` : 'Budget weggehaald.');
          }}
          className="flex gap-2"
        >
          <input autoFocus inputMode="decimal" aria-label="Budget" placeholder="bv. 600" value={budgetText} onChange={(e) => setBudgetText(e.target.value)} className={cn(inputClass, 'text-right tabular')} />
          <Button type="submit" variant="primary">
            Bewaren
          </Button>
        </form>
      </Dialog>

      <Dialog open={exportOpen} onOpenChange={setExportOpen} title="Exporteren naar Excel" description="Een CSV-bestand dat Excel of Numbers meteen goed opent.">
        <div className="space-y-4">
          <Segmented
            label="Periode"
            value={exportRange}
            onChange={setExportRange}
            options={[
              { id: 'month', label: monthYear(`${month}-01`) },
              { id: 'year', label: `Heel ${month.slice(0, 4)}` },
              { id: 'all', label: 'Alles' },
            ]}
          />
          <a href={exportUrl()} download onClick={() => setExportOpen(false)} className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-brand text-[15px] font-semibold text-white">
            <Download className="size-4" /> CSV downloaden
          </a>
        </div>
      </Dialog>
    </>
  );
}
