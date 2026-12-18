import { Printer, X } from 'lucide-react';
import { isActiveJob } from '@rawendos/shared';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { LoadError, MoreLink, Skeleton } from '@/features/network/parts';
import { AlertLine, JobBadge, printerLabel, SupplyBar } from './parts';
import { usePrintActions, usePrinter, usePrintJobs } from './queries';

export function PrinterWidget() {
  const { data, error } = usePrinter();
  const jobs = usePrintJobs();
  const { cancel } = usePrintActions();
  const active = (jobs.data ?? []).filter((j) => isActiveJob(j.state)).slice(0, 2);
  return (
    <Card className="h-full">
      <CardHeader icon={<Printer />} title="Printer" description={data ? printerLabel(data) : 'Toner en wachtrij'} action={<MoreLink to="/printer">Afdrukken</MoreLink>} />
      <CardBody className="space-y-2.5">
        {!data ? (
          error ? (
            <LoadError error={error} />
          ) : (
            <Skeleton />
          )
        ) : !data.configured ? (
          <p className="text-[13px] text-muted">Stel je printer in, dan zie je hier de toner en de wachtrij.</p>
        ) : (
          <>
            {active.map((j) => (
              <div key={j.id} className="flex items-center gap-2 text-[13.5px]">
                <span className="min-w-0 flex-1 truncate font-medium">{j.name}</span>
                <JobBadge state={j.state} />
                <Button size="icon" variant="ghost" className="!size-8" aria-label={`${j.name} annuleren`} icon={<X className="size-4" />} onClick={() => cancel.mutate(j.id)} />
              </div>
            ))}
            {data.alerts.slice(0, 2).map((a) => (
              <AlertLine key={a.text} alert={a} />
            ))}
            {data.supplies.slice(0, 4).map((s) => (
              <SupplyBar key={s.name} supply={s} />
            ))}
          </>
        )}
      </CardBody>
    </Card>
  );
}
