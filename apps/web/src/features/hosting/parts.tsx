import { ArrowDown, CircleCheck, CircleX, Copy, LoaderCircle, Pause, Play, Search, Trash2 } from 'lucide-react';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import type { Job, LogLine, SiteStatus, SiteUptime } from '@rawendos/shared';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { inputClass } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { cn } from '@/lib/cn';
import { clockTime, shortDateTime } from '@/lib/format';
import { useLiveLogs } from './queries';

// ---------------------------------------------------------------- status

const statusInfo: Record<SiteStatus, { label: string; tone: 'success' | 'danger' | 'warning' | 'neutral' | 'accent' }> = {
  online: { label: 'Online', tone: 'success' },
  offline: { label: 'Offline', tone: 'danger' },
  stopped: { label: 'Uitgezet', tone: 'neutral' },
  maintenance: { label: 'Onderhoud', tone: 'warning' },
  'no-domain': { label: 'Geen domein', tone: 'neutral' },
  unknown: { label: 'Wordt gecontroleerd', tone: 'accent' },
};

export const statusLabel = (s: SiteStatus) => statusInfo[s].label;

export function StatusBadge({ status }: { status: SiteStatus }) {
  const info = statusInfo[status];
  return (
    <Badge tone={info.tone} dot>
      {info.label}
    </Badge>
  );
}

export const kindLabel = { static: 'Gewone site', build: 'Gebouwde app', compose: 'Docker-app' } as const;
export const frameworkLabel = { vite: 'Vite', react: 'React', vue: 'Vue', angular: 'Angular', other: 'npm' } as const;

// ---------------------------------------------------------------- bereikbaarheid

