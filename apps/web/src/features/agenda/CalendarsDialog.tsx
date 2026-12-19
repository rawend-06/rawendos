import { Copy, Download, Link2, Plus, RefreshCw, Rss, Trash2, Upload } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import type { Calendar, ColorName } from '@rawendos/shared';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { inputClass } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { toast } from '@/components/ui/Toaster';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { relativeTime } from '@/lib/format';
import { colorVar, dotClass } from '@/features/personal/colors';
import { useCalendarActions } from '@/features/personal/queries';
import { ColorPicker, Label, Switch } from '@/features/personal/ui';
import { copyText } from '@/features/network/parts';

type Tab = 'list' | 'new' | 'subscribe';

export function CalendarsDialog({ open, onClose, calendars }: { open: boolean; onClose: () => void; calendars: Calendar[] }) {
  const [tab, setTab] = useState<Tab>('list');
  const [selected, setSelected] = useState<number | null>(null);
  const current = calendars.find((c) => c.id === selected) ?? null;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && (onClose(), setSelected(null), setTab('list'))} title={current ? current.name : 'Agenda’s'} description={current ? undefined : 'Eigen agenda’s, abonnementen en delen.'} className="sm:w-[min(94vw,34rem)]">
      {current ? (
        <CalendarDetail calendar={current} onBack={() => setSelected(null)} canDelete={current.kind !== 'local' || calendars.filter((c) => c.kind === 'local').length > 1} />
      ) : (
        <div className="space-y-4">
          <Segmented
            label="Onderdeel"
            value={tab}
            onChange={setTab}
            small
            options={[
              { id: 'list', label: 'Mijn agenda’s' },
              { id: 'new', label: 'Nieuwe agenda' },
              { id: 'subscribe', label: 'Abonneren' },
            ]}
          />
          {tab === 'list' && <CalendarList calendars={calendars} onOpen={setSelected} />}
          {tab === 'new' && <NewCalendar onDone={() => setTab('list')} />}
          {tab === 'subscribe' && <Subscribe onDone={() => setTab('list')} />}
        </div>
      )}
    </Dialog>
  );
}

