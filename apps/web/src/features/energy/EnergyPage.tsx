import { ChartColumn, ChevronLeft, ChevronRight, Euro, Lightbulb, Pencil, Plug, Plus, Trash2, Zap } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { addDays, energySettingsSchema, meterInputSchema, todayLocal, type EnergyMeter, type EnergyPeriod, type EnergyReport, type MeterInput, type MeterKind } from '@rawendos/shared';
import { BarChart, type Bar } from '@/components/charts/BarChart';
import { BarMeter } from '@/components/charts/Meter';
import { Deck } from '@/components/layout/Deck';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { toast } from '@/components/ui/Toaster';
import { LoadError, parseNumber, Skeleton, Stat, toInput } from '@/features/network/parts';
import { useEnergy, useEnergyActions } from '@/features/network/queries';
import { dayMonth, dayMonthLong, dayName, dayNameShort, fullDate, monthName, monthShort, monthYear } from '@/features/personal/format';
import { EmptyState, Select, SwitchRow } from '@/features/personal/ui';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { cost, kwh, perYear, savingTips, watt } from './tips';

const periods: { id: EnergyPeriod; label: string }[] = [
  { id: 'day', label: 'Dag' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Maand' },
  { id: 'year', label: 'Jaar' },
];
const before: Record<EnergyPeriod, string> = { day: 'gisteren', week: 'vorige week', month: 'vorige maand', year: 'vorig jaar' };
const beforePast: Record<EnergyPeriod, string> = { day: 'de dag ervoor', week: 'de week ervoor', month: 'de maand ervoor', year: 'het jaar ervoor' };

const periodTitle = (r: EnergyReport) =>
  r.period === 'day' ? fullDate(r.from) : r.period === 'week' ? `${dayMonth(r.from)} – ${dayMonth(r.to)}` : r.period === 'month' ? monthYear(r.from) : r.from.slice(0, 4);

function toBars(r: EnergyReport): Bar[] {
  return r.buckets.map(({ key, kwh: value }) => {
    const base = { key, value, detail: cost(value, r.price) };
    if (r.period === 'day') return { ...base, tick: String(Number(key)), label: `${key}:00 – ${String(Number(key) + 1).padStart(2, '0')}:00` };
    if (r.period === 'week') return { ...base, tick: dayNameShort(key), label: `${dayName(key)} ${dayMonthLong(key)}` };
    if (r.period === 'month') return { ...base, tick: String(Number(key.slice(8))), label: dayMonthLong(key) };
    return { ...base, tick: monthShort(`${key}-01`), label: monthName(`${key}-01`) };
  });
}

function nowKey(period: EnergyPeriod) {
  const today = todayLocal();
  return period === 'day' ? String(new Date().getHours()).padStart(2, '0') : period === 'year' ? today.slice(0, 7) : today;
}

export function EnergyPage() {
  const [period, setPeriod] = useState<EnergyPeriod>('week');
  const [date, setDate] = useState<string>();
  const [meter, setMeter] = useState<EnergyMeter | 'new' | null>(null);
  const [pricing, setPricing] = useState(false);
  const { data, error } = useEnergy(period, date);
  const today = todayLocal();
  const ongoing = !data || data.to >= today;

  const move = (dir: -1 | 1) => {
    if (!data) return;
    const next = dir < 0 ? addDays(data.from, -1) : addDays(data.to, 1);
    setDate(next >= today ? undefined : next);
  };

  return (
    <>
      <PageHeader
        title="Energie"
        description="Wat je toestellen verbruiken en wat dat kost."
        actions={
          <>
            <Button size="sm" icon={<Euro className="size-4" />} onClick={() => setPricing(true)} disabled={!data}>
              Stroomprijs
            </Button>
            <Button size="sm" variant="primary" icon={<Plus className="size-4" />} onClick={() => setMeter('new')}>
              Toestel
            </Button>
          </>
        }
      />
      <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <Segmented
          label="Periode"
          value={period}
          onChange={(p) => {
            setPeriod(p);
            setDate(undefined);
          }}
          options={periods}
        />
        <div className="flex items-center gap-1">
          <Button size="icon" variant="ghost" aria-label="Vorige periode" icon={<ChevronLeft className="size-5" />} onClick={() => move(-1)} />
          <span className="min-w-32 text-center text-[13.5px] font-medium first-letter:uppercase">{data ? periodTitle(data) : '…'}</span>
          <Button size="icon" variant="ghost" aria-label="Volgende periode" disabled={ongoing} icon={<ChevronRight className="size-5" />} onClick={() => move(1)} />
        </div>
      </div>
      {!data ? (
        <Card className="flex-1 p-5">{error ? <LoadError error={error} /> : <Skeleton />}</Card>
      ) : (
        <Deck className="grid-cols-[1.5fr_1fr] grid-rows-[1.25fr_1fr]" labels={['Verbruik', 'Toestellen', 'Bespaartips']}>
          <UsageCard report={data} ongoing={ongoing} />
          <div className="row-span-2 flex min-h-0 flex-col [&>*]:flex-1">
            <MetersCard report={data} onEdit={setMeter} />
          </div>
          <TipsCard report={data} />
        </Deck>
      )}
      <Dialog open={meter !== null} onOpenChange={(o) => !o && setMeter(null)} title={meter === 'new' ? 'Toestel toevoegen' : 'Toestel aanpassen'}>
        {meter && <MeterForm meter={meter === 'new' ? null : meter} onDone={() => setMeter(null)} />}
      </Dialog>
      <Dialog open={pricing} onOpenChange={setPricing} title="Stroomprijs" description="Deel het totaal van je factuur door het aantal kWh. Dan zitten netkosten en taksen erin.">
        {data && <PriceForm price={data.price} onDone={() => setPricing(false)} />}
      </Dialog>
    </>
  );
}

function UsageCard({ report: r, ongoing }: { report: EnergyReport; ongoing: boolean }) {
  const diff = r.previous > 0 ? ((r.total - r.previous) / r.previous) * 100 : null;
  const compare =
    diff === null ? 'Nog niets om mee te vergelijken' : `${Math.abs(diff) < 1 ? 'Evenveel als' : `${Math.abs(Math.round(diff))}% ${diff > 0 ? 'meer' : 'minder'} dan`} ${ongoing ? `${before[r.period]} op dit moment` : beforePast[r.period]}`;
  return (
    <Card className="h-full">
      <CardHeader icon={<ChartColumn />} tone="amber" title="Verbruik" description={compare} />
      <CardBody className="flex flex-col gap-3 overflow-hidden">
        <div className="grid shrink-0 grid-cols-3 gap-2">
          <Stat label="Kostprijs" value={cost(r.total, r.price)} />
          <Stat label="Verbruik" value={kwh(r.total)} />
          <Stat label="Nu" value={watt(r.nowWatts)} />
        </div>
        <div className="min-h-0 flex-1">
          <BarChart label="Stroomverbruik" format={kwh} bars={toBars(r)} highlight={ongoing ? nowKey(r.period) : undefined} every={r.period === 'day' ? 3 : r.period === 'month' ? 5 : 1} />
        </div>
      </CardBody>
    </Card>
  );
}

const kindText: Record<MeterKind, string> = { estimate: 'Schatting', shelly: 'Shelly', tasmota: 'Tasmota', fixed: 'Vast verbruik' };

function MetersCard({ report: r, onEdit }: { report: EnergyReport; onEdit: (m: EnergyMeter) => void }) {
  return (
    <Card className="h-full">
      <CardHeader icon={<Plug />} tone="amber" title="Grootste verbruikers" description={`Prijs: ${cost(1, r.price)} per kWh`} />
      <CardBody className="space-y-1">
        {r.meters.length === 0 ? (
          <EmptyState icon={<Plug />} title="Nog geen toestellen">
            Voeg een slimme stekker toe, of een toestel met een vast verbruik.
          </EmptyState>
        ) : (
          r.meters.map((m) => {
            const share = r.total > 0 ? (m.kwh / r.total) * 100 : 0;
            return (
              <button key={m.id} type="button" onClick={() => onEdit(m)} aria-label={`${m.name} aanpassen`} className="group block w-full rounded-2xl px-2 py-2 text-left transition-colors hover:bg-sunken">
                <span className="flex items-baseline gap-2">
                  <span className={cn('min-w-0 flex-1 truncate text-[14px] font-medium', !m.active && 'text-muted')}>
                    {m.name} <Pencil className="inline size-3 text-subtle opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100" />
                  </span>
                  <span className="text-[14px] font-semibold tabular">{cost(m.kwh, r.price)}</span>
                </span>
                <BarMeter value={share} tone="amber" className="my-1.5" />
                <span className="flex items-center justify-between gap-2 text-[12.5px] text-subtle">
                  <span className={cn('truncate', m.error && 'text-danger')}>{m.error ?? (m.active ? `${kindText[m.kind]} · ${m.kind === 'fixed' ? `gemiddeld ${watt(m.now)}` : `nu ${watt(m.now)}`}` : 'Meten gestopt')}</span>
                  <span className="shrink-0 tabular">{kwh(m.kwh)}</span>
                </span>
              </button>
            );
          })
        )}
      </CardBody>
    </Card>
  );
}

function TipsCard({ report: r }: { report: EnergyReport }) {
  return (
    <Card className="h-full">
      <CardHeader
        icon={<Lightbulb />}
        tone="green"
        title="Bespaartips"
        description={r.averageWatts === null ? 'Op basis van je metingen' : `Aan dit tempo betaal je ${perYear(r.averageWatts, r.price)} per jaar`}
      />
      <CardBody className="space-y-2">
        {savingTips(r).map((t) => (
          <div key={t.title} className="glass-tile rounded-2xl px-3.5 py-2.5">
            <p className="text-[13.5px] font-medium">{t.title}</p>
            <p className="text-[12.5px] text-muted">{t.text}</p>
          </div>
        ))}
      </CardBody>
    </Card>
  );
}

function PriceForm({ price, onDone }: { price: number; onDone: () => void }) {
  const { settings } = useEnergyActions();
  const [value, setValue] = useState(toInput(price));
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = energySettingsSchema.safeParse({ price: parseNumber(value) });
    if (!parsed.success) return setError('Vul de prijs per kWh in euro in, bv. 0,35.');
    settings.mutate(parsed.data, { onSuccess: onDone, onError: (err) => setError(errorMessage(err)) });
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Euro per kWh" inputMode="decimal" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="0,35" error={error} hint="De prijs geldt ook voor eerdere metingen." />
      <Button type="submit" variant="primary" className="w-full" loading={settings.isPending}>
        Bewaren
      </Button>
    </form>
  );
}

