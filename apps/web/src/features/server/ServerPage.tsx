import { Activity, Cpu, Gauge, HardDrive, MemoryStick, Network, Search, Thermometer, Wrench } from 'lucide-react';
import { useDeferredValue, useState, type ReactNode } from 'react';
import type { BlockDevice, HistoryPoint, HistoryRange } from '@rawendos/shared';
import { TimeChart } from '@/components/charts/TimeChart';
import { Deck } from '@/components/layout/Deck';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { inputClass } from '@/components/ui/Field';
import { useLive } from '@/features/live/live';
import { cn } from '@/lib/cn';
import { bits, bytes, celsius, clockTime, percent, rate, shortDateTime } from '@/lib/format';
import { useDisks, useHistory, useProcesses, useSystemInfo } from './queries';
import { SourceBadge } from './SourceBadge';
import { CoresWidget, DisksWidget, NetworkChart, SystemWidget } from './widgets';

const ranges: { id: HistoryRange; label: string }[] = [
  { id: '5m', label: '5 min' },
  { id: '1h', label: '1 uur' },
  { id: '24h', label: '24 uur' },
  { id: '7d', label: '7 dagen' },
];

type Tab = 'live' | 'storage' | 'processes' | 'system';
const tabs: { id: Tab; label: string }[] = [
  { id: 'live', label: 'Live' },
  { id: 'storage', label: 'Opslag' },
  { id: 'processes', label: 'Processen' },
  { id: 'system', label: 'Systeem' },
];

export function ServerPage() {
  const [tab, setTab] = useState<Tab>('live');
  const [range, setRange] = useState<HistoryRange>('5m');
  const live = useLive();
  const history = useHistory(range);
  const points = range === '5m' ? live.points : (history.data?.points ?? []);
  const formatTime = range === '5m' ? (t: number) => clockTime(t, true) : range === '7d' ? shortDateTime : (t: number) => clockTime(t);
  const s = live.snapshot;
  const empty = range === '5m' ? 'Wachten op metingen…' : 'Nog geen geschiedenis. Die wordt per minuut opgebouwd.';
  const showRange = tab === 'live' || tab === 'storage';

  return (
    <>
      <PageHeader title="Server" description="Processor, geheugen, temperatuur, netwerk, schijven en processen." actions={<SourceBadge />} />

      <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <Segmented label="Onderdeel" value={tab} onChange={setTab} options={tabs} />
        {showRange && <Segmented label="Periode" value={range} onChange={setRange} options={ranges} small />}
      </div>

      {tab === 'live' && (
        <Deck className="grid-cols-2 grid-rows-2" labels={['Processor', 'Geheugen', 'Temperatuur', 'Netwerk']}>
          <ChartCard icon={<Cpu />} title="Processor" now={percent(s?.cpu.usage)}>
            <TimeChart label="Processorgebruik" points={points} max={100} format={(v) => percent(v)} formatTime={formatTime} empty={empty} series={[{ key: 'cpu', label: 'Processor', color: 'var(--series-1)', value: (p: HistoryPoint) => p.cpu }]} />
          </ChartCard>
          <ChartCard icon={<MemoryStick />} title="Geheugen" now={s ? `${percent((s.memory.used / s.memory.total) * 100)} · ${bytes(s.memory.used)}` : '–'}>
            <TimeChart label="Geheugengebruik" points={points} max={100} format={(v) => percent(v)} formatTime={formatTime} empty={empty} series={[{ key: 'mem', label: 'Geheugen', color: 'var(--series-1)', value: (p: HistoryPoint) => p.mem }]} />
          </ChartCard>
          <ChartCard icon={<Thermometer />} title="Temperatuur" now={celsius(s?.cpuTemp)}>
            {s && s.cpuTemp === null && range === '5m' ? (
              <p className="grid h-full place-items-center rounded-2xl border border-dashed border-line text-[12.5px] text-subtle">Geen temperatuursensor gevonden op deze server.</p>
            ) : (
              <TimeChart label="Processortemperatuur" points={points} max={100} format={(v) => celsius(v)} formatTime={formatTime} empty={empty} series={[{ key: 'temp', label: 'Processor', color: 'var(--series-1)', value: (p: HistoryPoint) => p.temp }]} />
            )}
          </ChartCard>
          <ChartCard icon={<Network />} title="Netwerk" now={s ? `↓ ${bits(s.network.rxPerSec)} · ↑ ${bits(s.network.txPerSec)}` : '–'}>
            <NetworkChart points={points} formatTime={formatTime} />
          </ChartCard>
        </Deck>
      )}

      {tab === 'storage' && (
        <Deck className="grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] grid-rows-2" labels={['Schijven', 'In gebruik', 'Schijfactiviteit']}>
          <div className="row-span-2 flex min-h-0 flex-col [&>*]:flex-1">
            <DisksCard />
          </div>
          <DisksWidget />
          <ChartCard icon={<Activity />} title="Schijfactiviteit" now={s ? `lezen ${rate(s.disk.readPerSec)} · schrijven ${rate(s.disk.writePerSec)}` : '–'}>
            <TimeChart
              label="Schijfactiviteit"
              points={points}
              format={(v) => rate(v)}
              formatTime={formatTime}
              empty={empty}
              series={[
                { key: 'read', label: 'Lezen', color: 'var(--series-1)', value: (p: HistoryPoint) => p.read },
                { key: 'write', label: 'Schrijven', color: 'var(--series-2)', value: (p: HistoryPoint) => p.write },
              ]}
            />
          </ChartCard>
        </Deck>
      )}

      {tab === 'processes' && <ProcessesCard />}

      {tab === 'system' && (
        <Deck className="grid-cols-2 grid-rows-2" labels={['Systeem', 'Per kern', 'Netwerkkaarten', 'Onderhoud']}>
          <SystemWidget />
          <CoresWidget />
          <NetworkCardsCard />
          <MaintenanceCard />
        </Deck>
      )}
    </>
  );
}

