import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { Clipboard, ClipboardPaste, Copy, Download, Eye, EllipsisVertical, ExternalLink, Link2, Link2Off, NotebookPen, Plus, Printer, RefreshCw, Search, Send, Share2, Smartphone, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { canPrint, extensionOf, isShareLive, shareDurations, type Clip, type ShareDuration, type SharedFile } from '@rawendos/shared';
import { Deck } from '@/components/layout/Deck';
import { PageHeader } from '@/components/layout/PageHeader';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Badge } from '@/components/ui/Badge';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { inputClass } from '@/components/ui/Field';
import { Tile } from '@/components/ui/Tile';
import { toast } from '@/components/ui/Toaster';
import { copyText, LoadError, Skeleton } from '@/features/network/parts';
import { useNoteActions } from '@/features/personal/queries';
import { EmptyState, Label, Select } from '@/features/personal/ui';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { bytes, relativeTime } from '@/lib/format';
import { clearIncoming, passFile, readIncoming, type Incoming } from './incoming';
import { PhoneGuide } from './PhoneGuide';
import { DropHint, fileIcon, isImageFile, linkState, Preview, useFileDrop, viewedText } from './parts';
import { linkOf, useClipActions, useClips, useShareActions, useShares, useUploads } from './queries';

const route = getRouteApi('/app/delen');

const durationLabel: Record<ShareDuration, string> = { '1h': '1 uur', '1d': '1 dag', '7d': '7 dagen', '30d': '30 dagen', never: 'Zonder einde' };

