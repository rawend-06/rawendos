import { Link } from '@tanstack/react-router';
import { Activity, ArrowDown, ArrowUp, ChartColumn, Copy, ExternalLink, Gauge, Globe, History, House, Lock, MonitorSmartphone, Network, Plus, RefreshCw, Router, Search, Settings2, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { domainSchema, networkSettingsSchema, type Listener, type NetworkSettings, type PingPoint, type SpeedTest, type WatchedDomain } from '@rawendos/shared';
import { BarChart } from '@/components/charts/BarChart';
import { BarMeter } from '@/components/charts/Meter';
import { TimeChart } from '@/components/charts/TimeChart';
import { Deck } from '@/components/layout/Deck';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Field, inputClass } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { toast } from '@/components/ui/Toaster';
import { useContainers } from '@/features/hosting/queries';
import { useLive } from '@/features/live/live';
import { dayMonth, dayMonthLong } from '@/features/personal/format';
import { SourceBadge } from '@/features/server/SourceBadge';
import { NetworkChart } from '@/features/server/widgets';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { bits, bytes, clockTime, decimal, percent, relativeTime, shortDateTime } from '@/lib/format';
import { copyText, InfoRow, LoadError, mbit, ms, parseNumber, Skeleton, Stat, toInput } from './parts';
import { useListeners, useNetwork, useNetworkSettings, usePing, useSpeedTest, useWatchedDomain, useWatchedDomains, type PingRange } from './queries';

type Tab = 'overview' | 'speed' | 'services';
const tabs: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overzicht' },
  { id: 'speed', label: 'Snelheid' },
  { id: 'services', label: 'Domeinen en poorten' },
];

export function NetworkPage() {
  const [tab, setTab] = useState<Tab>('overview');
  return (
    <>
      <PageHeader
        title="Netwerk"
        description="Verkeer, verbinding, snelheid, domeinen en open poorten."
        actions={
          <>
            <SourceBadge />
            <Link to="/apparaten">
              <Button size="sm" icon={<MonitorSmartphone className="size-4" />}>
                Toestellen
              </Button>
            </Link>
          </>
        }
      />
      <div className="mb-3 shrink-0">
        <Segmented label="Onderdeel" value={tab} onChange={setTab} options={tabs} />
      </div>
      {tab === 'overview' && (
        <Deck className="grid-cols-2 grid-rows-2" labels={['Verbinding', 'Verkeer nu', 'Verkeer per dag', 'Ping']}>
          <ConnectionCard />
          <LiveTrafficCard />
          <TrafficCard />
          <PingCard />
        </Deck>
      )}
      {tab === 'speed' && (
        <Deck className="grid-cols-2 grid-rows-[1.2fr_1fr]" labels={['Snelheidstest', 'Vorige tests', 'Binnenshuis']}>
          <SpeedCard />
          <div className="row-span-2 flex min-h-0 flex-col [&>*]:flex-1">
            <SpeedHistoryCard />
          </div>
          <IndoorCard />
        </Deck>
      )}
      {tab === 'services' && (
        <Deck className="grid-cols-2" labels={['Domeinen', 'Poorten']}>
          <DomainsCard />
          <PortsCard />
        </Deck>
      )}
    </>
  );
}

// ---------------------------------------------------------------- overzicht

function ConnectionCard() {
  const { data, error } = useNetwork();
  const i = data?.info;
  return (
    <Card className="h-full">
      <CardHeader
        icon={<Router />}
        title="Verbinding"
        description={data?.settings.provider || 'Je server en je modem'}
        action={
          data && (
            <Badge tone={data.online === null ? 'neutral' : data.online ? 'success' : 'danger'} dot>
              {data.online === null ? 'Nog niet gemeten' : data.online ? 'Internet werkt' : 'Geen internet'}
            </Badge>
          )
        }
      />
      <CardBody className="divide-y divide-line">
        {!i ? (
          error ? (
            <LoadError error={error} />
          ) : (
            <Skeleton />
          )
        ) : (
          <>
            <InfoRow label="Publiek adres" value={i.publicIp} copy />
            <InfoRow label="Adres van je server" value={i.localIp} copy />
            <InfoRow label="Modem" value={i.gateway} copy />
            <InfoRow label="Linksnelheid" value={i.linkSpeed ? `${mbit(i.linkSpeed)}${i.iface ? ` (${i.iface})` : ''}` : i.iface} />
            <InfoRow label="DNS" value={i.dns.join(', ') || null} />
          </>
        )}
      </CardBody>
    </Card>
  );
}

