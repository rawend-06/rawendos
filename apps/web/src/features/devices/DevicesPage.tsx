import { Bell, Camera, Circle, Copy, Gamepad2, Laptop, Lightbulb, Monitor, MoreHorizontal, Pencil, Plus, Power, Printer, RefreshCw, Router, Search, Server, Smartphone, Speaker, Tablet, Trash2, Tv, type LucideIcon } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { createDeviceSchema, deviceKinds, deviceTitle, type Device, type DeviceKind } from '@rawendos/shared';
import { PageHeader } from '@/components/layout/PageHeader';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Badge } from '@/components/ui/Badge';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Field, inputClass } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { Tile } from '@/components/ui/Tile';
import { toast } from '@/components/ui/Toaster';
import { copyText, LoadError, Skeleton } from '@/features/network/parts';
import { useDeviceActions, useDevices, useWake } from '@/features/network/queries';
import { EmptyState, Select, SwitchRow } from '@/features/personal/ui';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { relativeTime, shortDateTime } from '@/lib/format';

export const deviceIcon: Record<DeviceKind, LucideIcon> = {
  computer: Monitor,
  laptop: Laptop,
  phone: Smartphone,
  tablet: Tablet,
  tv: Tv,
  printer: Printer,
  router: Router,
  server: Server,
  console: Gamepad2,
  speaker: Speaker,
  camera: Camera,
  smart: Lightbulb,
  other: Circle,
};
const kindLabel: Record<DeviceKind, string> = {
  computer: 'Computer',
  laptop: 'Laptop',
  phone: 'Gsm',
  tablet: 'Tablet',
  tv: 'Tv',
  printer: 'Printer',
  router: 'Modem of router',
  server: 'Server',
  console: 'Spelconsole',
  speaker: 'Luidspreker',
  camera: 'Camera',
  smart: 'Slim toestel',
  other: 'Iets anders',
};

type Filter = 'all' | 'online' | 'new' | 'wol';
type Sort = 'online' | 'name' | 'ip' | 'seen';

const ipValue = (ip: string | null) => (ip ? ip.split('.').reduce((n, p) => n * 256 + Number(p), 0) : Infinity);
const byName = (a: Device, b: Device) => deviceTitle(a).localeCompare(deviceTitle(b), 'nl');
const sorters: Record<Sort, (a: Device, b: Device) => number> = {
  online: (a, b) => Number(b.online) - Number(a.online) || byName(a, b),
  name: byName,
  ip: (a, b) => (ipValue(a.ip) === ipValue(b.ip) ? byName(a, b) : ipValue(a.ip) - ipValue(b.ip)),
  seen: (a, b) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0) || byName(a, b),
};