/** Deelt de link via het deelmenu van het toestel, of kopieert hem. */
async function shareLink(f: SharedFile) {
  if (!isShareLive(f)) return void toast.error('De link staat uit. Zet hem eerst weer aan.');
  const url = linkOf(f);
  if (navigator.share) {
    try {
      return await navigator.share({ title: f.name, url });
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
  }
  await copyText(url);
}

export function SharePage() {
  const search = route.useSearch();
  const navigate = useNavigate();
  const uploads = useUploads();
  const { data } = useShares();
  const clips = useClipActions();
  const [openId, setOpenId] = useState<string | null>(search.open ?? null);
  const [guide, setGuide] = useState(false);
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (search.open) setOpenId(search.open);
  }, [search.open]);

  useEffect(() => {
    if (!search.shared) return;
    void readIncoming().then((i) => (i.files.length || i.text ? setIncoming(i) : undefined));
  }, [search.shared]);

  const start = async (files: File[]) => {
    const done = await uploads.start(files);
    if (done.length === 1) toast.success(`${done[0]!.name} staat klaar.`, { label: 'Link kopiëren', run: () => void copyText(linkOf(done[0]!)) });
    else if (done.length) toast.success(`${done.length} bestanden staan klaar.`);
  };

  // Ctrl+V op deze pagina: een schermafdruk of bestand wordt gedeeld, tekst gaat naar het klembord.
  const onPaste = useRef<(e: ClipboardEvent) => void>(() => {});
  onPaste.current = (e) => {
    const inField = (e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable=true], [role=dialog]');
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length) {
      e.preventDefault();
      void start(files.map((f) => (f.name === 'image.png' ? new File([f], `Schermafdruk ${new Date().toLocaleString('nl-BE').replace(/[/:]/g, '-').replace(',', '')}.png`, { type: f.type }) : f)));
    } else if (!inField) {
      const text = e.clipboardData?.getData('text/plain').trim();
      if (text) clips.add.mutate(text, { onSuccess: () => toast.success('Op je gedeeld klembord gezet.') });
    }
  };
  useEffect(() => {
    const handler = (e: ClipboardEvent) => onPaste.current(e);
    window.addEventListener('paste', handler);
    return () => window.removeEventListener('paste', handler);
  }, []);

  const closeSearch = () => void navigate({ to: '/delen', search: {}, replace: true });
  const open = data?.files.find((f) => f.id === openId);

  return (
    <>
      <PageHeader
        title="Delen"
        description="Tekst en bestanden tussen je gsm en laptop, of met iemand anders via een link."
        actions={
          <>
            <Button size="sm" aria-label="Delen vanaf je gsm" icon={<Smartphone className="size-4" />} onClick={() => setGuide(true)}>
              <span className="hidden sm:inline">Vanaf je gsm</span>
            </Button>
            <Button size="sm" variant="primary" icon={<Upload className="size-4" />} onClick={() => picker.current?.click()}>
              Bestand delen
            </Button>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              aria-label="Bestanden kiezen"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (files.length) void start(files);
              }}
            />
          </>
        }
      />
      <Deck className="grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]" labels={['Bestanden', 'Klembord']}>
        <FilesCard uploads={uploads.items} onFiles={(f) => void start(f)} onOpen={setOpenId} onPick={() => picker.current?.click()} />
        <ClipboardCard />
      </Deck>

      <Dialog
        open={!!open}
        onOpenChange={(o) => {
          if (o) return;
          setOpenId(null);
          if (search.open) closeSearch();
        }}
        title={open?.name ?? 'Bestand'}
        description={open ? `${bytes(open.size)} · gedeeld ${relativeTime(open.createdAt)}` : undefined}
        className="sm:w-[min(92vw,36rem)]"
      >
        {open && <FileDetail key={open.id} file={open} onClose={() => setOpenId(null)} />}
      </Dialog>
      <PhoneGuide open={guide} onOpenChange={setGuide} />
      <Dialog
        open={!!incoming}
        onOpenChange={(o) => {
          if (o) return;
          setIncoming(null);
          void clearIncoming();
          closeSearch();
        }}
        title="Wat wil je ermee doen?"
        description={incoming ? (incoming.files.length ? incoming.files.map((f) => f.name).join(', ').slice(0, 160) : incoming.text.slice(0, 160)) : undefined}
      >
        {incoming && (
          <div className="grid gap-2">
            {incoming.files.length > 0 && (
              <Button
                variant="primary"
                size="lg"
                icon={<Share2 className="size-4" />}
                onClick={() => {
                  void start(incoming.files);
                  setIncoming(null);
                  void clearIncoming();
                  closeSearch();
                }}
              >
                Bij Delen zetten
              </Button>
            )}
            {incoming.files.length === 1 && (
              <Button
                size="lg"
                icon={<Printer className="size-4" />}
                onClick={() => {
                  passFile(incoming.files[0]!);
                  void clearIncoming();
                  void navigate({ to: '/printer' });
                }}
              >
                Afdrukken
              </Button>
            )}
            {incoming.text && (
              <Button
                variant={incoming.files.length ? 'secondary' : 'primary'}
                size="lg"
                icon={<Clipboard className="size-4" />}
                onClick={() =>
                  clips.add.mutate(incoming.text, {
                    onSuccess: () => {
                      toast.success('Op je gedeeld klembord gezet.');
                      setIncoming(null);
                      void clearIncoming();
                      closeSearch();
                    },
                  })
                }
              >
                Op het klembord zetten
              </Button>
            )}
          </div>
        )}
      </Dialog>
    </>
  );
}

// ---------------------------------------------------------------- bestanden

