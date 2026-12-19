import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink, EllipsisVertical, FileText, LoaderCircle, Printer, RefreshCw, RotateCcw, ScanLine, Settings2, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { canPrint, defaultPrintOptions, extensionOf, isActiveJob, pageRangeSchema, perSheetOptions, printExtensions, selectedPages, sheetCount, type PreparedFile, type PrinterStatus, type PrintJob, type PrintOptions, type ShareList } from '@rawendos/shared';
import { Deck } from '@/components/layout/Deck';
import { PageHeader } from '@/components/layout/PageHeader';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Badge } from '@/components/ui/Badge';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { toast } from '@/components/ui/Toaster';
import { useUser } from '@/features/auth/queries';
import { InfoRow, LoadError, Skeleton } from '@/features/network/parts';
import { EmptyState, Select, SwitchRow } from '@/features/personal/ui';
import { takeFile } from '@/features/share/incoming';
import { DropHint, useFileDrop } from '@/features/share/parts';
import { api, errorMessage } from '@/lib/api';
import { useMediaQuery } from '@/lib/use-media-query';
import { relativeTime } from '@/lib/format';
import { AlertLine, JobBadge, paperName, paperText, PrinterBadge, SupplyBar } from './parts';
import { ScanCard } from './ScanCard';
import { SetupDialog } from './SetupDialog';
import { discard, fromShare, uploadPrintFile, usePrintActions, usePrinter, usePrintJobs } from './queries';

const route = getRouteApi('/app/printer');
const accept = [...printExtensions, 'heic', 'heif'].map((e) => `.${e}`).join(',');

export function PrinterPage() {
  const search = route.useSearch();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { role } = useUser();
  const admin = role === 'admin';
  const { data } = usePrinter();
  const actions = usePrintActions();
  const [file, setFile] = useState<PreparedFile | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [setup, setSetup] = useState(false);
  const [mode, setMode] = useState<'print' | 'scan'>('print');
  const picker = useRef<HTMLInputElement>(null);

  const close = () => {
    if (file) discard(file.id);
    setFile(null);
  };

  const prepare = async (name: string, get: () => Promise<PreparedFile>) => {
    setMode('print');
    setBusy(`${name} klaarzetten…`);
    try {
      setFile(await get());
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const add = (f: File) => {
    if (!canPrint(f.name) && !/^hei[cf]$/.test(extensionOf(f.name))) return void toast.error('Dit soort bestand kan de printer niet aan. Maak er eerst een pdf van.');
    void prepare(f.name, () => uploadPrintFile(f, (p) => setBusy(p < 1 ? `Uploaden, ${Math.round(p * 100)}%` : 'Klaarzetten om af te drukken…')));
  };

  // Vanuit Delen: een bestand uit de lijst (?share=…) of net binnengekomen via het deelmenu van Android.
  const started = useRef<string | null>(null);
  useEffect(() => {
    const passed = takeFile();
    if (passed) return add(passed);
    const id = search.share;
    if (!id || started.current === id) return;
    started.current = id;
    void (async () => {
      const list = await qc.ensureQueryData({ queryKey: ['shares'], queryFn: () => api.get<ShareList>('/api/shares') }).catch(() => null);
      const name = list?.files.find((f) => f.id === id)?.name;
      await prepare(name ?? 'Bestand', () => fromShare(id, name && /^hei[cf]$/.test(extensionOf(name)) ? name : undefined));
      void navigate({ to: '/printer', search: {}, replace: true });
    })();
  }, [search.share]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <PageHeader
        title="Printer"
        description="Pdf’s, foto’s, Word, Excel, PowerPoint en tekst afdrukken, en papier scannen."
        actions={
          <>
            {data?.source === 'demo' && (
              <Badge tone="warning" dot>
                Demo-gegevens
              </Badge>
            )}
            {admin && (
              <Button size="sm" icon={<Settings2 className="size-4" />} aria-label="Printer instellen" onClick={() => setSetup(true)}>
                <span className="hidden sm:inline">Instellen</span>
              </Button>
            )}
            <Segmented
              small
              label="Afdrukken of scannen"
              value={mode}
              onChange={setMode}
              options={[
                { id: 'print', label: 'Afdrukken' },
                { id: 'scan', label: 'Scannen' },
              ]}
            />
            <input
              ref={picker}
              type="file"
              hidden
              accept={accept}
              aria-label="Bestand om af te drukken"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) add(f);
              }}
            />
          </>
        }
      />
      <Deck className="grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] grid-rows-[minmax(0,1.5fr)_minmax(0,1fr)] [&>*:first-child]:row-span-2" labels={[mode === 'scan' ? 'Scannen' : 'Afdrukken', 'Printer', 'Wachtrij']}>
        {mode === 'scan' ? (
          <ScanCard
            onPrint={(f) => {
              close();
              setFile(f);
              setMode('print');
            }}
          />
        ) : (
          <PrintCard file={file} busy={busy} status={data} onFile={add} onPick={() => picker.current?.click()} onClose={close} />
        )}
        <StatusCard admin={admin} onSetup={() => setSetup(true)} onScan={() => setMode('scan')} />
        <JobsCard admin={admin} />
      </Deck>
      {admin && <SetupDialog open={setup} onOpenChange={setSetup} status={data} onTestPage={() => actions.testPage.mutate()} />}
    </>
  );
}

