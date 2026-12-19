import { Download, LoaderCircle, Plus, Printer, ScanLine, Share2, Square, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { PreparedFile, ScanOptions } from '@rawendos/shared';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { toast } from '@/components/ui/Toaster';
import { LoadError, Skeleton } from '@/features/network/parts';
import { EmptyState, Select } from '@/features/personal/ui';
import { useScanActions, useScanDraft, useScanner } from './queries';

const today = () => {
  const d = new Date();
  return `Scan ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const quality = { 150: 'Snel (klein bestand)', 300: 'Gewoon', 600: 'Heel scherp (traag)' } as const;

/** Papier scannen: de bladen komen een voor een binnen en worden samen één pdf. */
export function ScanCard({ onPrint }: { onPrint: (file: PreparedFile) => void }) {
  const draft = useScanDraft();
  const scanning = draft.data?.state === 'scanning';
  const scanner = useScanner(!!draft.data && !scanning);
  const { start, stop, removePage, clear, share, print } = useScanActions();
  const [choice, setChoice] = useState<ScanOptions['source'] | null>(null);
  const [color, setColor] = useState(true);
  const [dpi, setDpi] = useState<ScanOptions['dpi']>(300);
  const [name, setName] = useState(today);

  const info = scanner.data;
  const pages = draft.data?.pages ?? [];
  // Ligt er papier in de invoer, dan is dat wellicht wat je wil scannen.
  const source = !info?.feeder ? 'glass' : (choice ?? (info.feederLoaded ? 'feeder' : 'glass'));
  const title = name.trim();
  const begin = () => start.mutate({ source, color: color && info?.color !== false, dpi });
  const busy = scanning || start.isPending;

  if (!draft.data || (!info && !scanning && !scanner.error)) {
    return (
      <Card>
        <div className="p-5">{draft.error ? <LoadError error={draft.error} /> : <Skeleton />}</div>
      </Card>
    );
  }
  if (!pages.length && !scanning && (scanner.error || !info?.available)) {
    return (
      <Card>
        <EmptyState icon={<ScanLine />} title="Scannen kan nu niet">
          <p>{info?.reason ?? 'De scanner antwoordt niet.'}</p>
          <Button className="mt-4" loading={scanner.isFetching} onClick={() => void scanner.refetch()}>
            Opnieuw proberen
          </Button>
        </EmptyState>
      </Card>
    );
  }

  return (
    <Card>
      <div className="flex shrink-0 items-center gap-3 px-4 pt-4 sm:px-5">
        <ScanLine className="size-5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14.5px] font-semibold">Scannen</p>
          <p className="text-[12.5px] text-muted">{pages.length ? (pages.length === 1 ? '1 blad gescand' : `${pages.length} bladen gescand`) : (info?.model ?? 'Van papier naar pdf')}</p>
        </div>
        {pages.length > 0 && (
          <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} disabled={busy} loading={clear.isPending} onClick={async () => (await ask({ title: 'Alle gescande bladen wissen?', text: 'Wat je al bewaarde, blijft staan.', action: 'Wissen', danger: true })) && clear.mutate()}>
            Alles wissen
          </Button>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 sm:p-5 lg:flex-row lg:overflow-hidden">
        <div className="min-w-0 rounded-2xl bg-sunken p-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:[scrollbar-width:thin]">
          {pages.length || scanning ? (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-[repeat(auto-fill,minmax(150px,1fr))]">
              {pages.map((p, i) => (
                <li key={p.id} className="relative">
                  <a href={`/api/printer/scan/pages/${p.id}`} target="_blank" rel="noreferrer" className="block aspect-[210/297] overflow-hidden rounded-lg bg-white" aria-label={`Blad ${i + 1} groot bekijken`}>
                    <img src={`/api/printer/scan/pages/${p.id}`} alt={`Blad ${i + 1}`} loading="lazy" className="size-full object-cover object-top" />
                  </a>
                  <p className="mt-1 text-center text-[12px] text-subtle">Blad {i + 1}</p>
                  <button
                    type="button"
                    aria-label={`Blad ${i + 1} weghalen`}
                    disabled={busy || removePage.isPending}
                    onClick={() => removePage.mutate(p.id)}
                    className="absolute top-1.5 right-1.5 grid size-9 place-items-center rounded-full bg-black/65 text-white transition-opacity hover:bg-black/80 disabled:opacity-40 lg:size-7"
                  >
                    <X className="size-4" />
                  </button>
                </li>
              ))}
              {scanning && (
                <li className="grid aspect-[210/297] place-items-center rounded-lg border border-dashed border-line-strong text-center" role="status">
                  <span>
                    <LoaderCircle className="mx-auto size-7 animate-spin text-accent" />
                    <span className="mt-2 block text-[12.5px] text-muted">Blad {pages.length + 1}…</span>
                  </span>
                </li>
              )}
            </ul>
          ) : (
            <div className="grid h-full min-h-44 place-items-center p-4 text-center text-[13px] text-muted">
              <p className="max-w-64">{source === 'glass' ? 'Leg je blad met de tekst naar onder op de glasplaat en klik op Scannen.' : 'Leg je bladen in de invoer bovenaan en klik op Scannen.'}</p>
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-col gap-3.5 lg:w-[264px] lg:overflow-y-auto lg:pr-1 lg:[scrollbar-width:thin]">
          {draft.data.error && (
            <p role="alert" className="rounded-2xl bg-danger/10 p-3 text-[13px] text-danger">
              {draft.data.error}
            </p>
          )}
          {info?.feeder && (
            <div>
              <p className="mb-1.5 text-[13px] font-medium text-muted">Waar ligt het papier?</p>
              <Segmented
                small
                label="Waar ligt het papier?"
                value={source}
                onChange={setChoice}
                options={[
                  { id: 'glass', label: 'Glasplaat' },
                  { id: 'feeder', label: 'Invoer bovenaan' },
                ]}
              />
              <p className="mt-1.5 text-[12px] text-subtle">{source === 'feeder' ? (info.feederLoaded ? 'Er ligt papier klaar. Alle bladen worden gescand.' : 'Er ligt nog geen papier in de invoer.') : 'Eén blad per keer. Je kan er daarna bij scannen.'}</p>
            </div>
          )}
          {info?.color !== false && (
            <div>
              <p className="mb-1.5 text-[13px] font-medium text-muted">Kleur</p>
              <Segmented
                small
                label="Kleur"
                value={color ? 'color' : 'gray'}
                onChange={(v) => setColor(v === 'color')}
                options={[
                  { id: 'color', label: 'In kleur' },
                  { id: 'gray', label: 'Grijs' },
                ]}
              />
            </div>
          )}
          <Select label="Kwaliteit" value={dpi} onChange={(e) => setDpi(Number(e.target.value) as ScanOptions['dpi'])}>
            {([150, 300, 600] as const).map((d) => (
              <option key={d} value={d} disabled={!!info?.available && !info.resolutions.includes(d)}>
                {quality[d]}
              </option>
            ))}
          </Select>
          {scanning ? (
            <Button icon={<Square className="size-4" />} loading={stop.isPending} onClick={() => stop.mutate()}>
              Stoppen
            </Button>
          ) : (
            <Button variant={pages.length ? undefined : 'primary'} icon={pages.length ? <Plus className="size-4" /> : <ScanLine className="size-4" />} loading={start.isPending} onClick={begin}>
              {pages.length ? (source === 'feeder' ? 'Meer bladen scannen' : 'Nog een blad scannen') : 'Scannen'}
            </Button>
          )}
        </div>
      </div>

      {pages.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-end gap-2 border-t border-line px-4 py-3 sm:px-5">
          <Field label="Naam van de pdf" className="basis-full" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} error={title ? null : 'Geef het een naam'} />
          <Button className="flex-1" icon={<Printer className="size-4" />} disabled={busy || !title} loading={print.isPending} onClick={() => print.mutate(title, { onSuccess: onPrint })}>
            Kopie afdrukken
          </Button>
          <Button className="flex-1" icon={<Share2 className="size-4" />} disabled={busy || !title} loading={share.isPending} onClick={() => share.mutate(title, { onSuccess: () => toast.success('De pdf staat bij Delen.') })}>
            Bewaren bij Delen
          </Button>
          <Button
            variant="primary"
            className="flex-1"
            icon={<Download className="size-4" />}
            disabled={busy || !title}
            onClick={() => {
              const a = document.createElement('a');
              a.href = `/api/printer/scan/pdf?name=${encodeURIComponent(title)}`;
              a.download = `${title}.pdf`;
              a.click();
            }}
          >
            Downloaden
          </Button>
        </div>
      )}
    </Card>
  );
}