function FilesCard({ uploads, onFiles, onOpen, onPick }: { uploads: ReturnType<typeof useUploads>['items']; onFiles: (files: File[]) => void; onOpen: (id: string) => void; onPick: () => void }) {
  const { data, error } = useShares();
  const drop = useFileDrop(onFiles);
  return (
    <Card {...drop.handlers}>
      <DropHint show={drop.over}>Laat los om te delen</DropHint>
      <CardHeader icon={<Share2 />} title="Bestanden" description={data ? `${data.files.length === 1 ? '1 bestand' : `${data.files.length} bestanden`} · ${bytes(data.used)} van ${bytes(data.quota)} gebruikt` : 'Delen met een link'} />
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2 [scrollbar-width:thin] sm:px-3">
        {uploads.map((u) => (
          <div key={u.id} className="mx-2 mb-2 rounded-2xl bg-accent-soft px-3 py-2.5">
            <div className="flex items-center gap-2 text-[13.5px]">
              <span className="min-w-0 flex-1 truncate font-medium">{u.name}</span>
              <span className="text-muted tabular">{Math.round(u.progress * 100)}%</span>
              <button type="button" onClick={u.cancel} className="grid size-7 place-items-center rounded-lg text-subtle hover:bg-sunken hover:text-fg" aria-label={`Upload van ${u.name} stoppen`}>
                <X className="size-4" />
              </button>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-sunken">
              <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${u.progress * 100}%` }} />
            </div>
          </div>
        ))}
        {!data ? (
          error ? (
            <LoadError error={error} />
          ) : (
            <Skeleton className="m-2 h-40" />
          )
        ) : !data.files.length && !uploads.length ? (
          <EmptyState icon={<Upload />} title="Nog niets gedeeld">
            <p>Sleep een bestand hierheen, plak een schermafdruk, of kies er een.</p>
            <Button size="sm" variant="primary" className="mt-3" onClick={onPick}>
              Bestand kiezen
            </Button>
          </EmptyState>
        ) : (
          <ul>
            {data.files.map((f) => (
              <FileRow key={f.id} file={f} onOpen={() => onOpen(f.id)} />
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

/** Dezelfde acties in de lijst en in het venster. */
function useFileMenu(f: SharedFile, onGone?: () => void) {
  const { update, renew, remove } = useShareActions();
  const navigate = useNavigate();
  const live = isShareLive(f);
  return {
    print: () => void navigate({ to: '/printer', search: { share: f.id } }),
    canPrint: canPrint(f.name) || extensionOf(f.name) === 'heic',
    toggle: () => (live ? update.mutate({ id: f.id, stopped: true }, { onSuccess: () => toast.info('De link werkt niet meer.') }) : update.mutate({ id: f.id, expires: '7d' }, { onSuccess: () => toast.success('De link werkt weer, 7 dagen lang.') })),
    renew: () => renew.mutate(f.id, { onSuccess: () => toast.success('Er is een nieuwe link. De oude werkt niet meer.') }),
    remove: async () => {
      if (await ask({ title: `${f.name} wissen?`, text: 'Het bestand en de link zijn dan weg.', action: 'Wissen' })) remove.mutate(f.id, { onSuccess: onGone });
    },
  };
}

function FileRow({ file: f, onOpen }: { file: SharedFile; onOpen: () => void }) {
  const menu = useFileMenu(f);
  const Icon = fileIcon(f.name);
  const state = linkState(f);
  const live = isShareLive(f);
  return (
    <li className="flex items-center gap-3 rounded-2xl px-2 py-2 transition-colors hover:bg-sunken sm:px-3">
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`${f.name} bekijken`}>
        {isImageFile(f.name) && f.size < 4 * 1024 * 1024 ? (
          <img src={`/api/shares/${f.id}/file?inline=1`} alt="" loading="lazy" className="size-[38px] shrink-0 rounded-xl object-cover" />
        ) : (
          <Tile size={38} soft>
            <Icon />
          </Tile>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-medium">{f.name}</span>
          <span className="block truncate text-[12.5px] text-subtle">
            {bytes(f.size)} · {relativeTime(f.createdAt)}
            {f.views > 0 && ` · ${f.views}× bekeken`}
          </span>
        </span>
      </button>
      <Badge tone={state.tone} className="max-sm:hidden">
        {state.label}
      </Badge>
      <Button size="icon" variant="ghost" aria-label={`Link van ${f.name} delen`} disabled={!live} icon={<Send className="size-4" />} onClick={() => void shareLink(f)} />
      <ActionMenu
        trigger={<Button size="icon" variant="ghost" aria-label={`Acties voor ${f.name}`} icon={<EllipsisVertical className="size-4" />} />}
        actions={[
          { label: 'Bekijken', icon: <Eye />, onSelect: onOpen },
          { label: 'Link kopiëren', icon: <Copy />, onSelect: () => void copyText(linkOf(f)), hidden: !live },
          { label: 'Downloaden', icon: <Download />, onSelect: () => location.assign(`/api/shares/${f.id}/file`) },
          { label: 'Afdrukken', icon: <Printer />, onSelect: menu.print, hidden: !menu.canPrint },
          null,
          { label: live ? 'Link stoppen' : 'Link weer aanzetten', icon: live ? <Link2Off /> : <Link2 />, onSelect: menu.toggle },
          { label: 'Nieuwe link maken', icon: <RefreshCw />, onSelect: menu.renew },
          null,
          { label: 'Wissen', icon: <Trash2 />, onSelect: menu.remove, danger: true },
        ]}
      />
    </li>
  );
}

function FileDetail({ file: f, onClose }: { file: SharedFile; onClose: () => void }) {
  const { update } = useShareActions();
  const menu = useFileMenu(f, onClose);
  const [name, setName] = useState(f.name);
  const live = isShareLive(f);
  const state = linkState(f);
  const url = `/api/shares/${f.id}/file?inline=1`;

  const rename = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() && name !== f.name) update.mutate({ id: f.id, name }, { onSuccess: (n) => (setName(n.name), toast.success('Naam aangepast.')) });
  };

  return (
    <div className="space-y-4">
      <Preview url={url} name={f.name} type={f.type} className="h-[min(38vh,340px)]" />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" icon={<Download className="size-4" />} onClick={() => location.assign(`/api/shares/${f.id}/file`)}>
          Downloaden
        </Button>
        {/^(application\/pdf|image\/|video\/|text\/)/.test(f.type) && (
          <Button size="sm" icon={<ExternalLink className="size-4" />} onClick={() => window.open(url, '_blank', 'noopener')}>
            Groot openen
          </Button>
        )}
        {menu.canPrint && (
          <Button size="sm" icon={<Printer className="size-4" />} onClick={menu.print}>
            Afdrukken
          </Button>
        )}
      </div>

      <section className="glass-inset space-y-3 rounded-2xl p-3.5" aria-label="Link">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 text-[13.5px] font-medium">Link om te delen</p>
          <Badge tone={state.tone} dot>
            {state.label}
          </Badge>
        </div>
        {live && (
          <div className="flex gap-2">
            <input readOnly aria-label="Link" value={linkOf(f)} onFocus={(e) => e.target.select()} className={cn(inputClass, '!h-10 min-w-0 flex-1 !text-[13px]')} />
            <Button size="icon" aria-label="Link kopiëren" icon={<Copy className="size-4" />} onClick={() => void copyText(linkOf(f))} />
            {'share' in navigator && <Button size="icon" variant="primary" aria-label="Link versturen" icon={<Send className="size-4" />} onClick={() => void shareLink(f)} />}
          </div>
        )}
        <p className="text-[12.5px] text-muted">{viewedText(f)}</p>
        <div className="flex flex-wrap items-end gap-2">
          <Select
            label="Vanaf nu geldig voor"
            value=""
            onChange={(e) => update.mutate({ id: f.id, expires: e.target.value as ShareDuration }, { onSuccess: () => toast.success('De link is verlengd.') })}
            className="min-w-40 flex-1 [&_select]:h-10 [&_select]:text-[13.5px]"
          >
            <option value="" disabled>
              Kies hoe lang…
            </option>
            {shareDurations.map((d) => (
              <option key={d} value={d}>
                {durationLabel[d]}
              </option>
            ))}
          </Select>
          <Button icon={<RefreshCw className="size-4" />} onClick={menu.renew}>
            Nieuwe link
          </Button>
          <Button icon={live ? <Link2Off className="size-4" /> : <Link2 className="size-4" />} onClick={menu.toggle}>
            {live ? 'Stoppen' : 'Aanzetten'}
          </Button>
        </div>
      </section>

      <form onSubmit={rename}>
        <Label htmlFor="share-name">Naam</Label>
        <div className="flex gap-2">
          <input id="share-name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} className={cn(inputClass, 'min-w-0 flex-1')} />
          <Button type="submit" className="!h-11" disabled={!name.trim() || name === f.name} loading={update.isPending && !!update.variables?.name}>
            Hernoemen
          </Button>
        </div>
      </form>
      <Button variant="ghost" className="w-full !text-danger" icon={<Trash2 className="size-4" />} onClick={menu.remove}>
        Bestand wissen
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------- gedeeld klembord

const asUrl = (text: string) => (/^https?:\/\/\S+$/i.test(text.trim()) ? text.trim() : null);

function ClipboardCard() {
  const { data, error } = useClips();
  const { add, remove, clear } = useClipActions();
  const { create } = useNoteActions();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const list = (data ?? []).filter((c) => !needle || c.text.toLowerCase().includes(needle));

  const save = () => {
    if (text.trim()) add.mutate(text, { onSuccess: () => setText('') });
  };
  const paste = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip.trim()) add.mutate(clip);
      else toast.info('Je klembord is leeg.');
    } catch {
      toast.error('Je browser laat dit niet toe. Plak de tekst zelf in het vak.');
    }
  };
  const toNote = (c: Clip) => create.mutate({ title: '', content: c.text }, { onSuccess: () => toast.success('Bewaard als notitie.'), onError: (e) => toast.error(errorMessage(e)) });

  return (
    <Card>
      <CardHeader
        icon={<Clipboard />}
        title="Gedeeld klembord"
        description="Op al je toestellen hetzelfde"
        action={
          !!data?.length && (
            <Button size="sm" variant="ghost" onClick={async () => (await ask({ title: 'Het hele gedeelde klembord wissen?', action: 'Wissen' })) && clear.mutate()}>
              Alles wissen
            </Button>
          )
        }
      />
      <div className="shrink-0 space-y-2 px-4 pt-3 sm:px-5">
        <textarea
          aria-label="Tekst voor het klembord"
          placeholder="Typ of plak hier tekst…"
          value={text}
          rows={2}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save();
          }}
          className={cn(inputClass, 'h-auto resize-none py-2.5 text-[14px] leading-relaxed')}
        />
        <div className="flex gap-2">
          <Button size="sm" variant="primary" icon={<Plus className="size-4" />} disabled={!text.trim()} loading={add.isPending} onClick={save}>
            Toevoegen
          </Button>
          <Button size="sm" icon={<ClipboardPaste className="size-4" />} onClick={() => void paste()}>
            Plakken
          </Button>
          {(data?.length ?? 0) > 3 && (
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-subtle" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Zoeken" aria-label="Zoeken in het klembord" className={cn(inputClass, '!h-8 rounded-xl pl-8 !text-[13px]')} />
            </div>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2 [scrollbar-width:thin] sm:px-3">
        {!data ? (
          error ? (
            <LoadError error={error} />
          ) : (
            <Skeleton className="m-2" />
          )
        ) : !list.length ? (
          <EmptyState icon={<Clipboard />} title={needle ? 'Niets gevonden' : 'Nog leeg'}>
            {needle ? 'Probeer een ander woord.' : 'Wat je hier plakt, staat meteen ook op je andere toestellen.'}
          </EmptyState>
        ) : (
          <ul>
            {list.map((c) => (
              <li key={c.id} className="group flex items-start gap-1 rounded-2xl px-2 py-1.5 transition-colors hover:bg-sunken sm:px-3">
                <button type="button" onClick={() => void copyText(c.text)} className="min-w-0 flex-1 py-1 text-left" title="Klik om te kopiëren">
                  <span className="line-clamp-3 text-[13.5px] leading-snug break-words whitespace-pre-wrap">{c.text}</span>
                  <span className="text-[12px] text-subtle">{relativeTime(c.createdAt)}</span>
                </button>
                <Button size="icon" variant="ghost" aria-label="Kopiëren" icon={<Copy className="size-4" />} onClick={() => void copyText(c.text)} />
                <ActionMenu
                  trigger={<Button size="icon" variant="ghost" aria-label="Meer acties" icon={<EllipsisVertical className="size-4" />} />}
                  actions={[
                    { label: 'Link openen', icon: <ExternalLink />, onSelect: () => window.open(asUrl(c.text)!, '_blank', 'noopener,noreferrer'), hidden: !asUrl(c.text) },
                    { label: 'Bewaren als notitie', icon: <NotebookPen />, onSelect: () => toNote(c) },
                    null,
                    { label: 'Wissen', icon: <Trash2 />, onSelect: () => remove.mutate(c.id), danger: true },
                  ]}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