// ---------------------------------------------------------------- afdrukken

function PrintCard({ file, busy, status, onFile, onPick, onClose }: { file: PreparedFile | null; busy: string | null; status: PrinterStatus | undefined; onFile: (f: File) => void; onPick: () => void; onClose: () => void }) {
  const drop = useFileDrop((files) => {
    onFile(files[0]!);
    if (files.length > 1) toast.info('Je kan één bestand tegelijk klaarzetten. Het eerste is gekozen.');
  });
  return (
    <Card {...drop.handlers}>
      <DropHint show={drop.over}>Laat los om af te drukken</DropHint>
      {busy ? (
        <div className="grid flex-1 place-items-center p-6 text-center" role="status">
          <div>
            <LoaderCircle className="mx-auto size-8 animate-spin text-accent" />
            <p className="mt-3 text-[14px] font-medium">{busy}</p>
            <p className="mt-1 text-[12.5px] text-subtle">Word, Excel en PowerPoint worden eerst een pdf.</p>
          </div>
        </div>
      ) : file ? (
        <PrintForm key={file.id} file={file} status={status} onClose={onClose} />
      ) : (
        <EmptyState icon={<Printer />} title="Wat wil je afdrukken?">
          <p>Sleep een bestand hierheen of kies er een. Je ziet eerst een voorbeeld.</p>
          <Button variant="primary" className="mt-4" icon={<Upload className="size-4" />} onClick={onPick}>
            Bestand kiezen
          </Button>
          <p className="mt-3 text-[12px] text-subtle">Foto op je gsm? Deel ze met RawendOS en kies Afdrukken.</p>
        </EmptyState>
      )}
    </Card>
  );
}

function PrintForm({ file, status, onClose }: { file: PreparedFile; status: PrinterStatus | undefined; onClose: () => void }) {
  const { print } = usePrintActions();
  const [o, setO] = useState<PrintOptions>(defaultPrintOptions);
  const [copies, setCopies] = useState('1');
  const set = (patch: Partial<PrintOptions>) => setO((prev) => ({ ...prev, ...patch }));
  const caps = status?.options;
  const range = pageRangeSchema.safeParse(o.pages);
  const copiesOk = /^\d{1,2}$/.test(copies) && Number(copies) >= 1;
  const options: PrintOptions = { ...o, pages: range.success ? range.data : '', copies: copiesOk ? Number(copies) : 1 };
  const nothing = !!file.pages && range.success && selectedPages(range.data, file.pages) === 0;
  const rangeError = !range.success ? range.error.issues[0]!.message : nothing ? `Dit bestand heeft maar ${file.pages} pagina’s` : null;
  const sheets = file.pages && !rangeError ? sheetCount(file.pages, options) : null;
  const ready = !!status?.available && status.configured;

  const submit = () =>
    print.mutate(
      { fileId: file.id, options },
      {
        onSuccess: () => {
          toast.success(`${file.name} is onderweg naar de printer.`);
          onClose();
        },
      },
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-3 px-4 pt-4 sm:px-5">
        <FileText className="size-5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14.5px] font-semibold">{file.name}</p>
          <p className="text-[12.5px] text-muted">{file.kind === 'image' ? 'Foto' : file.pages ? (file.pages === 1 ? '1 pagina' : `${file.pages} pagina’s`) : 'Pdf'}</p>
        </div>
        <Button size="icon" variant="ghost" aria-label="Ander bestand" icon={<X className="size-4" />} onClick={onClose} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 sm:p-5 lg:flex-row lg:overflow-hidden">
        <PreviewPane file={file} orientation={o.orientation} />
        <form
          className="flex shrink-0 flex-col gap-3.5 lg:w-[264px] lg:overflow-y-auto lg:pr-1 lg:[scrollbar-width:thin]"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          id="print-form"
        >
          <div className="grid grid-cols-[88px_1fr] gap-3">
            <Field label="Aantal" type="number" min={1} max={99} inputMode="numeric" value={copies} onChange={(e) => setCopies(e.target.value)} error={copiesOk ? null : '1 tot 99'} />
            <Field label="Pagina’s" placeholder="Alle, of 1-3,5" value={o.pages} disabled={file.kind === 'image'} onChange={(e) => set({ pages: e.target.value })} error={rangeError} />
          </div>
          {caps?.duplex && (
            <Select label="Voor- en achterkant" value={o.sides} onChange={(e) => set({ sides: e.target.value as PrintOptions['sides'] })}>
              <option value="one">Alleen voorkant</option>
              <option value="long">Recto-verso, als een boek</option>
              <option value="short">Recto-verso, als een kalender</option>
            </Select>
          )}
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-muted">Richting</p>
            <Segmented
              small
              label="Richting"
              value={o.orientation}
              onChange={(orientation) => set({ orientation })}
              options={[
                { id: 'auto', label: 'Vanzelf' },
                { id: 'portrait', label: 'Staand' },
                { id: 'landscape', label: 'Liggend' },
              ]}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Select label="Papier" value={o.paper ?? ''} onChange={(e) => set({ paper: e.target.value || null })}>
              <option value="">Standaard</option>
              {caps?.papers.map((p) => (
                <option key={p} value={p}>
                  {paperName(p)}
                </option>
              ))}
            </Select>
            <Select label="Per blad" value={o.perSheet} onChange={(e) => set({ perSheet: Number(e.target.value) as PrintOptions['perSheet'] })} disabled={file.kind === 'image'}>
              {perSheetOptions.map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? '1 pagina' : `${n} pagina’s`}
                </option>
              ))}
            </Select>
          </div>
          {!!caps?.trays.length && (
            <Select label="Lade" value={o.tray ?? ''} onChange={(e) => set({ tray: e.target.value || null })}>
              <option value="">Automatisch</option>
              {caps.trays.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </Select>
          )}
          {caps?.color && <SwitchRow label="In kleur" checked={o.color} onChange={(color) => set({ color })} />}
        </form>
      </div>
      <div className="flex shrink-0 items-center gap-3 border-t border-line px-4 py-3 sm:px-5">
        <p className="min-w-0 flex-1 text-[13px] text-muted">{!status ? '' : !ready ? 'Er is nog geen printer klaar.' : sheets ? (sheets === 1 ? '1 vel papier' : `${sheets} vellen papier`) : ''}</p>
        <Button type="submit" form="print-form" variant="primary" icon={<Printer className="size-4" />} loading={print.isPending} disabled={!ready || !!rangeError || !copiesOk}>
          Afdrukken
        </Button>
      </div>
    </div>
  );
}