function LiveTrafficCard() {
  const { snapshot, points } = useLive();
  const n = snapshot?.network;
  return (
    <Card className="h-full">
      <CardHeader icon={<Activity />} title="Verkeer nu" description={<span className="tabular">{n ? `↓ ${bits(n.rxPerSec)} · ↑ ${bits(n.txPerSec)}` : 'Wachten op metingen…'}</span>} />
      <CardBody className="overflow-hidden">
        <NetworkChart points={points} formatTime={(t) => clockTime(t, true)} />
      </CardBody>
    </Card>
  );
}

function TrafficCard() {
  const { data, error } = useNetwork();
  const total = (d: { rx: number; tx: number }) => bytes(d.rx + d.tx);
  return (
    <Card className="h-full">
      <CardHeader icon={<ChartColumn />} title="Verkeer per dag" description={data ? <span className="tabular">Vandaag {total(data.today)} · deze maand {total(data.month)}</span> : 'Laatste 30 dagen'} />
      <CardBody className="overflow-hidden">
        {!data ? (
          error ? (
            <LoadError error={error} />
          ) : (
            <Skeleton />
          )
        ) : (
          <BarChart
            label="Verkeer per dag, laatste 30 dagen"
            format={(v) => bytes(v)}
            highlight={data.today.day}
            every={7}
            bars={data.days.map((d) => ({ key: d.day, tick: dayMonth(d.day), label: dayMonthLong(d.day), value: d.rx + d.tx, detail: `↓ ${bytes(d.rx)} · ↑ ${bytes(d.tx)}` }))}
          />
        )}
      </CardBody>
    </Card>
  );
}

const pingRanges: { id: PingRange; label: string }[] = [
  { id: '1h', label: '1 uur' },
  { id: '24h', label: '24 uur' },
  { id: '7d', label: '7 dagen' },
];
const pingSeries = [
  { key: 'internet', label: 'Internet', color: 'var(--series-1)', value: (p: PingPoint) => p.internet },
  { key: 'gateway', label: 'Modem', color: 'var(--series-2)', value: (p: PingPoint) => p.gateway },
];

function PingCard() {
  const [range, setRange] = useState<PingRange>('1h');
  const { data } = useNetwork();
  const ping = usePing(range);
  const points = ping.data ?? [];
  const loss = points.length ? points.reduce((a, p) => a + p.loss, 0) / points.length : null;
  return (
    <Card className="h-full">
      <CardHeader
        icon={<Gauge />}
        title="Ping"
        description={<span className="tabular">{ms(data?.ping?.internet)} · {percent(loss, 1)} verlies</span>}
        action={<Segmented small label="Periode" value={range} onChange={setRange} options={pingRanges} />}
      />
      <CardBody className="overflow-hidden">
        <TimeChart label="Ping" points={points} series={pingSeries} format={(v) => ms(v)} formatTime={range === '7d' ? shortDateTime : (t) => clockTime(t)} empty="Elke minuut komt er een meting bij." />
      </CardBody>
    </Card>
  );
}

// ---------------------------------------------------------------- snelheid

function SpeedCard() {
  const { data } = useNetwork();
  const speed = useSpeedTest();
  const [editing, setEditing] = useState(false);
  const last = speed.data?.tests[0];
  const s = data?.settings;

  return (
    <Card className="h-full">
      <CardHeader
        icon={<Gauge />}
        title="Snelheidstest"
        description={speed.running ? 'Bezig, dit duurt zo’n 20 seconden…' : last ? `Laatste test ${relativeTime(last.t)}` : 'Meet de internetsnelheid van je server'}
        action={
          <Button variant="primary" size="sm" loading={speed.running} onClick={speed.start}>
            {last ? 'Opnieuw testen' : 'Test starten'}
          </Button>
        }
      />
      <CardBody className="flex flex-col gap-3">
        {speed.data?.error && !speed.running && <p className="rounded-xl bg-danger/10 px-3 py-2 text-[13px] text-danger">{speed.data.error}</p>}
        <div className="grid grid-cols-3 gap-2">
          <Stat label="Downloaden" value={last ? mbit(last.down) : '–'} />
          <Stat label="Uploaden" value={last ? mbit(last.up) : '–'} />
          <Stat label="Ping" value={ms(last?.ping)} />
        </div>
        {s && (s.down || s.up) ? (
          <div className="space-y-3">
            {s.down && <Compare label="Download" value={last?.down ?? null} paid={s.down} />}
            {s.up && <Compare label="Upload" value={last?.up ?? null} paid={s.up} />}
          </div>
        ) : (
          <p className="text-[13px] text-muted">Vul je internetabonnement in om te zien of je krijgt waarvoor je betaalt.</p>
        )}
        <Button size="sm" variant="ghost" className="mt-auto self-start" icon={<Settings2 className="size-4" />} onClick={() => setEditing(true)} disabled={!s}>
          {s?.down || s?.up ? `Abonnement${s.provider ? ` bij ${s.provider}` : ''} wijzigen` : 'Abonnement invullen'}
        </Button>
        {s && <SubscriptionDialog open={editing} onOpenChange={setEditing} settings={s} />}
      </CardBody>
    </Card>
  );
}

