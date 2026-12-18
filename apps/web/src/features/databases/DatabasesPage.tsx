import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import { Archive, Copy, Database, FileSpreadsheet, Play, Plus, RefreshCw, Table2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { quoteTable, QUERY_ROWS, readOnlyProblem, type DbEngine, type DbServer, type DbTable, type QueryResult } from '@rawendos/shared';
import { Deck } from '@/components/layout/Deck';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge, Kbd } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { inputClass } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { isCancelled } from '@/features/admin/confirm';
import { copyText, LoadError, Skeleton } from '@/features/network/parts';
import { downloadText, fileSafe } from '@/features/personal/print';
import { EmptyState, Switch } from '@/features/personal/ui';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { bytes } from '@/lib/format';
import { BackupsDialog, NewDbDialog } from './dialogs';
import { exportCsv, shortName, useDatabases, useDbActions, useTables, type Target } from './queries';

const route = getRouteApi('/app/databases');
const engineLabel: Record<DbEngine, string> = { postgres: 'PostgreSQL', mysql: 'MariaDB / MySQL', sqlite: 'SQLite' };

export function DatabasesPage() {
  const search = route.useSearch();
  const navigate = useNavigate();
  const list = useDatabases();
  const [creating, setCreating] = useState(false);
  const [backups, setBackups] = useState(false);
  const [preset, setPreset] = useState<{ sql: string; key: number }>({ sql: '', key: 0 });
  const [focus, setFocus] = useState({ index: 0, key: 0 });

  // De keuze staat in het adres, zodat Ctrl+K en de terugknop gewoon werken.
  const servers = list.data?.servers ?? [];
  const server = servers.find((s) => s.id === search.server);
  const target: Target | null = server && search.db && server.databases.some((d) => d.name === search.db) ? { server: server.id, database: search.db } : null;

  const choose = (t: Target) => {
    void navigate({ to: '/databases', search: { server: t.server, db: t.database } });
    setFocus((f) => ({ index: 1, key: f.key + 1 }));
  };
  const openTable = (t: DbTable) => {
    setPreset((p) => ({ sql: `SELECT * FROM ${quoteTable(server!.engine, t)} LIMIT 100;`, key: p.key + 1 }));
    setFocus((f) => ({ index: 2, key: f.key + 1 }));
  };

  return (
    <>
      <PageHeader
        title="Databases"
        description="Bekijken, bevragen en backups maken."
        actions={
          <>
            {list.data?.source === 'demo' && (
              <Badge tone="warning" dot>
                Demo-gegevens
              </Badge>
            )}
            <Button size="sm" icon={<Archive className="size-4" />} onClick={() => setBackups(true)}>
              Backups
            </Button>
            <Button size="sm" variant="primary" icon={<Plus className="size-4" />} aria-label="Nieuwe database" onClick={() => setCreating(true)}>
              Nieuw
            </Button>
          </>
        }
      />
      <Deck focus={focus} className="grid-cols-[290px_minmax(0,1fr)] grid-rows-2 [&>*:last-child]:col-start-2 [&>*:last-child]:row-span-2 [&>*:last-child]:row-start-1" labels={['Databases', 'Tabellen', 'SQL']}>
        <Card>
          <CardHeader
            icon={<Database />}
            title="Databases"
            description={list.data ? `${servers.reduce((n, s) => n + s.databases.length, 0)} gevonden op je server` : undefined}
            action={<Button size="icon" variant="ghost" aria-label="Vernieuwen" loading={list.isFetching} icon={<RefreshCw className="size-4" />} onClick={() => void list.refetch()} />}
          />
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2 [scrollbar-width:thin]">
            {!list.data ? (
              list.error ? (
                <LoadError error={list.error} />
              ) : (
                <Skeleton />
              )
            ) : !servers.length ? (
              <EmptyState icon={<Database />} title="Nog geen databases">
                Installeer PostgreSQL of MariaDB bij{' '}
                <Link to="/apps" className="font-medium text-accent">
                  Apps
                </Link>
                .
              </EmptyState>
            ) : (
              servers.map((s) => <ServerGroup key={s.id} server={s} target={target} onChoose={choose} />)
            )}
          </div>
        </Card>
        <TablesCard target={target} onOpen={openTable} />
        <QueryCard key={target ? `${target.server}/${target.database}` : 'none'} target={target} preset={preset} />
      </Deck>
      <NewDbDialog open={creating} onOpenChange={setCreating} servers={servers} onCreated={choose} />
      <BackupsDialog open={backups} onOpenChange={setBackups} target={target} />
    </>
  );
}