export function DevicesPage() {
  const { data, error } = useDevices();
  const actions = useDeviceActions();
  const wake = useWake();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('online');
  const [editing, setEditing] = useState<Device | 'new' | null>(null);

  const devices = data?.devices ?? [];
  const count = { online: devices.filter((d) => d.online).length, new: devices.filter((d) => d.isNew).length, wol: devices.filter((d) => d.wol).length };
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.devices ?? [])
      .filter((d) => filter === 'all' || (filter === 'online' ? d.online : filter === 'new' ? d.isNew : d.wol))
      .filter((d) => !needle || [d.name, d.hostname, d.vendor, d.ip, d.mac, kindLabel[d.kind]].some((v) => v?.toLowerCase().includes(needle)))
      .sort(sorters[sort]);
  }, [data, q, filter, sort]);

  const scanning = actions.scan.isPending || !!data?.scanning;
  const remove = async (d: Device) => {
    if (!(await ask({ title: `${deviceTitle(d)} vergeten?`, text: 'Is het toestel nog in je netwerk, dan komt het bij de volgende scan terug als nieuw toestel.', action: 'Vergeten' }))) return;
    actions.remove.mutate(d.mac, { onSuccess: () => toast.success('Toestel vergeten.'), onError: (e) => toast.error(errorMessage(e)) });
  };

  return (
    <>
      <PageHeader
        title="Apparaten"
        description="Alle toestellen in je netwerk. Computers zet je van hieruit aan."
        actions={
          <>
            {data?.source === 'demo' && (
              <Badge tone="warning" dot>
                Demo-gegevens
              </Badge>
            )}
            <Button size="sm" aria-label="Toestel toevoegen" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
              <span className="hidden sm:inline">Toevoegen</span>
            </Button>
            <Button size="sm" variant="primary" loading={scanning} icon={<RefreshCw className="size-4" />} onClick={() => actions.scan.mutate()}>
              {scanning ? 'Scannen…' : 'Scannen'}
            </Button>
          </>
        }
      />
      <Card className="flex-1 max-lg:flex-none">
        <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pt-4 sm:px-5">
          <div className="relative min-w-40 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-subtle" />
            <input aria-label="Toestellen zoeken" placeholder="Zoek op naam, merk of adres" value={q} onChange={(e) => setQ(e.target.value)} className={cn(inputClass, 'h-10 pl-10')} />
          </div>
          <Select aria-label="Sorteren" value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="w-40 [&_select]:h-10 [&_select]:text-[13.5px]">
            <option value="online">Online eerst</option>
            <option value="name">Op naam</option>
            <option value="ip">Op adres</option>
            <option value="seen">Laatst gezien</option>
          </Select>
          <Segmented
            small
            label="Filter"
            value={filter}
            onChange={setFilter}
            options={[
              { id: 'all', label: `Alle ${devices.length}` },
              { id: 'online', label: `Online ${count.online}` },
              { id: 'new', label: `Nieuw ${count.new}` },
              { id: 'wol', label: `Aan te zetten ${count.wol}` },
            ]}
          />
        </div>
        {(data?.error || count.new > 0) && (
          <div className="mx-4 mt-3 flex shrink-0 items-center gap-2.5 rounded-xl bg-accent-soft px-3 py-2 text-[13px] sm:mx-5">
            <Bell className="size-4 shrink-0 text-accent" />
            <span className="min-w-0 flex-1">{data?.error ? `Scannen lukte niet: ${data.error}` : count.new === 1 ? 'Er is 1 nieuw toestel. Ken je het?' : `Er zijn ${count.new} nieuwe toestellen. Ken je ze?`}</span>
            {count.new > 0 && (
              <button type="button" className="shrink-0 font-medium text-accent hover:underline" onClick={() => actions.seen.mutate()}>
                Ik ken ze
              </button>
            )}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2 [scrollbar-width:thin] sm:px-3">
          {!data ? (
            error ? (
              <LoadError error={error} />
            ) : (
              <Skeleton className="m-2 h-40" />
            )
          ) : list.length === 0 ? (
            <EmptyState icon={<Monitor />} title={devices.length ? 'Niets gevonden' : scanning ? 'Je netwerk wordt gescand' : 'Nog geen toestellen'}>
              {devices.length ? 'Probeer een andere zoekterm of filter.' : 'Elke 10 minuten kijkt RawendOS welke toestellen er zijn.'}
            </EmptyState>
          ) : (
            <ul>
              {list.map((d) => (
                <DeviceRow
                  key={d.mac}
                  device={d}
                  waking={wake.isPending && wake.variables?.mac === d.mac}
                  onWake={() => wake.mutate({ mac: d.mac, name: deviceTitle(d) })}
                  onEdit={() => setEditing(d)}
                  onRemove={() => remove(d)}
                  onKnown={() => actions.update.mutate({ mac: d.mac, isNew: false })}
                />
              ))}
            </ul>
          )}
        </div>
        {data?.lastScan && (
          <p className="shrink-0 border-t border-line px-5 py-2 text-[12px] text-subtle">
            Laatste scan {relativeTime(data.lastScan)} · {data.subnet}
          </p>
        )}
      </Card>
      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)} title={editing === 'new' ? 'Toestel toevoegen' : 'Toestel aanpassen'} description={editing === 'new' ? 'Handig voor een computer die nu uit staat maar die je op afstand wil aanzetten.' : undefined}>
        {editing && <DeviceForm device={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
      </Dialog>
    </>
  );
}

function DeviceRow({ device: d, waking, onWake, onEdit, onRemove, onKnown }: { device: Device; waking: boolean; onWake: () => void; onEdit: () => void; onRemove: () => void; onKnown: () => void }) {
  const Icon = deviceIcon[d.kind];
  const title = deviceTitle(d);
  const detail = [d.ip, d.vendor, d.name && d.hostname !== d.name ? d.hostname : null, d.randomMac ? 'wisselend adres' : null].filter((v): v is string => !!v && !title.includes(v));
  return (
    <li className="flex items-center gap-3 rounded-2xl px-2 py-2 transition-colors hover:bg-sunken sm:px-3">
      <span className="relative">
        <Tile tone={d.online ? 'green' : 'slate'} size={38} soft>
          <Icon />
        </Tile>
      </span>
      <button type="button" onClick={onEdit} className="min-w-0 flex-1 text-left" aria-label={`${title} aanpassen`}>
        <span className="flex items-center gap-2">
          <span className="truncate text-[14px] font-medium">{title}</span>
          {d.isNew && <Badge tone="accent">Nieuw</Badge>}
        </span>
        <span className="block truncate text-[12.5px] text-subtle tabular">{detail.join(' · ') || d.mac}</span>
      </button>
      {d.wol && !d.online && (
        <Button size="sm" variant="primary" loading={waking} icon={<Power className="size-4" />} onClick={onWake}>
          Aanzetten
        </Button>
      )}
      <span className="hidden w-36 shrink-0 truncate font-mono text-[12px] text-subtle lg:block">{d.mac}</span>
      <span className="hidden w-36 shrink-0 text-right text-[12.5px] text-muted sm:block" title={d.lastSeen ? shortDateTime(d.lastSeen) : undefined}>
        {d.online ? <span className="font-medium text-success">Online</span> : d.lastSeen ? `Gezien ${relativeTime(d.lastSeen)}` : 'Nog niet gezien'}
      </span>
      <ActionMenu
        trigger={<Button size="icon" variant="ghost" aria-label={`Acties voor ${title}`} icon={<MoreHorizontal className="size-4" />} />}
        actions={[
          { label: 'Aanpassen', icon: <Pencil />, onSelect: onEdit },
          { label: 'Ik ken dit toestel', icon: <Bell />, onSelect: onKnown, hidden: !d.isNew },
          { label: 'Aanzetten', icon: <Power />, onSelect: onWake, hidden: !d.wol },
          { label: 'IP-adres kopiëren', icon: <Copy />, onSelect: () => void copyText(d.ip ?? ''), hidden: !d.ip },
          { label: 'MAC-adres kopiëren', icon: <Copy />, onSelect: () => void copyText(d.mac) },
          null,
          { label: 'Vergeten', icon: <Trash2 />, onSelect: onRemove, danger: true },
        ]}
      />
    </li>
  );
}

function DeviceForm({ device, onDone }: { device: Device | null; onDone: () => void }) {
  const { create, update } = useDeviceActions();
  const [name, setName] = useState(device?.name ?? '');
  const [mac, setMac] = useState(device?.mac ?? '');
  const [kind, setKind] = useState<DeviceKind>(device?.kind ?? 'computer');
  const [wol, setWol] = useState(device?.wol ?? true);
  const [error, setError] = useState<string | null>(null);
  const done = { onSuccess: onDone, onError: (e: unknown) => setError(errorMessage(e)) };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (device) return update.mutate({ mac: device.mac, name: name.trim() || null, kind, wol, isNew: false }, done);
    const parsed = createDeviceSchema.safeParse({ name, mac, kind, wol });
    if (!parsed.success) return setError(parsed.error.issues[0]!.message);
    create.mutate(parsed.data, done);
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Naam" value={name} maxLength={60} autoFocus onChange={(e) => setName(e.target.value)} placeholder={device ? (device.hostname ?? 'bv. Gsm van mama') : 'bv. Gamepc'} />
      {!device && <Field label="MAC-adres" value={mac} onChange={(e) => setMac(e.target.value)} placeholder="00:1a:2b:3c:4d:5e" autoCapitalize="none" spellCheck={false} hint="In Windows: typ ipconfig /all in een opdrachtvenster en zoek ‘Fysiek adres’." />}
      <Select label="Soort" value={kind} onChange={(e) => setKind(e.target.value as DeviceKind)}>
        {deviceKinds.map((k) => (
          <option key={k} value={k}>
            {kindLabel[k]}
          </option>
        ))}
      </Select>
      <SwitchRow label="Op afstand aanzetten" hint="Wake-on-LAN moet ook aan staan in het BIOS van de computer. Het werkt het best via een netwerkkabel." checked={wol} onChange={setWol} />
      {error && <p className="text-[13px] text-danger">{error}</p>}
      <Button type="submit" variant="primary" className="w-full" loading={create.isPending || update.isPending}>
        Bewaren
      </Button>
    </form>
  );
}