function CalendarList({ calendars, onOpen }: { calendars: Calendar[]; onOpen: (id: number) => void }) {
  const actions = useCalendarActions();
  return (
    <div className="space-y-1">
      {calendars.map((c) => (
        <div key={c.id} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-sunken">
          <Switch checked={c.visible} onChange={(v) => actions.update.mutate({ id: c.id, visible: v })} label={`${c.name} tonen`} />
          <button onClick={() => onOpen(c.id)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
            <span className={dotClass} style={colorVar(c.color as ColorName)} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium">{c.name}</span>
              <span className={cn('block truncate text-[12px]', c.syncError ? 'text-danger' : 'text-subtle')}>
                {c.kind === 'subscription' ? (c.syncError ? c.syncError : c.lastSyncAt ? `Abonnement · bijgewerkt ${relativeTime(c.lastSyncAt)}` : 'Abonnement') : c.shareMode ? 'Eigen agenda · gedeeld' : 'Eigen agenda'}
              </span>
            </span>
          </button>
          {c.kind === 'subscription' && <Rss className="size-4 shrink-0 text-subtle" />}
          {c.shareMode && <Link2 className="size-4 shrink-0 text-subtle" />}
        </div>
      ))}
    </div>
  );
}

function NewCalendar({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [color, setColor] = useState<ColorName>('green');
  const actions = useCalendarActions();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    actions.create.mutate(
      { name: name.trim(), color },
      {
        onSuccess: () => {
          toast.success('Agenda gemaakt.');
          setName('');
          onDone();
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <Label htmlFor="cal-name">Naam</Label>
        <input id="cal-name" autoFocus required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="bv. Werk, Sport, Familie" className={inputClass} />
      </div>
      <ColorPicker value={color} onChange={(c) => c && setColor(c)} />
      <Button type="submit" variant="primary" loading={actions.create.isPending} disabled={!name.trim()} className="w-full">
        Agenda maken
      </Button>
    </form>
  );
}

function Subscribe({ onDone }: { onDone: () => void }) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [color, setColor] = useState<ColorName>('violet');
  const actions = useCalendarActions();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    actions.subscribe.mutate(
      { url: url.trim(), name: name.trim() || 'Abonnement', color },
      {
        onSuccess: (c) => {
          toast.success(`Geabonneerd op "${c.name}".`);
          onDone();
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-[13px] text-muted">Plak een .ics- of webcal-link (bv. van Google Agenda, Outlook, school of je sportclub). Het wordt elk half uur bijgewerkt en je kan het alleen bekijken.</p>
      <div>
        <Label htmlFor="sub-url">Link</Label>
        <input id="sub-url" autoFocus required type="text" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="webcal://… of https://….ics" className={inputClass} />
      </div>
      <div>
        <Label htmlFor="sub-name">Naam</Label>
        <input id="sub-name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="bv. Feestdagen, Voetbal" className={inputClass} />
      </div>
      <ColorPicker value={color} onChange={(c) => c && setColor(c)} />
      <Button type="submit" variant="primary" loading={actions.subscribe.isPending} disabled={!url.trim()} className="w-full">
        Abonneren
      </Button>
    </form>
  );
}

function CalendarDetail({ calendar: c, onBack, canDelete }: { calendar: Calendar; onBack: () => void; canDelete: boolean }) {
  const actions = useCalendarActions();
  const [name, setName] = useState(c.name);
  const file = useRef<HTMLInputElement>(null);
  const shareUrl = c.shareToken ? `${location.origin}/api/public/agenda/${c.shareToken}.ics` : null;
  const fail = (err: unknown) => toast.error(errorMessage(err));

  const remove = async () => {
    const question =
      c.kind === 'local'
        ? { title: `Agenda "${c.name}" verwijderen?`, text: 'Alle afspraken in deze agenda verdwijnen.' }
        : { title: `Abonnement "${c.name}" stoppen?`, text: 'De bron zelf blijft bestaan.', action: 'Stoppen' };
    if (!(await ask(question))) return;
    try {
      await actions.remove.mutateAsync(c.id);
      toast.success('Verwijderd.');
      onBack();
    } catch (err) {
      fail(err);
    }
  };

  const importFile = async (f: File) => {
    if (f.size > 10 * 1024 * 1024) return toast.error('Dit bestand is te groot (max. 10 MB).');
    try {
      const { count } = await actions.import.mutateAsync({ id: c.id, ics: await f.text() });
      toast.success(`${count} afspraken ingelezen.`);
    } catch (err) {
      fail(err);
    }
  };

  return (
    <div className="space-y-5">
      <button onClick={onBack} className="text-[13px] font-medium text-accent">
        ← Alle agenda’s
      </button>
      <div className="flex gap-2">
        <input aria-label="Naam" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        <Button variant="secondary" disabled={!name.trim() || name === c.name} onClick={() => actions.update.mutate({ id: c.id, name: name.trim() }, { onSuccess: () => toast.success('Naam bewaard.'), onError: fail })}>
          Bewaren
        </Button>
      </div>
      <ColorPicker value={c.color as ColorName} onChange={(color) => color && actions.update.mutate({ id: c.id, color }, { onError: fail })} />

      {c.kind === 'subscription' ? (
        <div className="space-y-2">
          <Label>Abonnement</Label>
          <p className="text-[12.5px] break-all text-muted">{c.url}</p>
          {c.syncError && <p className="text-[12.5px] text-danger">{c.syncError}</p>}
          <Button
            variant="secondary"
            icon={<RefreshCw className="size-4" />}
            loading={actions.sync.isPending}
            onClick={() => actions.sync.mutate(c.id, { onSuccess: (r) => toast.success(`Bijgewerkt: ${r.count} afspraken.`), onError: fail })}
          >
            Nu bijwerken
          </Button>
        </div>
      ) : (
        <>
          <div className="space-y-2">
            <Label>Delen (alleen lezen)</Label>
            <Segmented
              label="Delen"
              small
              value={c.shareMode ?? 'off'}
              onChange={(mode) => actions.share.mutate({ id: c.id, mode: mode === 'off' ? null : mode }, { onError: fail })}
              options={[
                { id: 'off', label: 'Niet gedeeld' },
                { id: 'busy', label: 'Alleen "bezet"' },
                { id: 'full', label: 'Alles' },
              ]}
            />
            {shareUrl && (
              <>
                <p className="text-[12.5px] text-muted">{c.shareMode === 'busy' ? 'Wie deze link heeft, ziet alleen wanneer je bezet bent, zonder titels of plaatsen.' : 'Wie deze link heeft, ziet al je afspraken in deze agenda.'} Plak hem in Google Agenda, Outlook of op een iPhone (Agenda › Abonnement).</p>
                <div className="flex gap-2">
                  <input readOnly value={shareUrl} aria-label="Deellink" onFocus={(e) => e.target.select()} className={cn(inputClass, 'text-[12.5px]')} />
                  <Button size="icon" variant="secondary" aria-label="Link kopiëren" icon={<Copy className="size-4" />} onClick={() => void copyText(shareUrl, 'Link gekopieerd.')} />
                </div>
                <button className="text-[12.5px] font-medium text-accent" onClick={() => actions.renew.mutate(c.id, { onSuccess: () => toast.success('Nieuwe link gemaakt. De oude werkt niet meer.'), onError: fail })}>
                  Nieuwe link maken (oude stopt)
                </button>
              </>
            )}
          </div>
          <div className="space-y-2">
            <Label>Importeren en exporteren</Label>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" icon={<Upload className="size-4" />} loading={actions.import.isPending} onClick={() => file.current?.click()}>
                .ics importeren
              </Button>
              <a href={`/api/agenda/calendars/${c.id}/export`} download className="inline-flex h-10 items-center gap-2 rounded-xl border border-line bg-surface-2 px-4 text-[14px] font-medium hover:bg-sunken">
                <Download className="size-4" /> .ics downloaden
              </a>
              <input ref={file} type="file" accept=".ics,text/calendar" hidden onChange={(e) => (e.target.files?.[0] && void importFile(e.target.files[0]), (e.target.value = ''))} />
            </div>
          </div>
        </>
      )}

      {canDelete && (
        <Button variant="danger" icon={<Trash2 className="size-4" />} onClick={remove}>
          {c.kind === 'local' ? 'Agenda verwijderen' : 'Abonnement stoppen'}
        </Button>
      )}
    </div>
  );
}

export function NewCalendarButton({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} className="inline-flex items-center gap-1 text-[12.5px] font-medium text-accent">
      <Plus className="size-3.5" /> Beheren
    </button>
  );
}