function Compare({ label, value, paid }: { label: string; value: number | null; paid: number }) {
  const pct = value === null ? 0 : (value / paid) * 100;
  const good = pct >= 80;
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[13px]">
        <span className="text-muted">
          {label}: je betaalt voor {mbit(paid)}
        </span>
        {value !== null && (
          <span className={cn('font-medium tabular', good ? 'text-success' : 'text-warning')}>
            {percent(pct)} {good ? 'in orde' : 'lager dan beloofd'}
          </span>
        )}
      </div>
      <BarMeter value={pct} level={value === null || good ? 'ok' : 'warning'} tone="green" />
    </div>
  );
}

function SubscriptionDialog({ open, onOpenChange, settings }: { open: boolean; onOpenChange: (v: boolean) => void; settings: NetworkSettings }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Internetabonnement" description="De snelheden staan op je factuur of op de site van je provider.">
      <SubscriptionForm settings={settings} onDone={() => onOpenChange(false)} />
    </Dialog>
  );
}

function SubscriptionForm({ settings, onDone }: { settings: NetworkSettings; onDone: () => void }) {
  const save = useNetworkSettings();
  const [provider, setProvider] = useState(settings.provider);
  const [down, setDown] = useState(toInput(settings.down));
  const [up, setUp] = useState(toInput(settings.up));
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = networkSettingsSchema.safeParse({ ...settings, provider, down: parseNumber(down), up: parseNumber(up) });
    if (!parsed.success) return setError(parsed.error.issues[0]!.message);
    save.mutate(parsed.data, { onSuccess: onDone, onError: (err) => setError(errorMessage(err)) });
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Provider" value={provider} maxLength={40} onChange={(e) => setProvider(e.target.value)} placeholder="bv. Telenet of Proximus" />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Download (Mbit/s)" inputMode="decimal" value={down} onChange={(e) => setDown(e.target.value)} placeholder="500" />
        <Field label="Upload (Mbit/s)" inputMode="decimal" value={up} onChange={(e) => setUp(e.target.value)} placeholder="40" />
      </div>
      {error && <p className="text-[13px] text-danger">{error}</p>}
      <Button type="submit" variant="primary" className="w-full" loading={save.isPending}>
        Bewaren
      </Button>
    </form>
  );
}

const speedSeries = [
  { key: 'down', label: 'Download', color: 'var(--series-1)', value: (t: SpeedTest) => t.down },
  { key: 'up', label: 'Upload', color: 'var(--series-2)', value: (t: SpeedTest) => t.up },
];