function ServerGroup({ server: s, target, onChoose }: { server: DbServer; target: Target | null; onChoose: (t: Target) => void }) {
  return (
    <section className="mb-2">
      <p className="flex items-center gap-2 px-2 py-1.5 text-[12px] font-medium text-subtle">
        <span className={cn('size-2 shrink-0 rounded-full', s.running ? 'bg-success' : 'bg-line-strong')} aria-hidden />
        <span className="truncate">{s.engine === 'sqlite' ? 'SQLite-bestanden' : s.label}</span>
        {s.engine !== 'sqlite' && <span className="truncate font-normal">· {engineLabel[s.engine]}</span>}
      </p>
      {!s.running ? (
        <p className="px-2 pb-1 text-[12.5px] text-muted">Deze container staat uit.</p>
      ) : s.error ? (
        <p className="px-2 pb-1 text-[12.5px] text-danger">{s.error}</p>
      ) : (
        <ul>
          {s.databases.map((d) => {
            const active = target?.server === s.id && target.database === d.name;
            return (
              <li key={d.name}>
                <button
                  type="button"
                  aria-current={active || undefined}
                  title={d.name}
                  onClick={() => onChoose({ server: s.id, database: d.name })}
                  className={cn('flex h-9 w-full items-center gap-2 rounded-xl px-2.5 text-left text-[13.5px] transition-colors', active ? 'bg-brand text-white' : 'hover:bg-sunken')}
                >
                  <Database className={cn('size-4 shrink-0', !active && 'text-accent')} />
                  <span className="min-w-0 flex-1 truncate font-medium">{shortName(d.name)}</span>
                  <span className={cn('shrink-0 text-[12px] tabular', active ? 'text-white/80' : 'text-subtle')}>{d.size === null ? '' : bytes(d.size)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function TablesCard({ target, onOpen }: { target: Target | null; onOpen: (t: DbTable) => void }) {
  const { data, error } = useTables(target);
  const [q, setQ] = useState('');
  const list = (data ?? []).filter((t) => t.name.toLowerCase().includes(q.trim().toLowerCase()));
  const schemas = new Set(data?.map((t) => t.schema));
  return (
    <Card>
      <CardHeader icon={<Table2 />} title="Tabellen" description={target ? shortName(target.database) : 'Kies eerst een database'} />
      {(data?.length ?? 0) > 8 && (
        <div className="shrink-0 px-4 pt-3">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tabel zoeken" aria-label="Tabel zoeken" className={cn(inputClass, '!h-8 rounded-xl !text-[13px]')} />
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2 [scrollbar-width:thin]">
        {!target ? (
          <p className="py-6 text-center text-[13px] text-muted">Hier komen de tabellen.</p>
        ) : error ? (
          <LoadError error={error} />
        ) : !data ? (
          <Skeleton />
        ) : !list.length ? (
          <p className="py-6 text-center text-[13px] text-muted">{data.length ? 'Niets gevonden.' : 'Deze database heeft nog geen tabellen.'}</p>
        ) : (
          <ul>
            {list.map((t) => (
              <li key={`${t.schema}.${t.name}`}>
                <button type="button" onClick={() => onOpen(t)} className="flex h-9 w-full items-center gap-2 rounded-xl px-2.5 text-left text-[13.5px] transition-colors hover:bg-sunken" title="Eerste 100 rijen tonen">
                  <Table2 className="size-4 shrink-0 text-subtle" />
                  <span className="min-w-0 flex-1 truncate">
                    {schemas.size > 1 && t.schema && <span className="text-subtle">{t.schema}.</span>}
                    {t.name}
                  </span>
                  <span className="shrink-0 text-[12px] text-subtle tabular">{t.kind === 'view' ? 'view' : t.rows === null ? '' : t.rows === 1 ? '1 rij' : `${t.rows.toLocaleString('nl-BE')} rijen`}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

function QueryCard({ target, preset }: { target: Target | null; preset: { sql: string; key: number } }) {
  const { query } = useDbActions();
  const [sql, setSql] = useState('');
  const [write, setWrite] = useState(false);
  const [exporting, setExporting] = useState(false);
  const problem = useMemo(() => (sql.trim() && !write ? readOnlyProblem(sql) : null), [sql, write]);
  const error = query.error && !isCancelled(query.error) ? errorMessage(query.error) : null;

  const run = (text = sql, canWrite = write) => {
    if (!target || !text.trim() || query.isPending) return;
    query.mutate({ ...target, sql: text, write: canWrite });
  };

  // Een tabel aangeklikt: meteen de eerste rijen tonen, altijd in de leesstand.
  useEffect(() => {
    if (!preset.key || !target) return;
    setSql(preset.sql);
    setWrite(false);
    run(preset.sql, false);
  }, [preset.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (!target) return;
    setExporting(true);
    try {
      const { text, truncated } = await exportCsv({ ...target, sql });
      downloadText(`${fileSafe(shortName(target.database))}.csv`, text, 'text/csv');
      if (truncated) toast.info('Enkel de eerste 50.000 rijen staan in het bestand.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  return (
    <Card>
      <div className="flex shrink-0 flex-col gap-2.5 p-4 sm:px-5">
        <textarea
          aria-label="SQL"
          value={sql}
          onChange={(e) => setSql(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
            e.preventDefault();
            if (!problem) run();
          }}
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          disabled={!target}
          placeholder={target ? 'SELECT …' : 'Kies eerst een database'}
          className={cn(inputClass, 'h-28 resize-none py-3 font-mono text-[13px] leading-relaxed')}
        />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <label className="flex cursor-pointer items-center gap-2 text-[13px] text-muted">
            <Switch label="Wijzigen toestaan" checked={write} onChange={setWrite} />
            Wijzigen toestaan
          </label>
          <p className={cn('min-w-0 flex-1 truncate text-[12.5px]', write ? 'text-warning' : 'text-subtle')}>{problem ?? (write ? 'Let op: dit kan gegevens veranderen of wissen.' : 'Alleen lezen')}</p>
          <Button size="sm" icon={<FileSpreadsheet className="size-4" />} loading={exporting} disabled={!target || !sql.trim() || write || !!problem} title={write ? 'Exporteren kan alleen in de leesstand' : undefined} onClick={() => void save()}>
            CSV
          </Button>
          <Button size="sm" variant="primary" icon={<Play className="size-4" />} loading={query.isPending} disabled={!target || !sql.trim() || !!problem} onClick={() => run()}>
            Uitvoeren <Kbd className="!border-white/30 !bg-white/15 !text-white !shadow-none max-lg:hidden">Ctrl ↵</Kbd>
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 border-t border-line">
        {error ? (
          <div className="h-full overflow-y-auto p-5">
            <pre className="rounded-2xl bg-danger/10 p-4 font-mono text-[12.5px] leading-relaxed break-words whitespace-pre-wrap text-danger">{error}</pre>
          </div>
        ) : query.data ? (
          <Results result={query.data} />
        ) : (
          <EmptyState icon={<Table2 />} title={target ? 'Klaar voor je query' : 'Kies een database'}>
            {target ? 'Klik een tabel aan om de inhoud te zien, of typ zelf SQL.' : 'Daarna zie je de tabellen en kan je SQL uitvoeren.'}
          </EmptyState>
        )}
      </div>
    </Card>
  );
}

function Results({ result: r }: { result: QueryResult }) {
  return (
    <div className="flex h-full flex-col">
      <p className="shrink-0 px-5 py-2 text-[12.5px] text-muted tabular">
        {r.columns.length ? (r.rows.length === 1 ? '1 rij' : `${r.rows.length} rijen`) : (r.message ?? 'Gelukt')} in {r.ms} ms
        {r.truncated && <span className="text-warning"> · enkel de eerste {QUERY_ROWS}, exporteer naar CSV voor meer</span>}
      </p>
      {r.columns.length > 0 && (
        <div className="min-h-0 flex-1 overflow-auto [scrollbar-width:thin]">
          <table className="w-full border-collapse text-left font-mono text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-surface-solid">
              <tr>
                {r.columns.map((c, i) => (
                  <th key={i} className="border-b border-line-strong px-3 py-2 font-semibold whitespace-nowrap first:pl-5">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.rows.map((row, i) => (
                <tr key={i} className="hover:bg-sunken">
                  {row.map((v, j) => (
                    <td key={j} className="group/cell relative max-w-80 truncate border-b border-line px-3 py-1.5 first:pl-5" title={v ?? 'leeg (NULL)'}>
                      {v === null ? <span className="text-subtle italic">null</span> : v}
                      {v !== null && v.length > 24 && (
                        <button type="button" aria-label="Waarde kopiëren" onClick={() => void copyText(v)} className="absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-md bg-surface-solid text-subtle opacity-0 group-hover/cell:opacity-100 hover:text-fg focus:opacity-100">
                          <Copy className="size-3.5" />
                        </button>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {!r.rows.length && <p className="py-6 text-center text-[13px] text-muted">Geen rijen.</p>}
        </div>
      )}
    </div>
  );
}
