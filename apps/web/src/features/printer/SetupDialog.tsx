import { CircleCheck, CircleX, FileText } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { localHostSchema, type PrinterStatus } from '@rawendos/shared';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { errorMessage } from '@/lib/api';
import { useKnownPrinters, usePrintActions } from './queries';

/** Printer kiezen die de server al kent, of toevoegen met het adres in je netwerk. */
export function SetupDialog({ open, onOpenChange, status, onTestPage }: { open: boolean; onOpenChange: (o: boolean) => void; status: PrinterStatus | undefined; onTestPage: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Printer instellen" description="Dit geldt voor iedereen die RawendOS gebruikt.">
      {open && status && <SetupForm status={status} onDone={() => onOpenChange(false)} onTestPage={onTestPage} />}
    </Dialog>
  );
}

function SetupForm({ status, onDone, onTestPage }: { status: PrinterStatus; onDone: () => void; onTestPage: () => void }) {
  const known = useKnownPrinters(status.available);
  const { setup, test } = usePrintActions();
  const [host, setHost] = useState(status.host ?? '');
  const [error, setError] = useState<string | null>(null);

  const done = {
    onSuccess: () => {
      toast.success('De printer is ingesteld.', { label: 'Testpagina', run: onTestPage });
      onDone();
    },
    onError: (e: unknown) => setError(errorMessage(e)),
  };
  const withHost = (run: (host: string) => void) => {
    const parsed = localHostSchema.safeParse(host);
    if (!parsed.success) return setError(parsed.error.issues[0]!.message);
    setError(null);
    run(parsed.data);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    withHost((h) => setup.mutate({ host: h }, done));
  };

  if (!status.available) {
    return (
      <div className="space-y-3 text-[13.5px] leading-relaxed text-muted">
        <p>{status.reason ?? 'De printerdienst (CUPS) draait niet op de server.'}</p>
        <p>Installeer hem met deze opdracht in de terminal, en kom daarna terug:</p>
        <code className="block overflow-x-auto rounded-xl bg-sunken px-3 py-2.5 font-mono text-[12px] whitespace-nowrap text-fg">sudo apt install cups cups-client libreoffice-nogui</code>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {!!known.data?.length && (
        <section>
          <p className="mb-2 text-[13px] font-medium text-muted">Al bekend op je server</p>
          <ul className="space-y-1.5">
            {known.data.map((p) => (
              <li key={p.queue} className="flex items-center gap-3 rounded-2xl bg-sunken py-2 pr-2 pl-3.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-medium">{p.queue.replace(/_/g, ' ')}</p>
                  <p className="truncate text-[12px] text-subtle">{p.uri}</p>
                </div>
                {p.queue === status.queue ? (
                  <Badge tone="success">In gebruik</Badge>
                ) : (
                  <Button size="sm" loading={setup.isPending && !!setup.variables && 'queue' in setup.variables && setup.variables.queue === p.queue} onClick={() => setup.mutate({ queue: p.queue }, done)}>
                    Kiezen
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <form onSubmit={submit} className="space-y-3">
        <Field label="Printer in je netwerk" placeholder="bv. 192.168.1.50" value={host} autoCapitalize="none" spellCheck={false} onChange={(e) => (setHost(e.target.value), test.reset())} error={error} hint="Het IP-adres staat meestal op het schermpje van de printer, of bij Apparaten." />
        {test.data && (
          <p role="status" className={`flex items-center gap-2 text-[13px] ${test.data.reachable ? 'text-success' : 'text-danger'}`}>
            {test.data.reachable ? <CircleCheck className="size-4 shrink-0" /> : <CircleX className="size-4 shrink-0" />}
            {test.data.message}
          </p>
        )}
        <div className="flex gap-2">
          <Button loading={test.isPending} disabled={!host.trim()} onClick={() => withHost((h) => test.mutate(h, { onError: (e) => setError(errorMessage(e)) }))}>
            Verbinding testen
          </Button>
          <Button type="submit" variant="primary" className="flex-1" loading={setup.isPending && !!setup.variables && 'host' in setup.variables} disabled={!host.trim()}>
            Instellen
          </Button>
        </div>
      </form>
      {status.configured && (
        <Button variant="ghost" className="w-full" icon={<FileText className="size-4" />} onClick={() => (onTestPage(), onDone())}>
          Testpagina afdrukken
        </Button>
      )}
    </div>
  );
}
