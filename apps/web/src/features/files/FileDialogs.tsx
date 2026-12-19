import { LoaderCircle, Save } from 'lucide-react';
import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import type { FileContent, FileEntry } from '@rawendos/shared';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { useTheme } from '@/app/theme';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { bytes } from '@/lib/format';
import { downloadUrl, readFile, useFileActions } from '@/features/admin/queries';

const CodeEditor = lazy(() => import('./CodeEditor'));

/** Eén vraag met één tekstveld: nieuwe map, hernoemen, verplaatsen. */
export function PromptDialog({
  open,
  title,
  label,
  initial,
  hint,
  submitLabel,
  onSubmit,
  onClose,
}: {
  open: boolean;
  title: string;
  label: string;
  initial: string;
  hint?: string;
  submitLabel: string;
  onSubmit: (value: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setValue(initial);
      setError(null);
    }
  }, [open, initial]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onSubmit(value.trim());
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title={title}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label={label} value={value} onChange={(e) => setValue(e.target.value)} error={error} hint={hint} autoFocus autoComplete="off" spellCheck={false} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Annuleren
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!value.trim() || value.trim() === initial}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

const who = [
  ['Eigenaar', 6],
  ['Groep', 3],
  ['Anderen', 0],
] as const;
const what = [
  ['Lezen', 4],
  ['Schrijven', 2],
  ['Uitvoeren', 1],
] as const;

