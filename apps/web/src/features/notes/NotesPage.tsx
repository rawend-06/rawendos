import type { Editor } from '@tiptap/react';
import { ClipboardCopy, Download, Folder, FolderPlus, MoreHorizontal, NotebookPen, Palette, Pin, PinOff, Plus, Printer, Search, Trash2 } from 'lucide-react';
import { useSearch } from '@tanstack/react-router';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { ColorName, Note } from '@rawendos/shared';
import { Deck } from '@/components/layout/Deck';
import { PageHeader } from '@/components/layout/PageHeader';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { inputClass } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { relativeTime } from '@/lib/format';
import { colorHex, colorVar } from '@/features/personal/colors';
import { downloadText, esc, fileSafe, printHtml } from '@/features/personal/print';
import { useNoteActions, useNotes } from '@/features/personal/queries';
import { ColorPicker, EmptyState } from '@/features/personal/ui';
import { undoable } from '@/features/personal/undo';
// De editor is groot: pas laden als je een notitie opent.
const NoteEditor = lazy(() => import('./NoteEditor'));

/** Eerste regel zonder opmaaktekens, als er geen titel is. */
export const noteTitle = (n: Pick<Note, 'title' | 'content'>) =>
  n.title.trim() ||
  n.content
    .split('\n')
    .map((l) => l.replace(/^[#>\-*+\s]*(\[[ xX]\]\s*)?(\d+\.\s*)?/, '').replace(/[*_~`]/g, '').trim())
    .find(Boolean)
    ?.slice(0, 80) ||
  'Nieuwe notitie';

const preview = (n: Note) =>
  n.content
    .replace(/[#>*_~`]|\[[ xX]\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);

type FolderSel = 'all' | 'loose' | number;

export function NotesPage() {
  const { data, isLoading } = useNotes();
  const actions = useNoteActions();
  const [folder, setFolder] = useState<FolderSel>('all');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [focus, setFocus] = useState({ index: 0, key: 0 });
  const [folderDialog, setFolderDialog] = useState<{ id?: number; name: string } | null>(null);
  const [colorOpen, setColorOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState<'idle' | 'pending' | 'saved'>('idle');
  const editor = useRef<Editor | null>(null);
  const pendingContent = useRef<string | null>(null);
  const timer = useRef<number | null>(null);

  const params = useSearch({ strict: false }) as { open?: string };
  useEffect(() => {
    if (params.open) {
      setFolder('all');
      setOpenId(params.open);
      setFocus((f) => ({ index: 1, key: f.key + 1 }));
    }
  }, [params.open]);

  const notes = data?.notes ?? [];
  const folders = data?.folders ?? [];
  const current = notes.find((n) => n.id === openId) ?? null;

  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      notes
        .filter((n) => (folder === 'all' ? true : folder === 'loose' ? n.folderId === null : n.folderId === folder))
        .filter((n) => !q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q))
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt),
    [notes, folder, q],
  );

  // Op een groot scherm meteen de bovenste notitie openen.
  useEffect(() => {
    if (!openId && shown[0] && window.matchMedia('(min-width: 1024px)').matches) setOpenId(shown[0].id);
  }, [shown, openId]);

  useEffect(() => {
    setTitle(current?.title ?? '');
    setSaving('idle');
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Inhoud bewaren, even na het typen (en meteen bij wisselen of sluiten). */
  const flush = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const content = pendingContent.current;
    if (content === null || !current) return;
    pendingContent.current = null;
    actions.update.mutate({ id: current.id, patch: { content } }, { onSuccess: () => setSaving('saved'), onError: (err) => toast.error(errorMessage(err)) });
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => flushRef.current(), []);
  useEffect(() => {
    const before = () => flushRef.current();
    window.addEventListener('beforeunload', before);
    return () => window.removeEventListener('beforeunload', before);
  }, []);

  const onContent = (md: string) => {
    pendingContent.current = md;
    setSaving('pending');
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 700);
  };

  const open = (id: string) => {
    flush();
    setOpenId(id);
    setFocus((f) => ({ index: 1, key: f.key + 1 }));
  };

  const create = () => {
    flush();
    actions.create.mutate(
      { folderId: typeof folder === 'number' ? folder : null },
      {
        onSuccess: (n) => {
          setQuery('');
          open(n.id);
          setTimeout(() => editor.current?.commands.focus(), 120);
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  const patch = (p: Partial<Note>) => current && actions.update.mutate({ id: current.id, patch: p }, { onError: (err) => toast.error(errorMessage(err)) });

  const remove = () => {
    if (!current) return;
    flush();
    const n = current;
    actions.remove.mutate(n.id, {
      onSuccess: () => {
        setOpenId(null);
        setFocus((f) => ({ index: 0, key: f.key + 1 }));
        undoable(`"${noteTitle(n)}" verwijderd.`, () => actions.restore(n.id).then(() => setOpenId(n.id)));
      },
    });
  };

  const markdownNow = () => (editor.current?.getMarkdown() ?? current?.content ?? '');
  const fullMarkdown = () => (current?.title.trim() ? `# ${current.title.trim()}\n\n${markdownNow()}` : markdownNow());

  const print = () => current && printHtml(noteTitle(current), `${current.title.trim() ? `<h1>${esc(current.title.trim())}</h1>` : ''}${editor.current?.getHTML() ?? ''}`);
  const download = () => current && downloadText(`${fileSafe(noteTitle(current))}.md`, fullMarkdown());
  const toClipboard = async () => {
    try {
      await actions.toClipboard(fullMarkdown());
      toast.success('Op het gedeelde klembord gezet.');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const saveFolder = () => {
    if (!folderDialog?.name.trim()) return;
    const done = { onSuccess: () => setFolderDialog(null), onError: (err: unknown) => toast.error(errorMessage(err)) };
    if (folderDialog.id) actions.renameFolder.mutate({ id: folderDialog.id, name: folderDialog.name.trim() }, done);
    else actions.createFolder.mutate(folderDialog.name.trim(), { ...done, onSuccess: (f) => (setFolderDialog(null), setFolder(f.id)) });
  };

  const removeFolder = async (id: number, name: string) => {
    if (!(await ask({ title: `Map "${name}" verwijderen?`, text: 'De notities erin blijven bestaan, zonder map.' }))) return;
    actions.removeFolder.mutate(id, { onSuccess: () => (setFolder('all'), setFolderDialog(null)) });
  };

  const chip = (sel: FolderSel, label: string, n: number) => (
    <button key={String(sel)} onClick={() => setFolder(sel)} className={cn('flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium', folder === sel ? 'bg-brand text-white' : 'bg-sunken text-muted hover:text-fg')}>
      {typeof sel === 'number' && <Folder className="size-3.5" />}
      {label}
      <span className={cn('text-[11.5px]', folder === sel ? 'text-white/75' : 'text-subtle')}>{n}</span>
    </button>
  );

  return (
    <>
      <PageHeader
        eyebrow="Notities"
        title="Notities"
        description="Lijstjes, ideeën en alles wat je wil onthouden. Wordt vanzelf bewaard."
        actions={
          <Button variant="primary" size="sm" icon={<Plus className="size-4" />} onClick={create} loading={actions.create.isPending}>
            Nieuwe notitie
          </Button>
        }
      />
      <Deck className="grid-cols-[minmax(0,21rem)_minmax(0,1fr)]" labels={['Alle notities', 'Notitie']} focus={focus}>
        <Card className="h-full">
          <div className="shrink-0 space-y-2.5 px-4 pt-4">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Zoek in notities" aria-label="Zoek in notities" className={cn(inputClass, 'h-10 pl-9 text-[14px]')} />
            </div>
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
              {chip('all', 'Alles', notes.length)}
              {chip('loose', 'Los', notes.filter((n) => n.folderId === null).length)}
              {folders.map((f) => chip(f.id, f.name, notes.filter((n) => n.folderId === f.id).length))}
              <button onClick={() => setFolderDialog({ name: '' })} className="grid size-8 shrink-0 place-items-center rounded-full bg-sunken text-muted hover:text-fg" aria-label="Nieuwe map" title="Nieuwe map">
                <FolderPlus className="size-4" />
              </button>
            </div>
            {typeof folder === 'number' && (
              <button className="text-[12.5px] font-medium text-accent" onClick={() => setFolderDialog({ id: folder, name: folders.find((f) => f.id === folder)?.name ?? '' })}>
                Map wijzigen
              </button>
            )}
          </div>
          <CardBody className="space-y-1.5">
            {isLoading ? null : shown.length === 0 ? (
              <EmptyState icon={<NotebookPen />} title={q ? 'Niets gevonden' : 'Nog geen notities'}>
                {!q && 'Maak je eerste notitie met de knop bovenaan.'}
              </EmptyState>
            ) : (
              shown.map((n) => (
                <button
                  key={n.id}
                  onClick={() => open(n.id)}
                  style={colorVar(n.color ?? 'slate')}
                  className={cn(
                    'block w-full rounded-2xl border px-3.5 py-3 text-left transition-colors',
                    n.color ? 'border-transparent bg-[color-mix(in_oklab,var(--c)_14%,var(--surface-solid))]' : 'border-line bg-surface-2/50',
                    n.id === openId ? 'ring-2 ring-accent' : 'hover:border-line-strong',
                  )}
                >
                  <span className="flex items-center gap-1.5">
                    <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{noteTitle(n)}</span>
                    {n.pinned && <Pin className="size-3.5 shrink-0 fill-current text-accent" />}
                  </span>
                  {preview(n) && <span className="mt-0.5 line-clamp-2 text-[12.5px] text-muted">{preview(n)}</span>}
                  <span className="mt-1 block text-[11.5px] text-subtle">{relativeTime(n.updatedAt)}</span>
                </button>
              ))
            )}
          </CardBody>
        </Card>

        <Card className="h-full max-lg:!h-full" style={current?.color ? { ...colorVar(current.color), background: `linear-gradient(180deg, color-mix(in oklab, ${colorHex[current.color]} 10%, transparent), transparent 40%)` } : undefined}>
          {current ? (
            <div className="flex min-h-0 flex-1 flex-col gap-3 p-4 sm:p-5">
              <div className="flex shrink-0 items-center gap-2">
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onBlur={() => title !== current.title && patch({ title: title.trim() })}
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), editor.current?.commands.focus('start'))}
                  placeholder="Titel"
                  aria-label="Titel"
                  maxLength={200}
                  className="min-w-0 flex-1 bg-transparent text-[20px] font-bold tracking-[-0.02em] outline-none placeholder:text-subtle"
                />
                <span className="hidden text-[12px] text-subtle sm:inline" aria-live="polite">
                  {saving === 'pending' ? 'Bewaren…' : saving === 'saved' ? 'Bewaard' : ''}
                </span>
                <Button size="icon" variant="ghost" className="size-9" aria-label={current.pinned ? 'Losmaken' : 'Vastpinnen'} title={current.pinned ? 'Losmaken' : 'Vastpinnen'} onClick={() => patch({ pinned: !current.pinned })} icon={current.pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />} />
                <ActionMenu
                  trigger={<Button size="icon" variant="ghost" className="size-9" aria-label="Meer" icon={<MoreHorizontal className="size-4" />} />}
                  actions={[
                    { label: 'Kleur', icon: <Palette className="size-4" />, onSelect: () => setColorOpen(true) },
                    ...[{ id: null as number | null, name: 'Geen map' }, ...folders]
                      .filter((f) => f.id !== current.folderId)
                      .map((f) => ({ label: f.id === null ? 'Uit de map halen' : `Naar map "${f.name}"`, icon: <Folder className="size-4" />, onSelect: () => patch({ folderId: f.id }) })),
                    null,
                    { label: 'Afdrukken', icon: <Printer className="size-4" />, onSelect: print },
                    { label: 'Downloaden als .md', icon: <Download className="size-4" />, onSelect: download },
                    { label: 'Naar gedeeld klembord', icon: <ClipboardCopy className="size-4" />, onSelect: () => void toClipboard() },
                    null,
                    { label: 'Verwijderen', icon: <Trash2 className="size-4" />, onSelect: remove, danger: true },
                  ]}
                />
              </div>
              <Suspense fallback={<div className="flex-1 animate-pulse rounded-2xl bg-sunken/60" />}>
                <NoteEditor docKey={current.id} markdown={current.content} onChange={onContent} editorRef={editor} />
              </Suspense>
            </div>
          ) : (
            <EmptyState icon={<NotebookPen />} title="Kies een notitie">
              Of maak een nieuwe.
            </EmptyState>
          )}
        </Card>
      </Deck>

      <Dialog open={colorOpen} onOpenChange={setColorOpen} title="Kleur van de notitie">
        <ColorPicker value={current?.color ?? null} allowNone onChange={(c: ColorName | null) => (patch({ color: c }), setColorOpen(false))} />
      </Dialog>

      <Dialog open={!!folderDialog} onOpenChange={(o) => !o && setFolderDialog(null)} title={folderDialog?.id ? 'Map wijzigen' : 'Nieuwe map'}>
        {folderDialog && (
          <form onSubmit={(e) => (e.preventDefault(), saveFolder())} className="space-y-4">
            <input autoFocus maxLength={60} aria-label="Naam van de map" value={folderDialog.name} onChange={(e) => setFolderDialog({ ...folderDialog, name: e.target.value })} placeholder="bv. Recepten" className={inputClass} />
            <div className="flex gap-2">
              {folderDialog.id && (
                <Button variant="ghost" icon={<Trash2 className="size-4 text-danger" />} onClick={() => removeFolder(folderDialog.id!, folderDialog.name)}>
                  Verwijderen
                </Button>
              )}
              <span className="flex-1" />
              <Button type="submit" variant="primary" disabled={!folderDialog.name.trim()}>
                Bewaren
              </Button>
            </div>
          </form>
        )}
      </Dialog>
    </>
  );
}
