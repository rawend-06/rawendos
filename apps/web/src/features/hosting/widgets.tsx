import { Link } from '@tanstack/react-router';
import { ArrowRight, Boxes, Globe } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { errorMessage } from '@/lib/api';
import { bytes, percent } from '@/lib/format';
import { pct, StatusBadge } from './parts';
import { useContainers, useSites } from './queries';

const more = (to: '/websites' | '/containers') => (
  <Link to={to} className="flex h-8 items-center gap-1 rounded-full bg-accent-soft px-3 text-[12.5px] font-medium text-accent hover:bg-[var(--brand-2)] hover:text-white">
    Alle <ArrowRight className="size-3.5" />
  </Link>
);

export function WebsitesWidget() {
  const { data, isError, error } = useSites();
  const online = data?.filter((s) => s.status === 'online').length ?? 0;
  return (
    <Card className="h-full">
      <CardHeader icon={<Globe />} title="Websites" description={data ? `${online} van ${data.length} online` : 'Je sites en hun bereikbaarheid'} action={more('/websites')} />
      <CardBody className="space-y-1.5">
        {isError && <p className="text-[13px] text-subtle">{errorMessage(error)}</p>}
        {data && !data.length && (
          <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-[13px] text-subtle">
            Nog geen websites. <Link to="/websites" className="text-accent hover:underline">Zet je eerste site online</Link>.
          </p>
        )}
        {data?.slice(0, 6).map((s) => (
          <Link key={s.name} to="/websites" className="glass-tile flex items-center gap-2.5 rounded-2xl px-3 py-2 hover:ring-1 hover:ring-accent/40">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-medium">{s.name}</span>
              <span className="block truncate text-[11.5px] text-subtle">
                {s.domain ?? 'geen domein'}
                {s.uptime.h24 !== null && ` · ${pct(s.uptime.h24)} (24 u)`}
              </span>
            </span>
            <StatusBadge status={s.status} />
          </Link>
        ))}
      </CardBody>
    </Card>
  );
}

export function ContainersWidget() {
  const { data, isError, error } = useContainers();
  const list = data?.containers ?? [];
  const running = list.filter((c) => c.state === 'running');
  const busiest = [...running].sort((a, b) => (b.cpu ?? 0) - (a.cpu ?? 0)).slice(0, 5);
  const stopped = list.length - running.length;
  return (
    <Card className="h-full">
      <CardHeader icon={<Boxes />} title="Containers" description={data ? `${running.length} draaien${stopped ? `, ${stopped} gestopt` : ''}` : 'Wat er in Docker draait'} action={more('/containers')} />
      <CardBody>
        {isError && <p className="text-[13px] text-subtle">{errorMessage(error)}</p>}
        {data && !list.length && <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-[13px] text-subtle">Er draaien nog geen containers.</p>}
        {!!busiest.length && (
          <ul className="divide-y divide-line">
            {busiest.map((c) => (
              <li key={c.id} className="flex items-center gap-2 py-1.5 text-[13px] first:pt-0">
                <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
                <span className="w-14 text-right text-muted tabular">{c.cpu === null ? '–' : percent(c.cpu, 1)}</span>
                <span className="w-16 text-right text-muted tabular">{bytes(c.memory)}</span>
              </li>
            ))}
          </ul>
        )}
        {stopped > 0 && (
          <div className="mt-2">
            <Badge>{stopped} gestopt</Badge>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
