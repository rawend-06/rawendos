import type { BlockDevice, MetricsSnapshot, ProcessList, SystemInfo } from '@rawendos/shared';
import { HttpError } from '../lib/http';

/** Praat met de RawendOS-agent die op de server zelf draait. */
export class AgentClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  private async get<T>(path: string, timeout = 5000): Promise<T> {
    let res: Response;
    try {
      res = await fetch(new URL(path, this.baseUrl), {
        headers: { Authorization: `Bearer ${this.token}` },
        signal: AbortSignal.timeout(timeout),
      });
    } catch {
      throw new HttpError(503, 'agent_offline', 'De agent op de server antwoordt niet.');
    }
    if (res.status === 401) throw new HttpError(503, 'agent_auth', 'De agent weigert de verbinding: de sleutel klopt niet.');
    if (!res.ok) throw new HttpError(503, 'agent_error', 'De agent kon de gegevens niet ophalen.');
    return (await res.json()) as T;
  }

  snapshot = () => this.get<MetricsSnapshot>('/v1/snapshot', 3000);
  system = () => this.get<SystemInfo>('/v1/system');
  disks = () => this.get<BlockDevice[]>('/v1/disks', 8000);
  processes = () => this.get<ProcessList>('/v1/processes', 8000);
}
