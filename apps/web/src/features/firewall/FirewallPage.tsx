import { Ban, Check, Gauge, Network, Plus, ShieldAlert, ShieldCheck, ShieldOff, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { firewallRuleInputSchema, ruleCovers, type FirewallAction, type FirewallRule, type FirewallRuleInput, type FirewallStatus, type Listener } from '@rawendos/shared';
import { Deck } from '@/components/layout/Deck';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { Tile } from '@/components/ui/Tile';
import { Tooltip } from '@/components/ui/Tooltip';
import { serviceName } from '@/features/network/NetworkPage';
import { LoadError, Skeleton } from '@/features/network/parts';
import { firewallApi, useBlocked, useFirewall, useFirewallChange, useListeners } from '@/features/network/queries';
import { EmptyState, Label, Switch } from '@/features/personal/ui';
import { relativeTime } from '@/lib/format';

type RuleDraft = Partial<Pick<FirewallRuleInput, 'action' | 'port' | 'proto' | 'comment'>>;

const actionLabel: Record<FirewallRule['action'], string> = { allow: 'Toegestaan', limit: 'Beperkt', deny: 'Geblokkeerd', reject: 'Geweigerd' };
const directionLabel = { in: '', out: 'uitgaand', fwd: 'doorgestuurd' } as const;

export function FirewallPage() {
  const status = useFirewall();
  const change = useFirewallChange();
  const [adding, setAdding] = useState<RuleDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const fw = status.data;

  const toggle = async (enabled: boolean) => {
    if (!enabled && !(await ask({ title: 'De firewall uitzetten?', text: 'Alle poorten waarop iets luistert zijn dan bereikbaar vanuit je netwerk, en vanaf internet als je modem ze doorstuurt.', action: 'Uitzetten' }))) return;
    setBusy(true);
    await change(firewallApi.toggle(enabled), enabled ? 'De firewall staat aan.' : 'De firewall staat uit.');
    setBusy(false);
  };

  return (
    <>
      <PageHeader
        title="Firewall"
        description="Bepaal wie er bij welke poort van je server kan."
        actions={
          <>
            {fw?.source === 'demo' && (
              <Badge tone="warning" dot>
                Demo-gegevens
              </Badge>
            )}
            <Button size="sm" variant="primary" icon={<Plus className="size-4" />} disabled={!fw?.available} onClick={() => setAdding({})}>
              Regel toevoegen
            </Button>
          </>
        }
      />
      <Deck className="grid-cols-[1.15fr_1fr] grid-rows-2" labels={['Regels', 'Open poorten', 'Tegengehouden']}>
        <div className="row-span-2 flex min-h-0 flex-col [&>*]:flex-1">
          <RulesCard status={fw} error={status.error} busy={busy} onToggle={(v) => void toggle(v)} />
        </div>
        <ListeningCard status={fw} onAllow={setAdding} />
        <BlockedCard enabled={fw?.enabled} />
      </Deck>
      <Dialog open={adding !== null} onOpenChange={(o) => !o && setAdding(null)} title="Regel toevoegen" description="Een blokkering gaat altijd voor op een bestaande toelating.">
        {adding && <RuleForm draft={adding} onDone={() => setAdding(null)} />}
      </Dialog>
    </>
  );
}

function RulesCard({ status, error, busy, onToggle }: { status?: FirewallStatus; error: unknown; busy: boolean; onToggle: (v: boolean) => void }) {
  const change = useFirewallChange();
  const [removing, setRemoving] = useState<string | null>(null);

  const remove = async (r: FirewallRule) => {
    if (!(await ask({ title: `Regel voor ${r.port ? `poort ${r.port}` : r.to} verwijderen?` }))) return;
    setRemoving(r.id);
    await change(firewallApi.remove(r.id), 'Regel verwijderd.');
    setRemoving(null);
  };

  if (!status) return <Card className="h-full p-5">{error ? <LoadError error={error} /> : <Skeleton />}</Card>;
  if (!status.available) {
    return (
      <Card className="h-full">
        <EmptyState icon={<ShieldAlert />} title="Firewall niet beschikbaar">
          {status.reason}
        </EmptyState>
      </Card>
    );
  }
  return (
    <Card className="h-full">
      <div className="flex shrink-0 items-center gap-3.5 px-4 pt-4 sm:px-5">
        <Tile tone={status.enabled ? 'green' : 'rose'} size={46}>
          {status.enabled ? <ShieldCheck /> : <ShieldOff />}
        </Tile>
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-semibold tracking-[-0.015em]">{status.enabled ? 'De firewall staat aan' : 'De firewall staat uit'}</p>
          <p className="text-[12.5px] text-muted">
            {!status.enabled
              ? 'De regels hieronder gelden pas als je hem aanzet. SSH blijft dan altijd open.'
              : status.defaultIn === 'allow'
                ? 'Let op: wat niet in de lijst staat, mag er toch door.'
                : 'Wat niet in de lijst staat, wordt tegengehouden.'}
          </p>
        </div>
        <span className={busy ? 'pointer-events-none animate-pulse' : undefined}>
          <Switch checked={status.enabled} onChange={onToggle} label="Firewall" />
        </span>
      </div>
      <CardBody>
        {status.rules.length === 0 ? (
          <EmptyState icon={<ShieldCheck />} title="Nog geen regels">
            Voeg een regel toe voor elke poort die van buitenaf bereikbaar moet zijn.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {status.rules.map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-2.5">
                <Tile size={32} soft tone={r.action === 'allow' ? 'green' : r.action === 'limit' ? 'amber' : 'rose'}>
                  {r.action === 'allow' ? <Check /> : r.action === 'limit' ? <Gauge /> : <Ban />}
                </Tile>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-medium">
                    {r.port ? `Poort ${r.port.replace(':', '–')}` : r.to}
                    {r.comment && <span className="font-normal text-muted"> · {r.comment}</span>}
                  </p>
                  <p className="truncate text-[12.5px] text-subtle">
                    {[actionLabel[r.action], r.from === 'any' ? 'van overal' : `van ${r.from}`, r.proto === 'any' ? null : r.proto.toUpperCase(), directionLabel[r.direction]].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <Button size="icon" variant="ghost" aria-label={`Regel voor ${r.to} verwijderen`} loading={removing === r.id} icon={<Trash2 className="size-4" />} onClick={() => void remove(r)} />
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

/** Wat betekent de firewall voor deze poort? Containers gaan er langs (Docker regelt zijn eigen poorten). */
function reach(l: Listener, fw: FirewallStatus): { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral'; hint: string } {
  if (l.localOnly) return { label: 'Alleen server', tone: 'neutral', hint: 'Alleen programma’s op de server zelf kunnen hierbij.' };
  if (l.container) return { label: 'Open (Docker)', tone: 'warning', hint: 'Docker zet deze poort zelf open. De firewall houdt dit niet tegen; pas de poorten van de container aan als dit niet mag.' };
  if (!fw.enabled) return { label: 'Open', tone: 'warning', hint: 'De firewall staat uit.' };
  const rule = fw.rules.find((r) => ruleCovers(r, l.port, l.proto));
  if (!rule) return fw.defaultIn === 'allow' ? { label: 'Open', tone: 'warning', hint: 'De standaardregel laat alles door.' } : { label: 'Dicht', tone: 'success', hint: 'Geen regel, dus tegengehouden.' };
  if (rule.action === 'allow' || rule.action === 'limit') return rule.from === 'any' ? { label: 'Open', tone: 'warning', hint: 'Een regel laat iedereen toe.' } : { label: 'Deels open', tone: 'success', hint: `Alleen voor ${rule.from}.` };
  return { label: 'Dicht', tone: 'success', hint: 'Een regel blokkeert deze poort.' };
}

function ListeningCard({ status, onAllow }: { status?: FirewallStatus; onAllow: (draft: RuleDraft) => void }) {
  const { data, error } = useListeners();
  const list = (data ?? []).filter((l) => !l.localOnly);
  return (
    <Card className="h-full">
      <CardHeader icon={<Network />} title="Wat luistert er" description={data ? `${list.length} ${list.length === 1 ? 'poort' : 'poorten'} buiten de server zelf` : 'Programma’s die op verbindingen wachten'} />
      <CardBody>
        {error ? (
          <LoadError error={error} />
        ) : !data || !status ? (
          <Skeleton />
        ) : (
          <ul className="divide-y divide-line">
            {list.map((l) => {
              const r = reach(l, status);
              return (
                <li key={`${l.proto}${l.port}`} className="flex items-center gap-3 py-1.5">
                  <span className="w-14 shrink-0 text-[13.5px] font-semibold tabular">{l.port}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px]">
                    {serviceName(l)} <span className="text-subtle">{l.proto.toUpperCase()}</span>
                  </span>
                  {r.label === 'Dicht' && status.available && (
                    <button type="button" className="text-[12.5px] font-medium text-accent hover:underline" onClick={() => onAllow({ action: 'allow', port: String(l.port), proto: l.proto, comment: serviceName(l).replace(/[^\p{L}\p{N} ._()+&/-]/gu, '') })}>
                      Toestaan
                    </button>
                  )}
                  <Tooltip content={r.hint}>
                    <span>
                      <Badge tone={r.tone}>{r.label}</Badge>
                    </span>
                  </Tooltip>
                </li>
              );
            })}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

type BlockedView = 'sources' | 'ports' | 'recent';

function BlockedCard({ enabled }: { enabled?: boolean }) {
  const { data, error } = useBlocked();
  const [view, setView] = useState<BlockedView>('sources');
  const rows =
    !data ? []
    : view === 'sources' ? data.topSources.map((s) => ({ key: s.src, main: s.src, sub: s.ports.length ? `poort ${s.ports.join(', ')}` : '', value: `${s.count}×` }))
    : view === 'ports' ? data.topPorts.map((p) => ({ key: `${p.proto}${p.port}`, main: `Poort ${p.port}`, sub: p.proto.toUpperCase(), value: `${p.count}×` }))
    : data.recent.map((p, i) => ({ key: String(i), main: p.src, sub: p.port ? `poort ${p.port}` : p.proto.toUpperCase(), value: p.t ? relativeTime(p.t) : '' }));
  return (
    <Card className="h-full">
      <CardHeader
        icon={<Ban />}
        title="Tegengehouden"
        description={data ? `${data.total} ${data.total === 1 ? 'poging' : 'pogingen'} in 24 uur` : 'Laatste 24 uur'}
        action={<Segmented small label="Weergave" value={view} onChange={setView} options={[{ id: 'sources', label: 'Wie' }, { id: 'ports', label: 'Poort' }, { id: 'recent', label: 'Laatste' }]} />}
      />
      <CardBody>
        {error ? (
          <LoadError error={error} />
        ) : !data ? (
          <Skeleton />
        ) : rows.length === 0 ? (
          <p className="py-6 text-center text-[13px] text-muted">{enabled ? 'Niets tegengehouden in de laatste 24 uur.' : 'De firewall staat uit, dus er wordt niets tegengehouden.'}</p>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.key} className="flex items-center gap-3 py-1.5 text-[13px]">
                <span className="truncate font-medium tabular">{r.main}</span>
                <span className="min-w-0 flex-1 truncate text-subtle tabular">{r.sub}</span>
                <span className="shrink-0 text-muted tabular">{r.value}</span>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

type Where = 'any' | 'home' | 'custom';

function RuleForm({ draft, onDone }: { draft: RuleDraft; onDone: () => void }) {
  const change = useFirewallChange();
  const [action, setAction] = useState<FirewallAction>(draft.action ?? 'allow');
  const [port, setPort] = useState(draft.port ?? '');
  const [proto, setProto] = useState<FirewallRuleInput['proto']>(draft.proto ?? 'tcp');
  const [where, setWhere] = useState<Where>('any');
  const [from, setFrom] = useState('');
  const [comment, setComment] = useState(draft.comment ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = firewallRuleInputSchema.safeParse({ action, port: port.replace('-', ':'), proto, from: where === 'any' ? 'any' : where === 'home' ? '192.168.0.0/16' : from, comment });
    if (!parsed.success) return setError(parsed.error.issues[0]!.message);
    setError(null);
    setBusy(true);
    const ok = await change(firewallApi.add(parsed.data), 'Regel toegevoegd.');
    setBusy(false);
    if (ok) onDone();
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4">
      <div>
        <Label>Wat moet er gebeuren?</Label>
        <Segmented label="Actie" value={action} onChange={setAction} options={[{ id: 'allow', label: 'Toestaan' }, { id: 'deny', label: 'Blokkeren' }, { id: 'limit', label: 'Beperken' }]} />
        {action === 'limit' && <p className="mt-1.5 text-[12.5px] text-subtle">Wie vaker dan 6 keer in 30 seconden verbinding zoekt, wordt geweigerd. Goed voor SSH.</p>}
      </div>
      <div className="grid grid-cols-[1fr_auto] items-end gap-3">
        <Field label="Poort" inputMode="text" autoFocus value={port} onChange={(e) => setPort(e.target.value)} placeholder="443 of 8000-8010" />
        <Segmented label="Type" value={proto} onChange={setProto} options={[{ id: 'tcp', label: 'TCP' }, { id: 'udp', label: 'UDP' }, { id: 'any', label: 'Beide' }]} />
      </div>
      <div>
        <Label>Van waar?</Label>
        <Segmented label="Van waar" value={where} onChange={setWhere} options={[{ id: 'any', label: 'Overal' }, { id: 'home', label: 'Alleen thuis' }, { id: 'custom', label: 'Eigen adres' }]} />
        {where === 'home' && <p className="mt-1.5 text-[12.5px] text-subtle">Alle adressen die met 192.168 beginnen. Gebruikt je netwerk andere adressen, kies dan ‘Eigen adres’.</p>}
        {where === 'custom' && <Field label="IP-adres of netwerk" className="mt-3" value={from} onChange={(e) => setFrom(e.target.value)} placeholder="192.168.0.0/24" autoCapitalize="none" spellCheck={false} />}
      </div>
      <Field label="Omschrijving (mag leeg)" maxLength={60} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="bv. Minecraft" />
      {error && <p className="text-[13px] text-danger">{error}</p>}
      <Button type="submit" variant="primary" className="w-full" loading={busy}>
        Toevoegen
      </Button>
    </form>
  );
}
