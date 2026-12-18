import { CircleAlert, TriangleAlert } from 'lucide-react';
import type { PrinterAlert, PrinterState, PrinterStatus, PrintJobState, Supply } from '@rawendos/shared';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/cn';

type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

const stateInfo: Record<PrinterState, { label: string; tone: BadgeTone }> = {
  idle: { label: 'Klaar', tone: 'success' },
  printing: { label: 'Drukt af', tone: 'accent' },
  stopped: { label: 'Gestopt', tone: 'warning' },
  offline: { label: 'Niet bereikbaar', tone: 'danger' },
  unknown: { label: 'Onbekend', tone: 'neutral' },
};

export const printerLabel = (p: PrinterStatus) => (!p.available ? 'Printerdienst draait niet' : !p.configured ? 'Nog geen printer' : stateInfo[p.state].label);

export const PrinterBadge = ({ state }: { state: PrinterState }) => (
  <Badge tone={stateInfo[state].tone} dot>
    {stateInfo[state].label}
  </Badge>
);

const jobInfo: Record<PrintJobState, { label: string; tone: BadgeTone }> = {
  queued: { label: 'Wacht', tone: 'neutral' },
  printing: { label: 'Bezig', tone: 'accent' },
  done: { label: 'Klaar', tone: 'success' },
  canceled: { label: 'Geannuleerd', tone: 'neutral' },
  failed: { label: 'Mislukt', tone: 'danger' },
};
export const JobBadge = ({ state }: { state: PrintJobState }) => <Badge tone={jobInfo[state].tone}>{jobInfo[state].label}</Badge>;

const kindName = { toner: 'Toner', ink: 'Inkt', drum: 'Drum', waste: 'Restbak', other: 'Onderdeel' } as const;

/** Balk met hoeveel toner of drum er nog is. Het getal staat er altijd bij. */
export function SupplyBar({ supply: s }: { supply: Supply }) {
  const low = s.level !== null && s.level <= 10;
  return (
    <div>
      <div className="mb-1 flex items-center gap-2 text-[13px]">
        <span className="size-2.5 shrink-0 rounded-full border border-line-strong" style={{ background: s.color ?? 'var(--accent)' }} aria-hidden />
        <span className="min-w-0 flex-1 truncate text-muted" title={s.name}>
          {s.name || kindName[s.kind]}
        </span>
        <span className={cn('shrink-0 font-medium tabular', low && 'text-danger')}>{s.level === null ? 'onbekend' : `${s.level}%`}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-sunken" role="meter" aria-label={s.name || kindName[s.kind]} aria-valuemin={0} aria-valuemax={100} aria-valuenow={s.level ?? undefined}>
        <div className={cn('h-full rounded-full', low ? 'bg-danger' : 'bg-accent')} style={{ width: `${s.level ?? 0}%` }} />
      </div>
    </div>
  );
}

export const AlertLine = ({ alert: a }: { alert: PrinterAlert }) => (
  <p className={cn('flex items-center gap-2 rounded-xl px-3 py-2 text-[13px]', a.level === 'error' ? 'bg-danger/12 text-danger' : 'bg-warning/12 text-warning')}>
    {a.level === 'error' ? <CircleAlert className="size-4 shrink-0" /> : <TriangleAlert className="size-4 shrink-0" />}
    {a.text}
  </p>
);

export const paperText = { ok: 'Er zit papier in', low: 'Bijna op', empty: 'Leeg', unknown: 'Onbekend' } as const;

/** iso_a4_210x297mm of A4 → A4. */
export function paperName(id: string): string {
  const known: Record<string, string> = { a4: 'A4', a5: 'A5', a6: 'A6', a3: 'A3', letter: 'Letter', legal: 'Legal', executive: 'Executive', env10: 'Envelop 10', envdl: 'Envelop DL', envc5: 'Envelop C5' };
  return known[id.toLowerCase()] ?? known[/^iso_([a-z0-9]+)_/i.exec(id)?.[1]?.toLowerCase() ?? ''] ?? id.replace(/_/g, ' ');
}
