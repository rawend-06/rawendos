import type { Readable } from 'node:stream';
import type {
  BackupInfo,
  BlockDevice,
  ContainerAction,
  ContainerList,
  Job,
  LogChunk,
  MetricsSnapshot,
  ProcessList,
  ProjectCandidate,
  RouteInput,
  SiteAction,
  SiteFiles,
  SystemInfo,
} from '@rawendos/shared';
import { HttpError } from '../lib/http';

interface RequestOptions {
  method?: string;
  body?: unknown;
  /** Ruwe upload (zip) die rechtstreeks naar de agent doorstroomt. */
  stream?: Readable;
  timeout?: number;
}

const enc = encodeURIComponent;

/** Praat met de RawendOS-agent die op de server zelf draait. */
export class AgentClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  private async request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    let res: Response;
    const headers: Record<string, string> = { Authorization: `Bearer ${this.token}` };
    let body: RequestInit['body'];
    if (opts.stream) {
      headers['Content-Type'] = 'application/zip';
      body = opts.stream as unknown as RequestInit['body'];
    } else if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    try {
      res = await fetch(new URL(path, this.baseUrl), {
        method: opts.method ?? 'GET',
        headers,
        body,
        signal: AbortSignal.timeout(opts.timeout ?? 5000),
        // Nodig om een stroom als body te sturen.
        ...(opts.stream ? { duplex: 'half' } : {}),
      } as RequestInit);
    } catch {
      throw new HttpError(503, 'agent_offline', 'De agent op de server antwoordt niet.');
    }
    if (res.status === 401) throw new HttpError(503, 'agent_auth', 'De agent weigert de verbinding: de sleutel klopt niet.');
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
      // Fouten van de agent (bv. "Er loopt al een taak") gaan met hun uitleg door naar de app.
      if (data?.message) throw new HttpError(res.status >= 500 ? 502 : res.status, data.error ?? 'agent_error', data.message);
      throw new HttpError(503, 'agent_error', 'De agent kon de gegevens niet ophalen.');
    }
    return (await res.json()) as T;
  }

  private get<T>(path: string, timeout = 5000) {
    return this.request<T>(path, { timeout });
  }

  snapshot = () => this.get<MetricsSnapshot>('/v1/snapshot', 3000);
  system = () => this.get<SystemInfo>('/v1/system');
  disks = () => this.get<BlockDevice[]>('/v1/disks', 8000);
  processes = () => this.get<ProcessList>('/v1/processes', 8000);

  // ---------------------------------------------------------------- hosting

  containers = () => this.get<ContainerList>('/v1/containers', 20_000);
  containerAction = (name: string, action: ContainerAction) => this.request<{ ok: true }>(`/v1/containers/${enc(name)}/${action}`, { method: 'POST', timeout: 90_000 });
  containerLogs = (name: string, since?: number, tail = 300) =>
    this.get<LogChunk>(`/v1/containers/${enc(name)}/logs?tail=${tail}${since ? `&since=${since}` : ''}`, 20_000);

  projects = () => this.get<ProjectCandidate[]>('/v1/projects', 15_000);
  site = (name: string) => this.get<SiteFiles>(`/v1/sites/${enc(name)}`, 20_000);
  deploy = (name: string, stream: Readable, protect: string[]) =>
    this.request<Job>(`/v1/sites/${enc(name)}/deploy?protect=${enc(protect.join(','))}`, { method: 'POST', stream, timeout: 30 * 60_000 });
  link = (name: string, path: string) => this.request<SiteFiles>(`/v1/sites/${enc(name)}/link`, { method: 'POST', body: { path }, timeout: 20_000 });
  siteAction = (name: string, action: SiteAction) => this.request<Job>(`/v1/sites/${enc(name)}/actions/${action}`, { method: 'POST' });
  siteLogs = (name: string, since?: number, tail = 300) => this.get<LogChunk>(`/v1/sites/${enc(name)}/logs?tail=${tail}${since ? `&since=${since}` : ''}`, 20_000);
  route = (name: string, input: RouteInput | null) => this.request<{ lines: string[] }>(`/v1/sites/${enc(name)}/route`, { method: 'PUT', body: input, timeout: 90_000 });
  backups = (name: string) => this.get<BackupInfo[]>(`/v1/sites/${enc(name)}/backups`);
  restore = (name: string, id: string, protect: string[]) =>
    this.request<Job>(`/v1/sites/${enc(name)}/backups/${enc(id)}/restore`, { method: 'POST', body: { protected: protect } });
  removeSite = (name: string, purge: boolean) => this.request<Job>(`/v1/sites/${enc(name)}?purge=${purge ? 1 : 0}`, { method: 'DELETE' });
  job = (id: string, from = 0) => this.get<Job>(`/v1/jobs/${enc(id)}?from=${from}`);
}
