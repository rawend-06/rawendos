import {
  ArrowUp,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  File,
  FileCode,
  FilePlus,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  FolderUp,
  HardDrive,
  Image,
  KeyRound,
  Link2,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useDeferredValue, useEffect, useRef, useState, type DragEvent } from 'react';
import type { FileEntry } from '@rawendos/shared';
import { Deck } from '@/components/layout/Deck';
import { PageHeader } from '@/components/layout/PageHeader';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Badge } from '@/components/ui/Badge';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { inputClass } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { isCancelled, withConfirm } from '@/features/admin/confirm';
import { downloadUrl, uploadFile, useDir, useFileActions, useFileRoots, useFileSearch, usePref, useTrash } from '@/features/admin/queries';
import { fromDrop, fromInput, type PickedFile } from '@/features/hosting/upload';
import { SourceBadge } from '@/features/server/SourceBadge';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { bytes, relativeTime, shortDateTime } from '@/lib/format';
import { ChmodDialog, FileViewer, PromptDialog } from './FileDialogs';

const sep = (path: string) => (path.includes('\\') && !path.includes('/') ? '\\' : '/');
const join = (dir: string, name: string) => `${dir.replace(/[\\/]+$/, '')}${sep(dir)}${name}`;
const parentOf = (path: string) => path.replace(/[\\/][^\\/]+$/, '') || '/';

function iconFor(e: FileEntry) {
  if (e.type === 'dir') return <Folder className="size-4 text-accent" />;
  if (e.type === 'link') return <Link2 className="size-4 text-subtle" />;
  if (/\.(png|jpe?g|gif|webp|avif|svg|ico)$/i.test(e.name)) return <Image className="size-4 text-subtle" />;
  if (/\.(md|txt|log)$/i.test(e.name)) return <FileText className="size-4 text-subtle" />;
  if (/\.(js|ts|tsx|jsx|json|ya?ml|sh|py|css|html|env|conf|toml|caddy)$|^(Dockerfile|Caddyfile|\.env.*)$/i.test(e.name)) return <FileCode className="size-4 text-subtle" />;
  return <File className="size-4 text-subtle" />;
}

type Dialog =
  | { kind: 'new'; type: 'file' | 'dir' }
  | { kind: 'rename'; entry: FileEntry }
  | { kind: 'move'; entry: FileEntry }
  | null;

export function FilesPage() {
  const roots = useFileRoots();
  const [path, setPath] = useState<string | null>(null);
  const [view, setView] = useState<'files' | 'trash'>('files');
  const [showHidden, setShowHidden] = useState(false);
  const [query, setQuery] = useState('');
  const q = useDeferredValue(query.trim());
  const [focus, setFocus] = useState({ index: 1, key: 0 });
  const favorites = usePref('files.favorites', []);

  useEffect(() => {
    if (!path && roots.data?.[0]) setPath(roots.data[0].path);
  }, [roots.data, path]);

  const go = (p: string) => {
    setPath(p);
    setView('files');
    setQuery('');
    setFocus((f) => ({ index: 1, key: f.key + 1 }));
  };

  return (
    <>
      <PageHeader title="Bestanden" description="Bekijken, bewerken, uploaden en opruimen op je server." actions={<SourceBadge />} />
      {roots.isError ? (
        <Card className="flex-1">
          <CardBody className="grid place-items-center text-[14px] text-muted">{errorMessage(roots.error)}</CardBody>
        </Card>
      ) : (
        <Deck className="grid-cols-[minmax(0,15rem)_minmax(0,1fr)]" labels={['Plaatsen', 'Bestanden']} start={1} focus={focus}>
          <Places
            roots={roots.data ?? []}
            favorites={favorites.value}
            current={view === 'trash' ? null : path}
            trash={view === 'trash'}
            onGo={go}
            onTrash={() => {
              setView('trash');
              setFocus((f) => ({ index: 1, key: f.key + 1 }));
            }}
            onUnfavorite={(p) => favorites.set(favorites.value.filter((f) => f !== p))}
          />
          {view === 'trash' ? (
            <TrashCard />
          ) : (
            path && (
              <Browser
                path={path}
                roots={roots.data ?? []}
                onGo={go}
                showHidden={showHidden}
                setShowHidden={setShowHidden}
                query={query}
                setQuery={setQuery}
                q={q}
                favorites={favorites.value}
                toggleFavorite={(p) => favorites.set(favorites.value.includes(p) ? favorites.value.filter((f) => f !== p) : [...favorites.value, p])}
              />
            )
          )}
        </Deck>
      )}
    </>
  );
}

