import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useUser } from '@/features/auth/queries';
import { useLive } from '@/features/live/live';
import { cn } from '@/lib/cn';
import { clockTime, longDate, percent } from '@/lib/format';

/** Tijd die elke paar seconden bijwerkt. */
function useNow(intervalMs = 5000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** Glazen kaartje onderaan de zijbalk: klok en datum, en voor de beheerder de status van de server. */
export function SidebarStatus() {
  const now = useNow();
  const { role } = useUser();
  const { snapshot, status } = useLive();
  const online = !!status?.online;
  const mem = snapshot ? (snapshot.memory.used / snapshot.memory.total) * 100 : null;

  const glow = (
    <>
      {/* blauwe gloed achter het glas */}
      <div className="absolute inset-0 bg-[linear-gradient(140deg,color-mix(in_oklab,var(--accent)_32%,transparent),color-mix(in_oklab,var(--accent-2)_14%,transparent)_55%,transparent)]" aria-hidden />
      <div className="absolute -top-10 -right-8 size-28 rounded-full bg-accent/35 blur-2xl" aria-hidden />
    </>
  );
  const dot = <span className={cn('size-1.5 shrink-0 rounded-full', online ? 'bg-success shadow-[0_0_8px_var(--success)]' : 'bg-danger')} />;

  return (
    <>
      {/* Hoog scherm: volledige kaart. */}
      <div className="relative mx-3 mb-3 hidden overflow-hidden rounded-[20px] border border-[var(--glass-border)] p-3.5 [@media(min-height:960px)]:block">
        {glow}
        <div className="relative">
          <p className="text-[26px] leading-none font-bold tracking-[-0.03em] text-fg tabular">{clockTime(now)}</p>
          <p className="mt-1 truncate text-[11.5px] text-muted first-letter:uppercase">{longDate(new Date(now))}</p>

          {role === 'admin' && (
            <Link to="/server" className="mt-3 block rounded-xl bg-surface-2/70 px-2.5 py-2 transition-colors hover:bg-surface-2">
              <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-fg">
                {dot}
                {status ? (online ? 'Server online' : 'Server offline') : 'Verbinden…'}
              </p>
              <MiniBar label="Processor" value={snapshot?.cpu.usage ?? null} />
              <MiniBar label="Geheugen" value={mem} />
            </Link>
          )}
        </div>
      </div>

      {/* Middelhoog scherm: smalle balk met klok en serverstatus. */}
      <div className="relative mx-3 mb-3 hidden items-center gap-2.5 overflow-hidden rounded-[16px] border border-[var(--glass-border)] px-3 py-2 [@media(min-height:821px)_and_(max-height:959px)]:flex">
        {glow}
        <p className="relative text-[17px] font-bold tracking-[-0.02em] text-fg tabular">{clockTime(now)}</p>
        {role === 'admin' ? (
          <Link to="/server" className="relative ml-auto flex min-w-0 items-center gap-1.5 text-[11.5px] text-muted hover:text-fg">
            {dot}
            <span className="truncate tabular">{status ? (online ? `${percent(snapshot?.cpu.usage)} processor` : 'offline') : '…'}</span>
          </Link>
        ) : (
          <p className="relative ml-auto truncate text-[11.5px] text-muted first-letter:uppercase">{longDate(new Date(now))}</p>
        )}
      </div>
    </>
  );
}

function MiniBar({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="mt-1.5">
      <div className="flex justify-between text-[10.5px] text-subtle">
        <span>{label}</span>
        <span className="tabular">{percent(value)}</span>
      </div>
      <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-sunken">
        <div className="bg-brand h-full rounded-full transition-[width] duration-700" style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%` }} />
      </div>
    </div>
  );
}
