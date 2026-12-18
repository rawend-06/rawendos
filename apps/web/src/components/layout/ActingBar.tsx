import { ArrowLeft, Eye } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { toast } from '@/components/ui/Toaster';
import { useActor, useReturnToOwnAccount, useUser } from '@/features/auth/queries';
import { errorMessage } from '@/lib/api';

/** Blijft op elke pagina staan zolang de beheerder in het account van iemand anders zit. */
export function ActingBar() {
  const actor = useActor();
  const user = useUser();
  const back = useReturnToOwnAccount();
  if (!actor) return null;

  return (
    <div role="status" className="glass flex shrink-0 items-center gap-3 rounded-2xl !border-warning/45 !bg-warning/15 py-1.5 pr-1.5 pl-3.5 text-[13px]">
      <Eye className="size-4 shrink-0 text-warning" />
      <p className="min-w-0 flex-1 truncate text-fg">
        <span className="max-sm:hidden">Je zit in het account van </span>
        <span className="sm:hidden">Account van </span>
        <strong className="font-semibold">{user.displayName}</strong>
        <span className="text-muted max-lg:hidden">. Wat je hier aanpast, past je bij {user.displayName} aan.</span>
      </p>
      <Button size="sm" icon={<ArrowLeft className="size-4" />} loading={back.isPending || back.isSuccess} onClick={() => back.mutate(undefined, { onError: (e) => toast.error(errorMessage(e)) })}>
        <span className="max-sm:hidden">Terug naar mijn account</span>
        <span className="sm:hidden">Terug</span>
      </Button>
    </div>
  );
}