/** Knoppenrij om tussen een paar keuzes te wisselen. */
function Segmented<T extends string>({ label, value, onChange, options, small }: { label: string; value: T; onChange: (v: T) => void; options: { id: T; label: string }[]; small?: boolean }) {
  return (
    <div className="inline-flex max-w-full overflow-x-auto rounded-full bg-sunken p-1 [scrollbar-width:none]" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn(
            'shrink-0 rounded-full font-medium whitespace-nowrap transition-colors',
            small ? 'h-7 px-3 text-[12.5px]' : 'h-8 px-4 text-[13px]',
            value === o.id ? 'bg-brand text-white shadow-[0_6px_14px_-8px_var(--accent)]' : 'text-muted hover:text-fg',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function ChartCard({ icon, title, now, children }: { icon: ReactNode; title: string; now: string; children: ReactNode }) {
  return (
    <Card className="h-full">
      <CardHeader icon={icon} title={title} description={<span className="tabular">Nu: <span className="font-semibold text-fg">{now}</span></span>} />
      <CardBody className="overflow-hidden pt-3">{children}</CardBody>
    </Card>
  );
}

// ---------------------------------------------------------------- netwerkkaarten

function NetworkCardsCard() {
  const { data } = useSystemInfo();
  const { snapshot } = useLive();
  return (
    <Card className="h-full">
      <CardHeader icon={<Network />} title="Netwerkkaarten" description="Adressen en snelheid per aansluiting" />
      <CardBody>
        {!data ? (
          <div className="h-24 animate-pulse rounded-2xl bg-sunken" />
        ) : (
          <ul className="divide-y divide-line">
            {data.networkCards.map((c) => {
              const live = snapshot?.network.interfaces.find((i) => i.name === c.name);
              return (
                <li key={c.name} className="py-2.5 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[13px] font-medium">{c.name}</span>
                    <Badge tone={c.up ? 'success' : 'neutral'} dot>
                      {c.up ? 'Verbonden' : 'Niet verbonden'}
                    </Badge>
                    {c.virtual && <Badge>virtueel</Badge>}
                    {c.speed && <span className="text-[12px] text-subtle">{c.speed >= 1000 ? `${c.speed / 1000} Gbit/s` : `${c.speed} Mbit/s`}</span>}
                  </div>
                  <p className="mt-1 text-[12px] break-all text-muted tabular">{c.addresses.join(' · ') || 'geen adres'}</p>
                  {live && (
                    <p className="mt-0.5 text-[11.5px] text-subtle tabular">
                      ↓ {bits(live.rxPerSec)} · ↑ {bits(live.txPerSec)} · totaal {bytes(live.rxTotal)} / {bytes(live.txTotal)}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

// ---------------------------------------------------------------- schijven en partities

function DisksCard() {
  const { data, isError } = useDisks();
  return (
    <Card className="h-full">
      <CardHeader icon={<HardDrive />} title="Schijven" description="Elke schijf met haar partities" />
      <CardBody className="space-y-2.5">
        {isError && <p className="text-[13px] text-subtle">Schijven konden niet gelezen worden.</p>}
        {!data && !isError && <div className="h-32 animate-pulse rounded-2xl bg-sunken" />}
        {data?.map((d) => <DiskRow key={d.path} disk={d} />)}
      </CardBody>
    </Card>
  );
}

function DiskRow({ disk }: { disk: BlockDevice }) {
  const parts = disk.children;
  const unallocated = disk.unallocated ?? 0;
  return (
    <div className="glass-tile rounded-2xl p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[13px] font-semibold">{disk.name}</span>
        <Badge tone="accent">{disk.media === 'ssd' ? 'SSD' : disk.media === 'hdd' ? 'HDD' : 'Schijf'}</Badge>
        {disk.transport && <Badge>{disk.transport.toUpperCase()}</Badge>}
        <span className="ml-auto text-[13px] font-medium tabular">{bytes(disk.size)}</span>
      </div>
      {disk.model && <p className="mt-0.5 text-[12px] text-subtle">{disk.model}</p>}

      {/* Verdeling van de schijf: elke partitie een stuk, met een 2px tussenruimte. */}
      <div className="mt-3 flex h-3 gap-0.5 overflow-hidden rounded-full" aria-hidden>
        {parts.map((p) => (
          <div key={p.path} className="h-full rounded-sm bg-accent/70 first:rounded-l-full last:rounded-r-full" style={{ flexGrow: p.size }} />
        ))}
        {unallocated > disk.size * 0.005 && <div className="h-full rounded-r-full bg-line-strong" style={{ flexGrow: unallocated }} />}
      </div>

      <ul className="mt-2.5 space-y-1 text-[12.5px]">
        {parts.map((p) => (
          <li key={p.path} className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span className="font-mono text-muted">{p.name}</span>
            <span className="text-subtle">{p.fsType ?? 'geen bestandssysteem'}</span>
            <span className="text-subtle">{p.mount ?? 'niet gekoppeld'}</span>
            <span className="ml-auto tabular text-muted">
              {p.used !== null ? `${bytes(p.used)} / ` : ''}
              {bytes(p.size)}
            </span>
          </li>
        ))}
        {unallocated > disk.size * 0.005 && (
          <li className="flex items-center gap-3 text-subtle">
            <span>Niet ingedeelde ruimte</span>
            <span className="ml-auto tabular">{bytes(unallocated)}</span>
          </li>
        )}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- processen

type SortKey = 'cpu' | 'memory' | 'name';

function ProcessesCard() {
  const { data, isError } = useProcesses();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('cpu');
  const q = useDeferredValue(query.trim().toLowerCase());

  const list = (data?.processes ?? [])
    .filter((p) => !q || p.name.toLowerCase().includes(q) || p.command.toLowerCase().includes(q) || String(p.pid) === q || p.user.toLowerCase() === q)
    .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : b[sort] - a[sort]))
    .slice(0, 60);

  const header = (key: SortKey, label: string, className?: string) => (
    <th className={cn('px-2 py-2 font-medium', className)} aria-sort={sort === key ? (key === 'name' ? 'ascending' : 'descending') : undefined}>
      <button onClick={() => setSort(key)} className={cn('hover:text-fg', sort === key && 'text-fg')}>
        {label}
      </button>
    </th>
  );

  return (
    <Card className="flex-1">
      <CardHeader
        icon={<Gauge />}
        title="Processen"
        description={data ? `${data.total} processen, de drukste bovenaan` : 'Wat er nu draait'}
        action={
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Zoek op naam, gebruiker of PID" className={cn(inputClass, 'h-9 pl-9 text-[13.5px]')} aria-label="Processen zoeken" />
          </div>
        }
      />
      <CardBody>
        {isError ? (
          <p className="text-[13px] text-subtle">Processen konden niet gelezen worden.</p>
        ) : !data ? (
          <div className="h-40 animate-pulse rounded-2xl bg-sunken" />
        ) : (
          <div className="-mx-2 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-[13px]">
              <thead className="sticky top-0 z-10 bg-surface-solid text-[12px] text-subtle">
                <tr className="border-b border-line">
                  {header('name', 'Naam')}
                  <th className="px-2 py-2 font-medium">Gebruiker</th>
                  <th className="px-2 py-2 font-medium">PID</th>
                  {header('cpu', 'Processor', 'text-right')}
                  {header('memory', 'Geheugen', 'text-right')}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.map((p) => (
                  <tr key={p.pid} className="hover:bg-sunken">
                    <td className="max-w-[22rem] px-2 py-1.5">
                      <p className="truncate font-medium text-fg">{p.name}</p>
                      <p className="truncate font-mono text-[11px] text-subtle" title={p.command}>
                        {p.command}
                      </p>
                    </td>
                    <td className="px-2 py-1.5 text-muted">{p.user}</td>
                    <td className="px-2 py-1.5 font-mono text-[12px] text-subtle">{p.pid}</td>
                    <td className="px-2 py-1.5 text-right tabular">{percent(p.cpu, 1)}</td>
                    <td className="px-2 py-1.5 text-right tabular">{bytes(p.memory)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {list.length === 0 && <p className="py-6 text-center text-[13px] text-subtle">Geen processen gevonden voor “{query}”.</p>}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

// ---------------------------------------------------------------- onderhoud

function MaintenanceCard() {
  return (
    <Card className="h-full">
      <CardHeader
        icon={<Wrench />}
        title="Onderhoud"
        description="Updates, opruimen en herstarten"
        action={<Badge>fase 3</Badge>}
      />
      <CardBody className="pt-3 text-[13px] text-muted">
        Deze knoppen veranderen echt iets aan je server. Ze komen er samen met de terminal, met een extra bevestiging en een logboek van wat er gebeurde.
      </CardBody>
    </Card>
  );
}
