import { Link } from '@tanstack/react-router';
import { ArrowRight, Copy } from 'lucide-react';
import type { ReactNode } from 'react';
import { toast } from '@/components/ui/Toaster';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { decimal } from '@/lib/format';

/** Getal uit een tekstvak: "0,35" of "0.35"; null als het leeg of ongeldig is. */
export function parseNumber(text: string): number | null {
  const n = Number(text.trim().replace(',', '.'));
  return text.trim() && Number.isFinite(n) ? n : null;
}
export const toInput = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n).replace('.', ','));

export const mbit = (v: number) => (v >= 1000 ? `${decimal(v / 1000, 1)} Gbit/s` : `${decimal(v, v >= 100 ? 0 : 1)} Mbit/s`);
export const ms = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `${decimal(v, v >= 10 ? 0 : 1)} ms`);

export const copyText = (text: string, done = 'Gekopieerd.') =>
  navigator.clipboard.writeText(text).then(
    () => toast.success(done),
    () => toast.error('Kopiëren lukt niet in deze browser.'),
  );

/** Klein vak met een label en een groot getal. */
export function Stat({ label, value, hint, className }: { label: ReactNode; value: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <div className={cn('glass-tile min-w-0 rounded-2xl px-3 py-2', className)}>
      <p className="truncate text-[12px] text-muted">{label}</p>
      <p className="truncate text-[15px] font-semibold tracking-[-0.02em] tabular sm:text-[17px]">{value}</p>
      {hint && <p className="truncate text-[11.5px] text-subtle">{hint}</p>}
    </div>
  );
}

/** Rij met een gegeven; met `copy` kan je de waarde kopiëren. */
export function InfoRow({ label, value, copy }: { label: string; value: string | null; copy?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-0.5 text-[13.5px] leading-7">
      <span className="shrink-0 text-muted">{label}</span>
      <span className="flex min-w-0 items-center gap-1">
        <span className="truncate font-medium tabular">{value ?? '–'}</span>
        {copy && value && (
          <button type="button" aria-label={`${label} kopiëren`} onClick={() => void copyText(value)} className="grid size-7 shrink-0 place-items-center rounded-lg text-subtle transition-colors hover:bg-sunken hover:text-fg">
            <Copy className="size-3.5" />
          </button>
        )}
      </span>
    </div>
  );
}

export const Skeleton = ({ className }: { className?: string }) => <div className={cn('h-24 animate-pulse rounded-2xl bg-sunken', className)} />;

export const LoadError = ({ error }: { error: unknown }) => (
  <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-[13px] text-muted">{errorMessage(error)}</p>
);

export const MoreLink = ({ to, children }: { to: '/netwerk' | '/apparaten' | '/firewall' | '/energie' | '/printer' | '/apps'; children: ReactNode }) => (
  <Link to={to} className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-accent-soft px-3 text-[12.5px] font-medium text-accent hover:bg-[var(--brand-2)] hover:text-white">
    {children} <ArrowRight className="size-3.5" />
  </Link>
);