const kindHint: Record<MeterKind, string> = {
  shelly: 'Leest elke minuut het echte verbruik van een Shelly-stekker of -meter in je netwerk.',
  tasmota: 'Leest elke minuut het echte verbruik van een stekker met Tasmota.',
  fixed: 'Voor een toestel zonder meter: jij vult in hoeveel het verbruikt en hoe lang het aan staat.',
  estimate: 'Schat het verbruik van de server op basis van hoe hard de processor werkt.',
};

function MeterForm({ meter, onDone }: { meter: EnergyMeter | null; onDone: () => void }) {
  const { save, remove, test } = useEnergyActions();
  const [name, setName] = useState(meter?.name ?? '');
  const [kind, setKind] = useState<MeterKind>(meter?.kind ?? 'shelly');
  const [host, setHost] = useState(meter?.host ?? '');
  const [watts, setWatts] = useState(toInput(meter?.watts));
  const [maxWatts, setMaxWatts] = useState(toInput(meter?.maxWatts));
  const [hours, setHours] = useState(toInput(meter?.hoursPerDay));
  const [active, setActive] = useState(meter?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const smart = kind === 'shelly' || kind === 'tasmota';

  const read = (fallbackName?: string): MeterInput | null => {
    const parsed = meterInputSchema.safeParse({
      name: name.trim() || fallbackName || '',
      kind,
      host: smart ? host.trim() || null : null,
      watts: smart ? null : parseNumber(watts),
      maxWatts: kind === 'estimate' ? parseNumber(maxWatts) : null,
      hoursPerDay: kind === 'fixed' ? parseNumber(hours) : null,
      active,
    });
    setError(parsed.success ? null : parsed.error.issues[0]!.message);
    return parsed.success ? parsed.data : null;
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const input = read();
    if (input) save.mutate({ id: meter?.id ?? null, meter: input }, { onSuccess: onDone, onError: (err) => setError(errorMessage(err)) });
  };
  const runTest = () => {
    const input = read('Test');
    if (input) test.mutate(input, { onError: (err) => setError(errorMessage(err)) });
  };
  const drop = async () => {
    if (!meter || !(await ask({ title: `${meter.name} verwijderen?`, text: 'Alle metingen van dit toestel gaan weg en dat kan je niet ongedaan maken. Wil je alleen stoppen met meten, zet dan ‘Meten’ uit.' }))) return;
    remove.mutate(meter.id, {
      onSuccess: () => {
        toast.success(`${meter.name} verwijderd.`);
        onDone();
      },
      onError: (err) => setError(errorMessage(err)),
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Naam" autoFocus={!meter} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="bv. Tv of Gamepc" />
      <div>
        <Select label="Hoe meten?" value={kind} onChange={(e) => setKind(e.target.value as MeterKind)}>
          <option value="shelly">Slimme stekker (Shelly)</option>
          <option value="tasmota">Slimme stekker (Tasmota)</option>
          <option value="fixed">Vast verbruik invullen</option>
          <option value="estimate">Schatting voor de server</option>
        </Select>
        <p className="mt-1.5 text-[12.5px] text-subtle">{kindHint[kind]}</p>
      </div>
      {smart && (
        <div className="space-y-2">
          <div className="grid grid-cols-[1fr_auto] items-end gap-2">
            <Field label="Adres van de stekker" value={host} onChange={(e) => setHost(e.target.value)} placeholder="192.168.0.40" autoCapitalize="none" spellCheck={false} />
            <Button type="button" className="h-11" loading={test.isPending} onClick={runTest}>
              Testen
            </Button>
          </div>
          {test.isSuccess && !error && (
            <Badge tone="success" dot>
              Werkt: nu {watt(test.data.watts)}
            </Badge>
          )}
        </div>
      )}
      {kind === 'fixed' && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Verbruik (watt)" inputMode="decimal" value={watts} onChange={(e) => setWatts(e.target.value)} placeholder="120" />
          <Field label="Uren per dag" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="5" />
        </div>
      )}
      {kind === 'estimate' && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="In rust (watt)" inputMode="decimal" value={watts} onChange={(e) => setWatts(e.target.value)} placeholder="25" />
          <Field label="Volle belasting (watt)" inputMode="decimal" value={maxWatts} onChange={(e) => setMaxWatts(e.target.value)} placeholder="90" />
        </div>
      )}
      <SwitchRow label="Meten" hint="Uit = stoppen met meten, de vorige metingen blijven staan." checked={active} onChange={setActive} />
      {error && <p className="text-[13px] text-danger">{error}</p>}
      <div className="flex gap-2">
        {meter && <Button type="button" variant="danger" size="icon" aria-label="Verwijderen" loading={remove.isPending} icon={<Trash2 className="size-4" />} onClick={drop} />}
        <Button type="submit" variant="primary" className="flex-1" icon={<Zap className="size-4" />} loading={save.isPending}>
          Bewaren
        </Button>
      </div>
    </form>
  );
}
