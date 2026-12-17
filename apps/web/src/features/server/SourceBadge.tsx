import { Badge } from '@/components/ui/Badge';
import { Tooltip } from '@/components/ui/Tooltip';
import { useLive } from '@/features/live/live';

/**
 * Zegt eerlijk waar de cijfers vandaan komen: live van de server, nagebootst
 * (demo, op een laptop zonder Linux) of niet beschikbaar.
 */
export function SourceBadge() {
  const { status, connected } = useLive();
  if (!connected && !status) return <Badge>Verbinden…</Badge>;
  if (!status?.online) {
    return (
      <Tooltip content={status?.error ?? 'Geen verbinding met de agent op de server.'}>
        <span>
          <Badge tone="danger" dot>
            Offline
          </Badge>
        </span>
      </Tooltip>
    );
  }
  if (status.source === 'demo') {
    return (
      <Tooltip content="Nagebootste cijfers: de agent draait niet op een Linux-server. Op je echte server verdwijnt dit label.">
        <span>
          <Badge tone="warning" dot>
            Demo-gegevens
          </Badge>
        </span>
      </Tooltip>
    );
  }
  return (
    <Badge tone="success" dot>
      Live
    </Badge>
  );
}
