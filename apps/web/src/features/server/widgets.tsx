import { Link } from '@tanstack/react-router';
import { ArrowDown, ArrowRight, ArrowUp, Cpu, HardDrive, Info, Network, Server } from 'lucide-react';
import type { FilesystemUsage, HistoryPoint, SiteStatus } from '@rawendos/shared';
import { BarMeter, levelLabel, levelOf, RingMeter, type Level } from '@/components/charts/Meter';
import { Sparkline } from '@/components/charts/Sparkline';
import { TimeChart } from '@/components/charts/TimeChart';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { OrbitScene, type OrbitNode } from '@/components/visual/OrbitScene';
import { useContainers, useSites } from '@/features/hosting/queries';
import { useLive } from '@/features/live/live';
import { cn } from '@/lib/cn';
import { toneClass, type Tone } from '@/components/ui/Tile';
import { bits, bytes, celsius, clockTime, decimal, duration, percent } from '@/lib/format';
import { useSystemInfo } from './queries';
import { SourceBadge } from './SourceBadge';

/** Lege plaatsen rond de server zolang er nog geen websites zijn. */
const emptySlots: OrbitNode[] = [
  { id: 'w1', angle: -30, ring: 1, label: 'Website', tone: 'muted' },
  { id: 'w2', angle: 90, ring: 1, label: 'Website', tone: 'muted' },
  { id: 'w3', angle: 210, ring: 1, label: 'Website', tone: 'muted' },
];

const siteTone: Record<SiteStatus, OrbitNode['tone']> = { online: 'success', offline: 'danger', maintenance: 'warning', stopped: 'muted', 'no-domain': 'accent', unknown: 'accent' };

/** Je websites op de binnenste baan (met naam), draaiende containers als stipjes op de buitenste. */
function useOrbitNodes(): OrbitNode[] {
  const sites = useSites();
  const containers = useContainers();
  const list = sites.data ?? [];
  const named = list.slice(0, 5);
  const nodes: OrbitNode[] = named.length
    ? named.map((s, i) => ({ id: `s-${s.name}`, angle: -30 + (360 / named.length) * i, ring: 1, label: s.name, tone: siteTone[s.status] }))
    : [...emptySlots];
  const running = (containers.data?.containers ?? []).filter((c) => c.state === 'running').slice(0, 10);
  running.forEach((c, i) => nodes.push({ id: `c-${c.id}-${i}`, angle: 15 + (360 / running.length) * i, ring: 2, tone: 'accent' }));
  return nodes;
}

export const rootFilesystem = (list: FilesystemUsage[]) => list.find((f) => f.mount === '/') ?? list[0] ?? null;
const pct = (used: number, size: number) => (size > 0 ? (used / size) * 100 : 0);

function NoData({ className }: { className?: string }) {
  const { status } = useLive();
  return (
    <p className={cn('rounded-2xl border border-dashed border-line px-4 py-6 text-center text-[13px] text-subtle', className)}>
      {status && !status.online ? (status.error ?? 'De server antwoordt niet.') : 'Wachten op de eerste meting…'}
    </p>
  );
}

// ---------------------------------------------------------------- de kern: server in het midden