/** Rechten aanpassen met vinkjes of als getal (bv. 644). */
export function ChmodDialog({ entry, onClose }: { entry: FileEntry | null; onClose: () => void }) {
  const { chmod } = useFileActions();
  const [mode, setMode] = useState('644');
  useEffect(() => {
    if (entry) setMode(entry.mode.slice(-3));
  }, [entry]);
  const bits = Number.parseInt(mode.padStart(3, '0').slice(-3), 8) || 0;
  const toggle = (bit: number) => setMode((bits ^ bit).toString(8).padStart(3, '0'));
  const valid = /^[0-7]{3}$/.test(mode);

  return (
    <Dialog open={!!entry} onOpenChange={(o) => !o && onClose()} title="Rechten aanpassen" description={entry?.name}>
      <div className="flex flex-col gap-4">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-subtle">
              <th />
              {what.map(([label]) => (
                <th key={label} className="pb-2 font-medium">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {who.map(([label, shift]) => (
              <tr key={label}>
                <td className="py-1.5 font-medium">{label}</td>
                {what.map(([wl, bit]) => (
                  <td key={wl} className="text-center">
                    <input type="checkbox" className="size-4 accent-[var(--accent)]" aria-label={`${label}: ${wl}`} checked={!!(bits & (bit << shift))} onChange={() => toggle(bit << shift)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <Field label="Als getal" value={mode} onChange={(e) => setMode(e.target.value.replace(/[^0-7]/g, '').slice(0, 3))} inputMode="numeric" hint="644 = iedereen lezen, alleen jij schrijven. 755 = ook uitvoeren (mappen en scripts)." />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Annuleren
          </Button>
          <Button
            variant="primary"
            disabled={!valid}
            loading={chmod.isPending}
            onClick={() =>
              entry &&
              chmod.mutate(
                { path: entry.path, mode },
                {
                  onSuccess: () => {
                    toast.success('Rechten aangepast.');
                    onClose();
                  },
                  onError: (e) => toast.error(errorMessage(e)),
                },
              )
            }
          >
            Opslaan
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

const IMAGE = /\.(png|jpe?g|gif|webp|avif|ico)$/i;
const MEDIA = /\.(mp4|webm|mp3)$/i;
const PDF = /\.pdf$/i;

export const previewKind = (name: string) => (IMAGE.test(name) ? 'image' : MEDIA.test(name) ? 'media' : PDF.test(name) ? 'pdf' : 'text');

/** Bestand bekijken of bewerken. Tekst in de editor, foto's/pdf/video als voorbeeld. */
export function FileViewer({ entry, onClose }: { entry: FileEntry | null; onClose: () => void }) {
  const { resolved } = useTheme();
  const { write } = useFileActions();
  const [file, setFile] = useState<FileContent | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const kind = entry ? previewKind(entry.name) : 'text';
  const dirty = !!file && text !== file.content;

  useEffect(() => {
    setFile(null);
    setError(null);
    if (!entry || kind !== 'text') return;
    readFile(entry.path).then(
      (f) => {
        setFile(f);
        setText(f.content);
      },
      (e) => setError(errorMessage(e)),
    );
  }, [entry, kind]);

  const save = () => {
    if (!file || !dirty || write.isPending) return;
    write.mutate(
      { path: file.path, content: text, expectedModifiedAt: file.modifiedAt },
      {
        onSuccess: (saved) => {
          setFile({ ...file, content: text, modifiedAt: saved.modifiedAt, size: saved.size });
          toast.success('Opgeslagen.');
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  const close = async () => {
    if (dirty && !(await ask({ title: 'Sluiten zonder op te slaan?', text: 'Je wijzigingen in dit bestand gaan verloren.', action: 'Toch sluiten' }))) return;
    onClose();
  };

  return (
    <Dialog open={!!entry} onOpenChange={(o) => !o && close()} title={entry?.name ?? ''} description={entry?.path} className="sm:h-[86vh] sm:w-[min(96vw,68rem)]">
      <div className="flex h-[70dvh] flex-col gap-3 sm:h-[calc(86vh-7.5rem)]">
        {kind === 'image' && entry && (
          <div className="grid min-h-0 flex-1 place-items-center overflow-hidden rounded-2xl bg-sunken">
            <img src={downloadUrl(entry.path, true)} alt={entry.name} className="max-h-full max-w-full object-contain" />
          </div>
        )}
        {kind === 'media' && entry && (
          <div className="grid min-h-0 flex-1 place-items-center rounded-2xl bg-sunken">
            {/\.mp3$/i.test(entry.name) ? <audio src={downloadUrl(entry.path, true)} controls /> : <video src={downloadUrl(entry.path, true)} controls className="max-h-full max-w-full" />}
          </div>
        )}
        {kind === 'pdf' && entry && <iframe title={entry.name} src={downloadUrl(entry.path, true)} className="min-h-0 flex-1 rounded-2xl bg-white" />}
        {kind === 'text' && (
          <>
            {error && <p className="rounded-2xl bg-danger/10 p-4 text-[13px] text-danger">{error}</p>}
            {!file && !error && (
              <div className="grid flex-1 place-items-center text-muted">
                <LoaderCircle className="size-5 animate-spin" />
              </div>
            )}
            {file && (file.binary || file.tooLarge) && (
              <div className="grid flex-1 place-items-center text-center text-[13.5px] text-muted">
                <div>
                  <p>{file.binary ? 'Dit is geen tekstbestand en kan hier niet bewerkt worden.' : `Dit bestand is te groot om hier te openen (${bytes(file.size)}).`}</p>
                  {entry && (
                    <a href={downloadUrl(entry.path)} className="mt-3 inline-block">
                      <Button size="sm">Downloaden</Button>
                    </a>
                  )}
                </div>
              </div>
            )}
            {file && !file.binary && !file.tooLarge && (
              <div className={cn('min-h-0 flex-1 overflow-hidden rounded-2xl border border-line', resolved === 'dark' ? 'bg-[#282c34]' : 'bg-surface-solid')}>
                <Suspense
                  fallback={
                    <div className="grid h-full place-items-center text-muted">
                      <LoaderCircle className="size-5 animate-spin" />
                    </div>
                  }
                >
                  <CodeEditor value={file.content} fileName={file.path.split(/[\\/]/).pop() ?? ''} dark={resolved === 'dark'} onChange={setText} onSave={save} />
                </Suspense>
              </div>
            )}
          </>
        )}
        <div className="flex shrink-0 items-center justify-end gap-2">
          {kind === 'text' && file && !file.binary && !file.tooLarge && <span className="mr-auto text-[12px] text-subtle">{dirty ? 'Niet opgeslagen wijzigingen · Ctrl+S om op te slaan' : 'Alles opgeslagen'}</span>}
          {entry && (
            <a href={downloadUrl(entry.path)}>
              <Button variant="ghost">Downloaden</Button>
            </a>
          )}
          {kind === 'text' && file && !file.binary && !file.tooLarge && (
            <Button variant="primary" icon={<Save className="size-4" />} onClick={save} loading={write.isPending} disabled={!dirty}>
              Opslaan
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
