import { Boxes, Play, RotateCw, ScrollText, Search, Square } from 'lucide-react';
import { useDeferredValue, useState, type MouseEvent } from 'react';
import type { ContainerAction, ContainerInfo } from '@rawendos/shared';
import { Deck } from '@/components/layout/Deck';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { inputClass } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { SourceBadge } from '@/features/server/SourceBadge';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { bytes, percent } from '@/lib/format';
import { LogViewer } from './parts';
import { useContainerAction, useContainers } from './queries';

const stateInfo: Record<ContainerInfo['state'], { label: string; tone: 'success' | 'neutral' | 'warning' | 'danger' }> = {
  running: { label: 'Draait', tone: 'success' },
  exited: { label: 'Gestopt', tone: 'neutral' },
  paused: { label: 'Gepauzeerd', tone: 'warning' },
  restarting: { label: 'Herstart', tone: 'warning' },
  created: { label: 'Aangemaakt', tone: 'neutral' },
  dead: { label: 'Kapot', tone: 'danger' },
  removing: { label: 'Wordt verwijderd', tone: 'warning' },
};

export function ContainersPage() {
  const { data, isError, error, isLoading } = useContainers();
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [focus, setFocus] = useState({ index: 1, key: 0 });
  const q = useDeferredValue(query.trim().toLowerCase());
  const all = data?.containers ?? [];
  const list = all
    .filter((c) => !q || c.name.toLowerCase().includes(q) || c.image.toLowerCase().includes(q) || c.project?.toLowerCase().includes(q))
    .sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running') || a.name.localeCompare(b.name));
  const current = all.find((c) => c.name === selected) ?? null;
  const running = all.filter((c) => c.state === 'running').length;

  return (
    <>
      <PageHeader title="Containers" description={data ? `${running} van ${all.length} draaien` : 'Alles wat in Docker draait, met live gebruik en logs.'} actions={<SourceBadge />} />
      <Deck className="grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" labels={['Containers', 'Logs']} focus={focus}>
        <Card className="h-full">
          <CardHeader
            icon={<Boxes />}
            title="Containers"
            description="Live gebruik"
            action={
              <div className="relative w-40 sm:w-56">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Zoeken" aria-label="Containers zoeken" className={cn(inputClass, 'h-9 pl-9 text-[13.5px]')} />
              </div>
            }
          />
          <CardBody>
            {isError && <p className="text-[13px] text-danger">{errorMessage(error)}</p>}
            {isLoading && <div className="h-40 animate-pulse rounded-2xl bg-sunken" />}
            {data && !all.length && <p className="py-8 text-center text-[13px] text-subtle">Er draaien nog geen containers op deze server.</p>}
            {!!list.length && (
              <div className="-mx-2 sm:overflow-x-auto">
                <table className="w-full table-fixed sm:min-w-[540px] text-left text-[13px]">
                  <thead className="hidden sm:table-header-group sticky top-0 z-10 bg-surface-solid text-[12px] text-subtle">
                    <tr className="border-b border-line">
                      <th className="px-2 py-2 font-medium">Naam</th>
                      <th className="w-28 px-2 py-2 font-medium">Status</th>
                      <th className="w-20 px-2 py-2 text-right font-medium">Processor</th>
                      <th className="w-20 px-2 py-2 text-right font-medium">Geheugen</th>
                      <th className="w-28 px-2 py-2 font-medium">Poorten</th>
                      <th className="w-20 px-2 py-2 text-right font-medium">
                        <span className="sr-only">Acties</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {list.map((c) => (
                      <Row key={c.id} c={c} active={c.name === selected} onSelect={() => {
                          setSelected(c.name);
                          setFocus((f) => ({ index: 1, key: f.key + 1 }));
                        }} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data && all.length > 0 && !list.length && <p className="py-6 text-center text-[13px] text-subtle">Geen containers voor “{query}”.</p>}
          </CardBody>
        </Card>

        <Card className="h-full">
          <CardHeader icon={<ScrollText />} title={current ? `Logs van ${current.name}` : 'Logs'} description={current ? current.image : 'Kies een container in de lijst'} />
          <CardBody className="flex flex-col">
            {current ? (
              <LogViewer key={current.name} url={`/api/containers/${encodeURIComponent(current.name)}/logs`} className="min-h-64 flex-1" empty={current.state === 'running' ? 'Nog geen logregels.' : 'Deze container staat stil.'} />
            ) : (
              <div className="grid flex-1 place-items-center text-center text-[13px] text-subtle">Klik op een container om haar logs live te volgen.</div>
            )}
          </CardBody>
        </Card>
      </Deck>
    </>
  );
}

function Row({ c, active, onSelect }: { c: ContainerInfo; active: boolean; onSelect: () => void }) {
  const action = useContainerAction();
  const info = stateInfo[c.state];
  const run = (act: ContainerAction) => async (e: MouseEvent) => {
    e.stopPropagation();
    // Caddy brengt ook RawendOS zelf naar buiten: stoppen maakt het paneel van buitenaf onbereikbaar.
    if (act === 'stop' && c.name === 'caddy' && !(await ask({ title: 'Caddy stoppen?', text: 'Al je websites én RawendOS zelf zijn dan van buitenaf niet meer bereikbaar.', action: 'Stoppen' }))) return;
    action.mutate(
      { name: c.name, action: act },
      {
        onSuccess: () => toast.success(`${c.name}: ${act === 'start' ? 'gestart' : act === 'stop' ? 'gestopt' : 'herstart'}.`),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  };
  const memPct = c.memory !== null && c.memoryLimit ? (c.memory / c.memoryLimit) * 100 : null;
  const isRunning = c.state === 'running';

  return (
    <tr onClick={onSelect} className={cn('cursor-pointer max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-center max-sm:rounded-xl max-sm:py-1.5', active ? 'bg-accent-soft' : 'hover:bg-sunken')} aria-selected={active}>
      <td className="px-2 py-2 max-sm:py-1">
        <p className="truncate font-medium text-fg max-sm:text-[14.5px]">{c.name}</p>
        <p className="truncate font-mono text-[11px] text-subtle" title={c.image}>
          {c.image}
          {c.project && ` · ${c.project}`}
        </p>
      </td>
      <td className="px-2 py-2 max-sm:row-start-2 max-sm:flex max-sm:min-w-0 max-sm:items-center max-sm:gap-2 max-sm:py-1">
        <Badge tone={info.tone} dot>
          {info.label}
        </Badge>
        {isRunning && (
          <p className="truncate text-[12px] text-muted tabular sm:hidden">
            {c.cpu === null ? '–' : percent(c.cpu, 1)} · {bytes(c.memory)}
          </p>
        )}
        <p className={cn('mt-0.5 truncate text-[11px] text-subtle max-sm:mt-0', isRunning && 'max-sm:hidden')} title={c.status}>
          {c.status}
        </p>
      </td>
      <td className="px-2 py-2 text-right tabular max-sm:hidden">{c.cpu === null ? '–' : percent(c.cpu, 1)}</td>
      <td className="px-2 py-2 text-right tabular max-sm:hidden">
        {bytes(c.memory)}
        {memPct !== null && <p className="text-[11px] text-subtle">{percent(memPct, 1)}</p>}
      </td>
      <td className="px-2 py-2 max-sm:hidden">
        <p className="truncate font-mono text-[11.5px] text-muted" title={c.ports.join(', ')}>
          {c.ports.join(', ') || '–'}
        </p>
      </td>
      <td className="px-2 py-2 max-sm:row-span-2 max-sm:row-start-1 max-sm:col-start-2">
        <div className="flex justify-end gap-0.5">
          {isRunning ? (
            <>
              <Button size="sm" variant="ghost" aria-label={`${c.name} herstarten`} title="Herstarten" icon={<RotateCw className="size-3.5" />} onClick={run('restart')} loading={action.isPending && action.variables?.action === 'restart'} />
              <Button size="sm" variant="ghost" aria-label={`${c.name} stoppen`} title="Stoppen" icon={<Square className="size-3.5" />} onClick={run('stop')} loading={action.isPending && action.variables?.action === 'stop'} />
            </>
          ) : (
            <Button size="sm" variant="ghost" aria-label={`${c.name} starten`} title="Starten" icon={<Play className="size-3.5" />} onClick={run('start')} loading={action.isPending} />
          )}
        </div>
      </td>
    </tr>
  );
}