/** Eén balkje per uur/periode: groen = alles goed, oranje = soms weg, rood = vaak weg, grijs = geen meting. */
export function UptimeBars({ data, range }: { data: SiteUptime | undefined; range: '24h' | '7d' | '30d' }) {
  const buckets = data?.buckets ?? [];
  const label = (t: number) => (range === '24h' ? clockTime(t) : shortDateTime(t));
  const measured = buckets.filter((b) => b.ok !== null);
  const avg = measured.length ? measured.reduce((s, b) => s + b.ok!, 0) / measured.length : null;
  return (
    <div>
      <div className="flex h-9 items-end gap-[2px]" role="img" aria-label={avg === null ? 'Nog geen metingen' : `Gemiddeld ${avg.toFixed(2)}% bereikbaar`}>
        {buckets.map((b) => (
          <div
            key={b.t}
            title={`${label(b.t)}: ${b.ok === null ? 'geen meting' : `${b.ok}% bereikbaar`}`}
            className={cn(
              'h-full min-w-0 flex-1 rounded-[3px] transition-opacity hover:opacity-70',
              b.ok === null ? 'bg-line-strong/60' : b.ok >= 99.5 ? 'bg-success/80' : b.ok >= 95 ? 'bg-warning/85' : 'bg-danger/85',
            )}
          />
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-subtle">
        <span>{buckets[0] ? label(buckets[0].t) : ''}</span>
        <span>nu</span>
      </div>
    </div>
  );
}

export const pct = (v: number | null) => (v === null ? '–' : `${v.toLocaleString('nl-BE', { maximumFractionDigits: 2 })}%`);

// ---------------------------------------------------------------- taakverslag

export function JobLog({ job, className }: { job: Job | null; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [job?.lines.length]);

  if (!job) {
    return (
      <div className={cn('flex items-center gap-2 text-[13px] text-muted', className)}>
        <LoaderCircle className="size-4 animate-spin" /> Taak starten…
      </div>
    );
  }
  return (
    <div className={cn('flex min-h-0 flex-col gap-2', className)}>
      <div className="flex items-center gap-2 text-[13px] font-medium">
        {job.state === 'running' && <LoaderCircle className="size-4 animate-spin text-accent" />}
        {job.state === 'done' && <CircleCheck className="size-4 text-success" />}
        {job.state === 'failed' && <CircleX className="size-4 text-danger" />}
        {job.state === 'running' ? 'Bezig…' : job.state === 'done' ? 'Gelukt' : 'Mislukt'}
      </div>
      <div ref={box} className="min-h-24 flex-1 overflow-y-auto rounded-2xl bg-[rgb(6_10_28/0.85)] p-3 font-mono text-[11.5px] leading-relaxed text-[#dfe7ff] [scrollbar-width:thin]">
        {job.lines.map((l, i) => (
          <p key={i} className={cn('break-words whitespace-pre-wrap', l.level === 'step' && 'font-semibold text-[#9db8ff]', l.level === 'error' && 'text-[#ff8fa3]', l.level === 'done' && 'text-[#7ee2a8]')}>
            {l.text}
          </p>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- live logs

/** Live logs met zoeken, pauzeren, kopiëren en automatisch meescrollen. */
export function LogViewer({ url, className, empty = 'Nog geen logregels.' }: { url: string | null; className?: string; empty?: string }) {
  const [paused, setPaused] = useState(false);
  const [query, setQuery] = useState('');
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [follow, setFollow] = useState(true);
  const { lines, error, clear } = useLiveLogs(url, paused);
  const box = useRef<HTMLDivElement>(null);
  const q = useDeferredValue(query.trim().toLowerCase());

  const shown = lines.filter((l) => (!q || l.text.toLowerCase().includes(q)) && (!errorsOnly || isError(l)));

  useEffect(() => {
    if (follow) box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [shown.length, follow]);

  const copy = async () => {
    await navigator.clipboard.writeText(shown.map((l) => `${l.t ? new Date(l.t).toISOString() : ''} ${l.text}`.trim()).join('\n'));
    toast.success(`${shown.length} regels gekopieerd.`);
  };

  return (
    <div className={cn('flex min-h-0 flex-col gap-2', className)}>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <div className="relative min-w-40 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-subtle" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter de logs" aria-label="Logs filteren" className={cn(inputClass, 'h-8 rounded-xl pl-8 text-[13px]')} />
        </div>
        <Button size="sm" variant={errorsOnly ? 'primary' : 'secondary'} onClick={() => setErrorsOnly((v) => !v)} aria-pressed={errorsOnly}>
          Alleen fouten
        </Button>
        <Button size="sm" onClick={() => setPaused((p) => !p)} icon={paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />} aria-pressed={paused}>
          {paused ? 'Verder' : 'Pauze'}
        </Button>
        <Button size="sm" variant="ghost" onClick={copy} icon={<Copy className="size-3.5" />} aria-label="Kopiëren" disabled={!shown.length} />
        <Button size="sm" variant="ghost" onClick={clear} icon={<Trash2 className="size-3.5" />} aria-label="Scherm leegmaken" disabled={!lines.length} />
      </div>
      <div className="relative min-h-0 flex-1">
        <div
          ref={box}
          onScroll={(e) => {
            const el = e.currentTarget;
            setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
          }}
          className="absolute inset-0 overflow-y-auto rounded-2xl bg-[rgb(6_10_28/0.88)] p-3 font-mono text-[11.5px] leading-relaxed text-[#dfe7ff] [scrollbar-width:thin]"
        >
          {error && <p className="text-[#ff8fa3]">{error}</p>}
          {!error && !shown.length && <p className="text-[#8c9bc4]">{lines.length ? 'Geen regels voor dit filter.' : empty}</p>}
          {shown.map((l, i) => (
            <p key={i} className={cn('break-words whitespace-pre-wrap', isError(l) && 'text-[#ff8fa3]')}>
              {l.t && <span className="mr-2 text-[#7083b8] select-none">{clockTime(l.t, true)}</span>}
              {l.text}
            </p>
          ))}
        </div>
        {!follow && (
          <button
            onClick={() => setFollow(true)}
            className="absolute right-3 bottom-3 inline-flex h-7 items-center gap-1 rounded-full bg-brand px-3 text-[12px] font-medium text-white shadow-lg"
          >
            <ArrowDown className="size-3.5" /> Naar nieuwste
          </button>
        )}
        {paused && <span className="absolute top-2 right-3 text-[11px] text-[#8c9bc4]">gepauzeerd</span>}
      </div>
    </div>
  );
}

const isError = (l: LogLine) => l.stream === 'stderr' || /\b(error|err|fout|fatal|exception|failed|panic)\b/i.test(l.text);