// ---------------------------------------------------------------- plaatsen

function Places({
  roots,
  favorites,
  current,
  trash,
  onGo,
  onTrash,
  onUnfavorite,
}: {
  roots: { path: string; label: string }[];
  favorites: string[];
  current: string | null;
  trash: boolean;
  onGo: (p: string) => void;
  onTrash: () => void;
  onUnfavorite: (p: string) => void;
}) {
  const item = (active: boolean) =>
    cn('group flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-[13.5px] transition-colors', active ? 'bg-brand text-white' : 'text-muted hover:bg-sunken hover:text-fg');
  return (
    <Card className="h-full">
      <CardHeader icon={<HardDrive />} title="Plaatsen" description="Mappen en favorieten" />
      <CardBody className="space-y-4">
        <div className="space-y-0.5">
          {roots.map((r) => (
            <button key={r.path} onClick={() => onGo(r.path)} className={item(current === r.path)} title={r.path}>
              <HardDrive className="size-4 shrink-0" />
              <span className="truncate">{r.label}</span>
            </button>
          ))}
        </div>
        <div>
          <p className="mb-1 px-2.5 text-[11.5px] font-medium text-subtle">Favorieten</p>
          {favorites.length === 0 && <p className="px-2.5 text-[12.5px] text-subtle">Klik op ☆ bij een map om ze hier te zetten.</p>}
          <div className="space-y-0.5">
            {favorites.map((f) => (
              <div key={f} className="relative">
                <button onClick={() => onGo(f)} className={cn(item(current === f), 'pr-8')} title={f}>
                  <Star className="size-4 shrink-0" />
                  <span className="truncate">{f.split(/[\\/]/).pop() || f}</span>
                </button>
                <button
                  onClick={() => onUnfavorite(f)}
                  className="absolute top-1/2 right-1.5 grid size-6 -translate-y-1/2 place-items-center rounded-lg text-subtle opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-sunken hover:text-fg focus:opacity-100 [div:hover>&]:opacity-100"
                  aria-label={`${f} uit favorieten halen`}
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
        <button onClick={onTrash} className={item(trash)}>
          <Trash2 className="size-4 shrink-0" />
          Prullenbak
        </button>
      </CardBody>
    </Card>
  );
}

// ---------------------------------------------------------------- bladeren

function Browser({
  path,
  roots,
  onGo,
  showHidden,
  setShowHidden,
  query,
  setQuery,
  q,
  favorites,
  toggleFavorite,
}: {
  path: string;
  roots: { path: string; label: string }[];
  onGo: (p: string) => void;
  showHidden: boolean;
  setShowHidden: (v: boolean) => void;
  query: string;
  setQuery: (v: string) => void;
  q: string;
  favorites: string[];
  toggleFavorite: (p: string) => void;
}) {
  const dir = useDir(path);
  const search = useFileSearch(path, q);
  const actions = useFileActions();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [chmodEntry, setChmodEntry] = useState<FileEntry | null>(null);
  const [viewing, setViewing] = useState<FileEntry | null>(null);
  const [over, setOver] = useState(false);
  const [upload, setUpload] = useState<{ done: number; total: number; name: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  const listing = dir.data;
  const searching = q.length >= 2;
  const entries = (searching ? (search.data?.entries ?? []) : (listing?.entries ?? [])).filter((e) => showHidden || !e.hidden);
  const root = roots.find((r) => listing?.root === r.path) ?? roots[0];

  // Kruimelpad: hoofdmap + mappen daaronder.
  const crumbs: { label: string; path: string }[] = [];
  if (listing && root) {
    crumbs.push({ label: root.label, path: root.path });
    const rest = listing.path.slice(root.path.length).split(/[\\/]/).filter(Boolean);
    let acc = root.path;
    for (const part of rest) {
      acc = join(acc, part);
      crumbs.push({ label: part, path: acc });
    }
  }

  const open = (e: FileEntry) => (e.type === 'dir' ? onGo(e.path) : setViewing(e));

  const doUpload = async (files: PickedFile[]) => {
    if (!files.length || !listing) return;
    const total = files.reduce((s, f) => s + f.file.size, 0);
    let done = 0;
    try {
      for (const f of files) {
        setUpload({ done, total, name: f.path });
        await uploadFile(listing.path, f.path, f.file, (loaded) => setUpload({ done: done + loaded, total, name: f.path }));
        done += f.file.size;
      }
      toast.success(files.length === 1 ? `${files[0]!.path} geüpload.` : `${files.length} bestanden geüpload.`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setUpload(null);
      void actions.refresh();
    }
  };

  const drop = async (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    await doUpload(e.dataTransfer.items?.length ? await fromDrop(e.dataTransfer.items) : fromInput(e.dataTransfer.files));
  };

  const trash = (entry: FileEntry) =>
    actions.trash.mutate(entry.path, {
      onSuccess: () => toast.success(`${entry.name} staat in de prullenbak.`),
      onError: (err) => toast.error(errorMessage(err)),
    });

  const isFav = favorites.includes(path);

  return (
    <Card className="h-full" onDragOver={(e) => (e.preventDefault(), setOver(true))} onDragLeave={(e) => e.currentTarget === e.target && setOver(false)} onDrop={drop}>
      {/* werkbalk */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pt-4 sm:px-5">
        <Button size="icon" variant="ghost" className="size-8" aria-label="Map hoger" disabled={!listing?.parent} onClick={() => listing?.parent && onGo(listing.parent)}>
          <ArrowUp className="size-4" />
        </Button>
        <nav aria-label="Pad" className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto text-[13.5px] [scrollbar-width:none]">
          {crumbs.map((c, i) => (
            <span key={c.path} className="flex shrink-0 items-center gap-0.5">
              {i > 0 && <ChevronRight className="size-3.5 text-subtle" />}
              <button onClick={() => onGo(c.path)} className={cn('rounded-lg px-1.5 py-1 hover:bg-sunken', i === crumbs.length - 1 ? 'font-semibold text-fg' : 'text-muted')}>
                {c.label}
              </button>
            </span>
          ))}
        </nav>
        <Button size="icon" variant="ghost" className="size-8" aria-label={isFav ? 'Uit favorieten' : 'Aan favorieten toevoegen'} aria-pressed={isFav} onClick={() => toggleFavorite(path)}>
          <Star className={cn('size-4', isFav && 'fill-current text-warning')} />
        </Button>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-4 pt-2.5 sm:px-5">
        <div className="relative min-w-40 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-subtle" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Zoek in deze map en submappen" aria-label="Bestanden zoeken" className={cn(inputClass, 'h-8 rounded-xl pl-8 text-[13px]')} />
        </div>
        <Button size="sm" icon={<FolderPlus className="size-3.5" />} onClick={() => setDialog({ kind: 'new', type: 'dir' })}>
          Map
        </Button>
        <Button size="sm" icon={<FilePlus className="size-3.5" />} onClick={() => setDialog({ kind: 'new', type: 'file' })}>
          Bestand
        </Button>
        <ActionMenu
          trigger={
            <Button size="sm" variant="primary" icon={<Upload className="size-3.5" />}>
              Uploaden
            </Button>
          }
          actions={[
            { label: 'Bestanden kiezen', icon: <Upload />, onSelect: () => fileInput.current?.click() },
            { label: 'Map kiezen', icon: <FolderUp />, onSelect: () => folderInput.current?.click() },
          ]}
        />
        <Button size="icon" variant="ghost" className="size-8" aria-pressed={showHidden} aria-label={showHidden ? 'Verborgen bestanden verbergen' : 'Verborgen bestanden tonen'} title="Verborgen bestanden" onClick={() => setShowHidden(!showHidden)}>
          {showHidden ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
        </Button>
        <input ref={fileInput} type="file" multiple className="hidden" onChange={(e) => e.target.files && void doUpload(fromInput(e.target.files).map((f) => ({ ...f, path: f.file.name })))} />
        <input ref={folderInput} type="file" multiple className="hidden" {...({ webkitdirectory: '' } as object)} onChange={(e) => e.target.files && void doUpload(fromInput(e.target.files))} />
      </div>

      {upload && (
        <div className="mx-4 mt-2.5 shrink-0 sm:mx-5">
          <div className="flex justify-between text-[12px] text-muted">
            <span className="truncate">Uploaden: {upload.name}</span>
            <span className="tabular">{Math.round((upload.done / Math.max(1, upload.total)) * 100)}%</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sunken">
            <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${(upload.done / Math.max(1, upload.total)) * 100}%` }} />
          </div>
        </div>
      )}

      <CardBody className={cn('relative mt-1', over && 'rounded-2xl ring-2 ring-accent ring-inset')}>
        {dir.isError && !searching && <p className="py-6 text-center text-[13px] text-danger">{errorMessage(dir.error)}</p>}
        {(dir.isLoading || (searching && search.isLoading)) && <div className="h-40 animate-pulse rounded-2xl bg-sunken" />}
        {searching && search.data && (
          <p className="mb-2 text-[12.5px] text-muted">
            {search.data.entries.length} resultaten voor “{q}”{search.data.truncated && ' (eerste 200)'}
          </p>
        )}
        {listing && (
          <table className="w-full table-fixed text-left text-[13px]">
            <thead className="sticky top-0 z-10 bg-surface-solid text-[12px] text-subtle">
              <tr className="border-b border-line">
                <th className="py-2 pr-2 font-medium">Naam</th>
                <th className="hidden w-24 px-2 py-2 text-right font-medium sm:table-cell">Grootte</th>
                <th className="hidden w-32 px-2 py-2 font-medium md:table-cell">Gewijzigd</th>
                <th className="hidden w-16 px-2 py-2 font-medium lg:table-cell">Rechten</th>
                <th className="w-10 py-2">
                  <span className="sr-only">Acties</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {entries.map((e) => (
                <tr key={e.path} className="group cursor-pointer hover:bg-sunken" onDoubleClick={() => open(e)} onClick={() => open(e)}>
                  <td className="py-2.5 pr-2 sm:py-1.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {iconFor(e)}
                      <span className={cn('truncate', e.hidden && 'text-muted')}>{e.name}</span>
                      {e.type !== 'dir' && <span className="ml-auto shrink-0 text-[11.5px] text-subtle tabular sm:hidden">{bytes(e.size)}</span>}
                      {searching && <span className="hidden truncate text-[11.5px] text-subtle sm:inline">{parentOf(e.path)}</span>}
                    </div>
                  </td>
                  <td className="hidden px-2 py-1.5 text-right text-muted tabular sm:table-cell">{e.type === 'dir' ? '–' : bytes(e.size)}</td>
                  <td className="hidden px-2 py-1.5 text-muted md:table-cell" title={shortDateTime(e.modifiedAt)}>
                    {relativeTime(e.modifiedAt)}
                  </td>
                  <td className="hidden px-2 py-1.5 font-mono text-[12px] text-subtle lg:table-cell">{e.mode}</td>
                  <td className="py-1 text-right" onClick={(ev) => ev.stopPropagation()}>
                    <ActionMenu
                      trigger={
                        <button className="grid size-10 place-items-center rounded-lg text-subtle hover:bg-surface-2 sm:size-8 hover:text-fg" aria-label={`Acties voor ${e.name}`}>
                          <MoreHorizontal className="size-4" />
                        </button>
                      }
                      actions={[
                        { label: e.type === 'dir' ? 'Openen' : 'Bekijken of bewerken', icon: <FileText />, onSelect: () => open(e) },
                        { label: 'Downloaden', icon: <Download />, onSelect: () => window.open(downloadUrl(e.path), '_self'), hidden: e.type === 'dir' },
                        { label: favorites.includes(e.path) ? 'Uit favorieten' : 'Aan favorieten', icon: <Star />, onSelect: () => toggleFavorite(e.path), hidden: e.type !== 'dir' },
                        null,
                        { label: 'Hernoemen', icon: <Pencil />, onSelect: () => setDialog({ kind: 'rename', entry: e }) },
                        { label: 'Verplaatsen', icon: <FolderInput />, onSelect: () => setDialog({ kind: 'move', entry: e }) },
                        { label: 'Rechten', icon: <KeyRound />, onSelect: () => setChmodEntry(e) },
                        null,
                        { label: 'Naar prullenbak', icon: <Trash2 />, onSelect: () => trash(e), danger: true },
                      ]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {listing && !entries.length && !searching && (
          <div className="py-10 text-center text-[13px] text-subtle">
            <FolderUp className="mx-auto mb-2 size-7" />
            Deze map is leeg{!showHidden && listing.entries.some((e) => e.hidden) ? ' (op verborgen bestanden na)' : ''}. Sleep bestanden hierheen om te uploaden.
          </div>
        )}
        {listing?.source === 'demo' && (
          <p className="mt-3 text-[11.5px] text-subtle">
            <Badge tone="warning">Demo</Badge> Dit is een oefenmap op je laptop, niet je server.
          </p>
        )}
      </CardBody>

      <PromptDialog
        open={dialog?.kind === 'new'}
        title={dialog?.kind === 'new' && dialog.type === 'dir' ? 'Nieuwe map' : 'Nieuw bestand'}
        label="Naam"
        initial=""
        submitLabel="Aanmaken"
        onClose={() => setDialog(null)}
        onSubmit={async (name) => {
          if (dialog?.kind !== 'new' || !listing) return;
          const entry = await actions.create.mutateAsync({ dir: listing.path, name, kind: dialog.type });
          if (dialog.type === 'file') setViewing(entry);
        }}
      />
      <PromptDialog
        open={dialog?.kind === 'rename'}
        title="Hernoemen"
        label="Nieuwe naam"
        initial={dialog?.kind === 'rename' ? dialog.entry.name : ''}
        submitLabel="Hernoemen"
        onClose={() => setDialog(null)}
        onSubmit={async (name) => {
          if (dialog?.kind !== 'rename') return;
          await actions.move.mutateAsync({ from: dialog.entry.path, to: join(parentOf(dialog.entry.path), name) });
        }}
      />
      <PromptDialog
        open={dialog?.kind === 'move'}
        title="Verplaatsen"
        label="Nieuw pad"
        hint="Het volledige pad, inclusief de naam. De map erboven moet al bestaan."
        initial={dialog?.kind === 'move' ? dialog.entry.path : ''}
        submitLabel="Verplaatsen"
        onClose={() => setDialog(null)}
        onSubmit={async (to) => {
          if (dialog?.kind !== 'move') return;
          await actions.move.mutateAsync({ from: dialog.entry.path, to });
          toast.success('Verplaatst.');
        }}
      />
      <ChmodDialog entry={chmodEntry} onClose={() => setChmodEntry(null)} />
      <FileViewer entry={viewing} onClose={() => setViewing(null)} />
    </Card>
  );
}

// ---------------------------------------------------------------- prullenbak

function TrashCard() {
  const trash = useTrash(true);
  const actions = useFileActions();
  const items = trash.data ?? [];

  const purge = async (id?: string) => {
    if (!(await ask({ title: id ? 'Dit item definitief verwijderen?' : `Alle ${items.length} items definitief verwijderen?`, text: 'Dit kan je niet ongedaan maken.' }))) return;
    try {
      await withConfirm(() => (id ? actions.purge.mutateAsync(id) : actions.empty.mutateAsync()), 'Definitief verwijderen vraagt een bevestiging.');
      toast.success(id ? 'Definitief verwijderd.' : 'Prullenbak leeggemaakt.');
    } catch (e) {
      if (!isCancelled(e)) toast.error(errorMessage(e));
    }
  };

  return (
    <Card className="h-full">
      <CardHeader
        icon={<Trash2 />}
        title="Prullenbak"
        description={items.length ? `${items.length} items · ${bytes(items.reduce((s, i) => s + i.size, 0))}` : 'Verwijderde bestanden en mappen'}
        action={
          <Button size="sm" variant="danger" disabled={!items.length} onClick={() => purge()}>
            Leegmaken
          </Button>
        }
      />
      <CardBody>
        {trash.isError && <p className="text-[13px] text-danger">{errorMessage(trash.error)}</p>}
        {trash.isLoading && <div className="h-32 animate-pulse rounded-2xl bg-sunken" />}
        {trash.data && !items.length && <p className="py-10 text-center text-[13px] text-subtle">De prullenbak is leeg.</p>}
        <ul className="divide-y divide-line">
          {items.map((i) => (
            <li key={i.id} className="flex items-center gap-3 py-2">
              {i.type === 'dir' ? <Folder className="size-4 shrink-0 text-accent" /> : <File className="size-4 shrink-0 text-subtle" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-medium">{i.name}</span>
                <span className="block truncate text-[11.5px] text-subtle">
                  {i.originalPath} · {bytes(i.size)} · {relativeTime(i.deletedAt)}
                </span>
              </span>
              <Button
                size="sm"
                icon={<RotateCcw className="size-3.5" />}
                onClick={() =>
                  actions.restore.mutate(i.id, {
                    onSuccess: () => toast.success(`${i.name} is teruggezet.`),
                    onError: (e) => toast.error(errorMessage(e)),
                  })
                }
              >
                Terugzetten
              </Button>
              <Button size="sm" variant="ghost" aria-label={`${i.name} definitief verwijderen`} icon={<X className="size-3.5" />} onClick={() => purge(i.id)} />
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}