export function ServerWidget() {
  const { snapshot, points, status } = useLive();
  const system = useSystemInfo();
  const fs = snapshot ? rootFilesystem(snapshot.filesystems) : null;
  const memPct = snapshot ? pct(snapshot.memory.used, snapshot.memory.total) : null;
  const fsPct = fs ? pct(fs.used, fs.size) : null;
  const recent = points.slice(-40);
  const online = !!status?.online;
  const orbit = useOrbitNodes();

  const meters: { key: string; label: string; tone: Tone; value: number | null; level: Level; display: string; sub: string; trend: number[]; max?: number }[] = [
    {
      key: 'cpu',
      label: 'Processor',
      tone: 'blue',
      value: snapshot?.cpu.usage ?? null,
      level: levelOf(snapshot?.cpu.usage ?? null, 75, 90),
      display: percent(snapshot?.cpu.usage),
      sub: snapshot ? `belasting ${decimal(snapshot.cpu.load[0])}` : '–',
      trend: recent.map((p) => p.cpu),
      max: 100,
    },
    {
      key: 'mem',
      label: 'Geheugen',
      tone: 'blue',
      value: memPct,
      level: levelOf(memPct, 80, 90),
      display: percent(memPct),
      sub: snapshot ? `${bytes(snapshot.memory.used)} van ${bytes(snapshot.memory.total, 0)}` : '–',
      trend: recent.map((p) => p.mem),
      max: 100,
    },
    {
      key: 'temp',
      label: 'Temperatuur',
      tone: 'orange',
      // Schaal 20-100 °C op de ring.
      value: snapshot?.cpuTemp == null ? null : ((snapshot.cpuTemp - 20) / 80) * 100,
      level: levelOf(snapshot?.cpuTemp ?? null, 75, 85),
      display: celsius(snapshot?.cpuTemp),
      sub: snapshot?.cpuTemp == null ? 'geen sensor' : 'processor',
      trend: recent.map((p) => p.temp ?? 0),
    },
    {
      key: 'disk',
      label: 'Opslag',
      tone: 'blue',
      value: fsPct,
      level: levelOf(fsPct, 80, 90),
      display: percent(fsPct),
      sub: fs ? `${bytes(fs.free, 0)} vrij` : '–',
      trend: [],
    },
  ];

  return (
    <Card className="h-full">
      <CardHeader
        icon={<Server />}
        title={system.data?.hostname ?? 'Je server'}
        description={snapshot ? `Aan sinds ${duration(snapshot.uptime)}` : 'Processor, geheugen, temperatuur en opslag, live.'}
        action={
          <div className="flex items-center gap-2">
            <SourceBadge />
            <Link to="/server" className="hidden h-8 items-center gap-1 rounded-full bg-accent-soft px-3 text-[12.5px] font-medium text-accent hover:bg-[var(--brand-2)] hover:text-white sm:flex">
              Details <ArrowRight className="size-3.5" />
            </Link>
          </div>
        }
      />
      <div className="@container grid min-h-0 flex-1 gap-3 overflow-hidden px-4 pt-3 pb-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:px-5">
        {/* de kern: zo groot als de hoogte toelaat, maar met genoeg breedte voor de namen bij de meters */}
        <div className="mx-auto hidden aspect-square h-full max-h-[min(300px,34cqw)] min-h-0 self-center sm:block">
          <OrbitScene
            nodes={orbit}
            center={
              <div className="px-2 text-center">
                <span className={cn('mx-auto mb-1 block size-2 rounded-full', online ? 'bg-success shadow-[0_0_10px_var(--success)]' : 'bg-danger')} />
                <p className="text-[22px] leading-none font-bold tracking-[-0.03em] text-fg tabular">{percent(snapshot?.cpu.usage)}</p>
                <p className="mt-1 text-[10.5px] text-subtle">processor</p>
              </div>
            }
          />
        </div>

        <div className="grid min-h-0 grid-cols-2 grid-rows-2 gap-2 sm:gap-2.5">
          {meters.map((m) => (
            <div key={m.key} className={cn('flex min-h-0 flex-col overflow-hidden glass-tile rounded-xl p-3 max-sm:p-2.5', toneClass[m.tone])}>
              <div className="flex items-center gap-2.5 max-sm:gap-2">
                <RingMeter
                  value={m.value}
                  level={m.level}
                  tone={m.tone}
                  size={48}
                  stroke={5}
                  label={`${m.label}: ${m.display}`}
                  display={<span className="text-[11px] font-semibold tabular">{m.display}</span>}
                />
                <div className="min-w-0">
                  <p className="truncate text-[12.5px] font-semibold text-fg">{m.label}</p>
                  <p className={cn('truncate text-[11.5px]', m.level === 'ok' ? 'text-subtle' : m.level === 'warning' ? 'text-warning' : 'text-danger')}>
                    <span className={cn(m.level === 'ok' && 'max-sm:hidden')}>{snapshot ? levelLabel[m.level] : '–'} · </span>
                    <span className="tabular">{m.sub}</span>
                  </p>
                </div>
              </div>
              {m.trend.length > 1 && <Sparkline values={m.trend} max={m.max} height={22} color="var(--tone)" className="mt-auto w-full pt-1.5" />}
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- netwerk

export function NetworkWidget() {
  const { snapshot, points } = useLive();
  return (
    <Card className="h-full">
      <CardHeader icon={<Network />} title="Netwerk live" description="Afgelopen 5 minuten" />
      <CardBody className="flex flex-col overflow-hidden">
        {!snapshot ? (
          <NoData />
        ) : (
          <>
            <div className="mb-2 grid shrink-0 grid-cols-2 gap-2">
              <Rate icon={<ArrowDown />} label="Binnen" value={snapshot.network.rxPerSec} color="var(--series-1)" />
              <Rate icon={<ArrowUp />} label="Buiten" value={snapshot.network.txPerSec} color="var(--series-2)" />
            </div>
            <div className="min-h-0 flex-1">
              <NetworkChart points={points} />
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}

function Rate({ icon, label, value, color }: { icon: React.ReactNode; label: string; value: number; color: string }) {
  return (
    <div className="glass-tile rounded-2xl px-3 py-2">
      <p className="flex items-center gap-1.5 text-[12px] text-muted [&_svg]:size-3.5">
        <span className="size-2 rounded-full" style={{ background: color }} />
        {icon}
        {label}
      </p>
      <p className="text-[17px] font-semibold tracking-[-0.02em] tabular">{bits(value)}</p>
    </div>
  );
}

export function NetworkChart({ points, height, formatTime = (t: number) => clockTime(t) }: { points: HistoryPoint[]; height?: number; formatTime?: (t: number) => string }) {
  return (
    <TimeChart
      label="Netwerkverkeer"
      points={points}
      height={height}
      format={(v) => bits(v)}
      formatTime={formatTime}
      series={[
        { key: 'rx', label: 'Binnen', color: 'var(--series-1)', value: (p) => p.rx },
        { key: 'tx', label: 'Buiten', color: 'var(--series-2)', value: (p) => p.tx },
      ]}
    />
  );
}

// ---------------------------------------------------------------- schijven

export function FilesystemList({ filesystems }: { filesystems: FilesystemUsage[] }) {
  return (
    <ul className="space-y-3">
      {filesystems.map((f) => {
        const p = pct(f.used, f.size);
        const level = levelOf(p, 80, 90);
        return (
          <li key={f.mount}>
            <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[13px]">
              <span className="min-w-0 truncate font-medium text-fg">
                {f.mount} <span className="font-normal text-subtle">{f.type}</span>
              </span>
              <span className={cn('shrink-0 tabular', level === 'ok' ? 'text-muted' : level === 'warning' ? 'text-warning' : 'text-danger')}>
                {level !== 'ok' && `${levelLabel[level]} · `}
                {percent(p)}
              </span>
            </div>
            <BarMeter value={p} level={level} tone="blue" />
            <p className="mt-1 text-[11.5px] text-subtle tabular">
              {bytes(f.used)} gebruikt van {bytes(f.size)} · {bytes(f.free)} vrij
            </p>
          </li>
        );
      })}
    </ul>
  );
}

export function DisksWidget() {
  const { snapshot } = useLive();
  return (
    <Card className="h-full">
      <CardHeader icon={<HardDrive />} title="Opslag" description="Ruimte op je schijven" />
      <CardBody>{snapshot ? <FilesystemList filesystems={snapshot.filesystems} /> : <NoData />}</CardBody>
    </Card>
  );
}

// ---------------------------------------------------------------- systeem

export function SystemWidget() {
  const { snapshot } = useLive();
  const system = useSystemInfo();
  const s = system.data;
  const rows: [string, string][] = s
    ? [
        ['Naam', s.hostname],
        ['Systeem', s.os],
        ['Kernel', s.kernel],
        ['Processor', `${s.cpuModel} (${s.cpuCores} kernen, ${s.cpuThreads} threads)`],
        ['Geheugen', bytes(s.memoryTotal, 0)],
        ['Aan sinds', snapshot ? duration(snapshot.uptime) : '–'],
        ['Belasting', snapshot ? snapshot.cpu.load.map((l) => decimal(l)).join(' · ') : '–'],
      ]
    : [];
  return (
    <Card className="h-full">
      <CardHeader icon={<Info />} title="Systeem" description="Wat er in je server zit" />
      <CardBody>
        {system.isError ? (
          <NoData />
        ) : !s ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="h-5 animate-pulse rounded-lg bg-sunken" />
            ))}
          </div>
        ) : (
          <dl className="divide-y divide-line text-[13px]">
            {rows.map(([k, v]) => (
              <div key={k} className="flex gap-4 py-1.5 first:pt-0 last:pb-0">
                <dt className="w-24 shrink-0 text-subtle">{k}</dt>
                <dd className="min-w-0 break-words text-fg tabular">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </CardBody>
    </Card>
  );
}

// ---------------------------------------------------------------- processor per kern

export function CoresWidget() {
  const { snapshot } = useLive();
  return (
    <Card className="h-full">
      <CardHeader icon={<Cpu />} title="Per kern" description="Hoe druk elke kern nu is" />
      <CardBody>
        {!snapshot ? (
          <NoData />
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2">
            {snapshot.cpu.cores.map((c, i) => {
              const level = levelOf(c, 75, 90);
              return (
                <div key={i} className="glass-tile rounded-xl px-2.5 py-2">
                  <p className="text-[11px] text-subtle">Kern {i}</p>
                  <p className="text-[14px] font-semibold tabular">{percent(c)}</p>
                  <BarMeter value={c} level={level} tone="blue" className="mt-1.5 h-1.5" />
                </div>
              );
            })}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