function PreviewPane({ file, orientation }: { file: PreparedFile; orientation: PrintOptions['orientation'] }) {
  const wide = useMediaQuery('(min-width: 1024px)');
  const url = `/api/printer/files/${file.id}/preview`;
  if (file.kind === 'image') {
    return (
      <div className="grid min-w-0 shrink-0 place-items-center overflow-hidden rounded-2xl bg-sunken p-4 lg:min-h-0 lg:flex-1 lg:shrink">
        {/* Een blad papier zoals het uit de printer komt. */}
        <div className="grid max-h-full max-w-full place-items-center overflow-hidden bg-white p-[3%] shadow-pop" style={orientation === 'landscape' ? { aspectRatio: '297/210', width: '100%' } : { aspectRatio: '210/297', height: wide ? '100%' : 260 }}>
          <img src={url} alt={`Voorbeeld van ${file.name}`} className="max-h-full min-h-0 max-w-full object-contain" />
        </div>
      </div>
    );
  }
  if (wide) return <iframe src={`${url}#navpanes=0&view=FitH`} title={`Voorbeeld van ${file.name}`} className="min-h-0 min-w-0 flex-1 rounded-2xl border-0 bg-sunken" />;
  return (
    <div className="flex shrink-0 items-center gap-3 rounded-2xl bg-accent-soft p-3.5">
      <p className="min-w-0 flex-1 text-[13px] text-muted">Bekijk het eerst zoals het op papier komt.</p>
      <Button size="sm" icon={<ExternalLink className="size-4" />} onClick={() => window.open(url, '_blank', 'noopener')}>
        Voorbeeld
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------- toestand

function StatusCard({ admin, onSetup, onScan }: { admin: boolean; onSetup: () => void; onScan: () => void }) {
  const { data, error } = usePrinter();
  const { testPage, restart } = usePrintActions();
  const usable = !!data?.available && data.configured;
  return (
    <Card>
      <CardHeader
        icon={<Printer />}
        title={data?.model ?? 'Printer'}
        description={data?.configured ? (data.host ?? data.queue ?? undefined) : 'Toestand, toner en papier'}
        action={
          data && (usable || admin) ? (
            <div className="flex items-center gap-1">
              {usable && <PrinterBadge state={data.state} />}
              <ActionMenu
                trigger={<Button size="icon" variant="ghost" aria-label="Acties voor de printer" icon={<EllipsisVertical className="size-4" />} />}
                actions={[
                  { label: 'Testpagina afdrukken', icon: <FileText />, onSelect: () => testPage.mutate(), hidden: !usable },
                  { label: 'Webpagina van de printer', icon: <ExternalLink />, onSelect: () => window.open(`http://${data.host}`, '_blank', 'noopener,noreferrer'), hidden: !data.host },
                  { label: 'Scannen', icon: <ScanLine />, onSelect: onScan, hidden: !usable },
                  null,
                  { label: 'Instellen', icon: <Settings2 />, onSelect: onSetup, hidden: !admin },
                  { label: restart.isPending ? 'Wordt herstart…' : 'Printerdienst herstarten', icon: <RefreshCw />, onSelect: () => restart.mutate(), hidden: !admin },
                ]}
              />
            </div>
          ) : undefined
        }
      />
      <CardBody className="space-y-3">
        {!data ? (
          error ? (
            <LoadError error={error} />
          ) : (
            <Skeleton />
          )
        ) : !usable ? (
          <div className="py-3 text-center text-[13px] text-muted">
            <p>{!data.available ? (data.reason ?? 'De printerdienst draait niet op de server.') : 'Er is nog geen printer gekozen.'}</p>
            {admin ? (
              <Button size="sm" variant="primary" className="mt-3" onClick={onSetup}>
                Printer instellen
              </Button>
            ) : (
              <p className="mt-1">Vraag de beheerder om hem in te stellen.</p>
            )}
          </div>
        ) : (
          <>
            {data.alerts.map((a) => (
              <AlertLine key={a.text} alert={a} />
            ))}
            {data.supplies.map((s) => (
              <SupplyBar key={s.name} supply={s} />
            ))}
            <div>
              <InfoRow label="Papier" value={paperText[data.paper]} />
              <InfoRow label="Afgedrukt in totaal" value={data.pageCount === null ? null : `${data.pageCount.toLocaleString('nl-BE')} pagina’s`} />
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}

// ---------------------------------------------------------------- wachtrij en geschiedenis

/** "2 exemplaren, recto-verso" */
function jobDetail(j: PrintJob): string {
  const parts = [relativeTime(j.createdAt)];
  if (j.user) parts.push(j.user);
  if (j.options.copies > 1) parts.push(`${j.options.copies} exemplaren`);
  if (j.options.sides !== 'one') parts.push('recto-verso');
  return parts.join(' · ');
}

function JobsCard({ admin }: { admin: boolean }) {
  const { data, error } = usePrintJobs();
  const { cancel, reprint, clear } = usePrintActions();
  const active = data?.filter((j) => isActiveJob(j.state)).length ?? 0;
  const finished = (data?.length ?? 0) - active;
  return (
    <Card>
      <CardHeader
        icon={<FileText />}
        title="Wachtrij en geschiedenis"
        description={active ? (active === 1 ? '1 opdracht bezig' : `${active} opdrachten bezig`) : admin ? 'Van iedereen' : 'Wat jij hebt afgedrukt'}
        action={finished > 0 && <Button size="icon" variant="ghost" aria-label="Geschiedenis wissen" icon={<Trash2 className="size-4" />} onClick={async () => (await ask({ title: 'Je geschiedenis van afdrukken wissen?', action: 'Wissen' })) && clear.mutate()} />}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2 [scrollbar-width:thin] sm:px-3">
        {!data ? (
          error ? (
            <LoadError error={error} />
          ) : (
            <Skeleton className="m-2" />
          )
        ) : !data.length ? (
          <p className="py-8 text-center text-[13px] text-muted">Nog niets afgedrukt.</p>
        ) : (
          <ul>
            {data.map((j) => (
              <li key={j.id} className="flex items-center gap-2 rounded-2xl px-2 py-1.5 transition-colors hover:bg-sunken sm:px-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-medium">{j.name}</p>
                  <p className="truncate text-[12px] text-subtle" title={j.error ?? undefined}>
                    {j.error ?? jobDetail(j)}
                  </p>
                </div>
                <JobBadge state={j.state} />
                {isActiveJob(j.state) ? (
                  <Button size="icon" variant="ghost" aria-label={`${j.name} annuleren`} loading={cancel.isPending && cancel.variables === j.id} icon={<X className="size-4" />} onClick={() => cancel.mutate(j.id)} />
                ) : (
                  <Button size="icon" variant="ghost" aria-label={`${j.name} opnieuw afdrukken`} title={j.canReprint ? 'Opnieuw afdrukken' : 'Het bestand is al opgeruimd'} disabled={!j.canReprint} loading={reprint.isPending && reprint.variables === j.id} icon={<RotateCcw className="size-4" />} onClick={() => reprint.mutate(j.id)} />
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