function SpeedHistoryCard() {
  const { data } = useSpeedTest();
  const tests = data?.tests ?? [];
  return (
    <Card className="h-full">
      <CardHeader icon={<History />} title="Vorige tests" description={tests.length ? `${tests.length} ${tests.length === 1 ? 'test' : 'tests'} bewaard` : 'Nog geen tests'} />
      <CardBody className="flex flex-col gap-3 overflow-hidden">
        <div className="h-[45%] shrink-0">
          <TimeChart label="Snelheidstests" points={[...tests].reverse()} series={speedSeries} format={mbit} formatTime={shortDateTime} empty="Vanaf twee tests zie je hier het verloop." />
        </div>
        <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto [scrollbar-width:thin]">
          {tests.map((t) => (
            <li key={t.id} className="flex items-center gap-3 py-2 text-[13px] tabular">
              <span className="min-w-0 flex-1 truncate text-muted">{shortDateTime(t.t)}</span>
              {t.source === 'demo' && <Badge tone="warning">demo</Badge>}
              <span className="flex items-center gap-1">
                <ArrowDown className="size-3.5 text-subtle" /> {decimal(t.down, 0)}
              </span>
              <span className="flex items-center gap-1">
                <ArrowUp className="size-3.5 text-subtle" /> {decimal(t.up, 0)}
              </span>
              <span className="w-14 text-right text-muted">{ms(t.ping)}</span>
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

const OST_COMMAND = 'docker run -d --restart unless-stopped --name openspeedtest -p 3010:3000 openspeedtest/latest';

/** Snelheid tussen jouw toestel en de server: OpenSpeedTest draait in een eigen container. */
function IndoorCard() {
  const { data } = useNetwork();
  const containers = useContainers();
  const found = containers.data?.containers.find((c) => c.image.toLowerCase().includes('openspeedtest') && c.state === 'running');
  const port = found?.ports.map((p) => /(\d+)->3000\/tcp$/.exec(p)?.[1]).find(Boolean);
  const url = port && data?.info.localIp ? `http://${data.info.localIp}:${port}` : null;
  return (
    <Card className="h-full">
      <CardHeader icon={<House />} title="Snelheid binnenshuis" description="Van dit toestel naar je server, via OpenSpeedTest" />
      <CardBody className="space-y-3 text-[13.5px] text-muted">
        {url ? (
          <>
            <p>OpenSpeedTest draait op je server. Hiermee meet je of je wifi of je kabel de rem is. Dit werkt alleen als je thuis bent.</p>
            <a href={url} target="_blank" rel="noreferrer" className="inline-block">
              <Button variant="primary" size="sm" icon={<ExternalLink className="size-4" />}>
                Test openen
              </Button>
            </a>
          </>
        ) : (
          <>
            <p>OpenSpeedTest draait nog niet op je server. Start het met deze opdracht in de terminal; daarna verschijnt hier de knop om te testen.</p>
            <div className="flex items-center gap-2 rounded-xl bg-sunken py-1.5 pr-1.5 pl-3">
              <code className="min-w-0 flex-1 overflow-x-auto font-mono text-[12px] whitespace-nowrap text-fg [scrollbar-width:none]">{OST_COMMAND}</code>
              <Button size="icon" variant="ghost" aria-label="Opdracht kopiëren" icon={<Copy className="size-4" />} onClick={() => void copyText(OST_COMMAND)} />
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}

// ---------------------------------------------------------------- domeinen en poorten

function DomainsCard() {
  const { data, error } = useWatchedDomains();
  const network = useNetwork();
  const save = useNetworkSettings();
  const [text, setText] = useState('');
  const settings = network.data?.settings;

  const store = (domains: string[], done: () => void) => settings && save.mutate({ ...settings, domains }, { onSuccess: done, onError: (e) => toast.error(errorMessage(e)) });
  const add = (e: FormEvent) => {
    e.preventDefault();
    const parsed = domainSchema.safeParse(text);
    if (!parsed.success) return toast.error(parsed.error.issues[0]!.message);
    if (data?.some((d) => d.domain === parsed.data)) return toast.error('Dit domein staat al in de lijst.');
    store([...(settings?.domains ?? []), parsed.data], () => setText(''));
  };

  return (
    <Card className="h-full">
      <CardHeader icon={<Globe />} title="Domeinen en https" description="Bereikbaar, en is het certificaat nog geldig?" />
      <CardBody className="space-y-2">
        {error && <LoadError error={error} />}
        {data?.map((d) => (
          <DomainRow key={d.domain} item={d} publicIp={network.data?.info.publicIp ?? null} onRemove={d.site === null && settings ? () => store(settings.domains.filter((x) => x !== d.domain), () => toast.success(`${d.domain} is uit de lijst.`)) : undefined} />
        ))}
        {!data && !error && <Skeleton />}
        {data?.length === 0 && <p className="py-4 text-center text-[13px] text-muted">Nog geen domeinen.</p>}
      </CardBody>
      <form onSubmit={add} className="flex shrink-0 gap-2 px-4 pb-4 sm:px-5">
        <input aria-label="Domein toevoegen" placeholder="voorbeeld.be" autoCapitalize="none" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} className={inputClass} />
        <Button type="submit" size="icon" variant="primary" aria-label="Toevoegen" disabled={!settings} loading={save.isPending} icon={<Plus className="size-5" />} />
      </form>
    </Card>
  );
}

function DomainRow({ item, publicIp, onRemove }: { item: WatchedDomain; publicIp: string | null; onRemove?: () => void }) {
  const check = useWatchedDomain(item.domain);
  const c = check.data;
  const days = c?.certExpires ? Math.floor((c.certExpires - Date.now()) / 86_400_000) : null;
  const elsewhere = c?.dnsOk && publicIp && !c.addresses.includes(publicIp);
  const notes = [
    item.site ? `Website ${item.site}` : null,
    c?.error,
    days !== null ? `certificaat nog ${days} ${days === 1 ? 'dag' : 'dagen'} geldig` : null,
    // In de demo is het publieke adres verzonnen.
    elsewhere && !publicIp.startsWith('203.0.113.') ? `wijst naar ${c.addresses[0]}, niet naar jouw adres` : null,
  ].filter(Boolean);
  return (
    <div className="glass-tile flex items-center gap-2.5 rounded-2xl py-2 pr-1.5 pl-3">
      <div className="min-w-0 flex-1">
        <a href={`https://${item.domain}`} target="_blank" rel="noreferrer" className="block truncate text-[13.5px] font-medium hover:text-accent">
          {item.domain}
        </a>
        <p className="text-[12px] text-subtle">{check.isError ? errorMessage(check.error) : notes.join(' · ') || 'Controleren…'}</p>
      </div>
      {c && (
        <Badge tone={!c.httpsOk ? 'danger' : days !== null && days < 14 ? 'warning' : 'success'} dot>
          {!c.httpsOk ? 'Werkt niet' : days !== null && days < 14 ? 'Verloopt bijna' : 'In orde'}
        </Badge>
      )}
      <Button size="icon" variant="ghost" aria-label={`${item.domain} opnieuw controleren`} loading={check.isFetching} icon={<RefreshCw className="size-4" />} onClick={() => void check.refetch()} />
      {onRemove && <Button size="icon" variant="ghost" aria-label={`${item.domain} verwijderen`} icon={<Trash2 className="size-4" />} onClick={onRemove} />}
    </div>
  );
}

/** Bekende poorten met een gewone naam. */
const knownPorts: Record<number, string> = { 22: 'SSH', 53: 'DNS', 80: 'Websites (http)', 443: 'Websites (https)', 631: 'Printer (CUPS)', 3306: 'MySQL', 4000: 'RawendOS', 4100: 'RawendOS-agent', 5432: 'PostgreSQL', 6379: 'Redis', 8096: 'Jellyfin', 25565: 'Minecraft', 41641: 'Tailscale' };
export const serviceName = (l: Listener) => l.container ?? knownPorts[l.port] ?? l.process ?? 'Onbekend';

function PortsCard() {
  const { data, error } = useListeners();
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const list = (data ?? []).filter((l) => !needle || [String(l.port), l.process, l.container, serviceName(l)].some((v) => v?.toLowerCase().includes(needle)));
  return (
    <Card className="h-full">
      <CardHeader icon={<Network />} title="Diensten en poorten" description={data ? `${data.filter((l) => !l.localOnly).length} bereikbaar in je netwerk, ${data.filter((l) => l.localOnly).length} alleen op de server` : 'Wat er op je server luistert'} />
      <div className="relative shrink-0 px-4 pt-3 sm:px-5">
        <Search className="pointer-events-none absolute top-1/2 left-8 mt-1.5 size-4 -translate-y-1/2 text-subtle" />
        <input aria-label="Poorten zoeken" placeholder="Zoek op poort of programma" value={q} onChange={(e) => setQ(e.target.value)} className={cn(inputClass, 'h-10 pl-10')} />
      </div>
      <CardBody>
        {error ? (
          <LoadError error={error} />
        ) : !data ? (
          <Skeleton />
        ) : list.length === 0 ? (
          <p className="py-6 text-center text-[13px] text-muted">Niets gevonden.</p>
        ) : (
          <ul className="divide-y divide-line">
            {list.map((l) => (
              <li key={`${l.proto}${l.port}`} className="flex items-center gap-3 py-2">
                <span className="w-16 shrink-0 text-[14px] font-semibold tabular">{l.port}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium">{serviceName(l)}</span>
                  <span className="block truncate text-[12px] text-subtle">{[l.proto.toUpperCase(), l.container ? 'container' : l.process].filter(Boolean).join(' · ')}</span>
                </span>
                {l.localOnly ? (
                  <Badge>
                    <Lock className="size-3" /> Alleen op de server
                  </Badge>
                ) : (
                  <Badge tone="accent">In je netwerk</Badge>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
