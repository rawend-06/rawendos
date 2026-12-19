import type { Readable } from 'node:stream';
import type {
  AppAction,
  AppId,
  AppList,
  CreatedDb,
  DbBackup,
  DbServerList,
  DbTable,
  InstallAppInput,
  KnownPrinter,
  NewDbInput,
  PreparedFile,
  PrinterSetup,
  PrinterStatus,
  PrinterTest,
  PrintOptions,
  QueryInput,
  QueryResult,
  ScanDraft,
  ScannerInfo,
  ScanOptions,
  SpoolJob,
  BackupInfo,
  BlockDevice,
  ContainerAction,
  DirListing,
  FileContent,
  FileEntry,
  FileRoot,
  FileSearchResult,
  HealthReport,
  MaintenanceTask,
  PanelInfo,
  TerminalSession,
  TerminalTarget,
  TrashItem,
  UpdatesInfo,
  BlockedInfo,
  FirewallRuleInput,
  FirewallStatus,
  Listener,
  NetworkInfo,
  PingResult,
  ScanResult,
  SpeedResult,
  ContainerList,
  Job,
  LogChunk,
  MetricsSnapshot,
  ProcessList,
  ProjectCandidate,
  RouteInput,
  RouteResult,
  SiteAction,
  SiteFiles,
  SiteHints,
  SystemInfo,
} from '@rawendos/shared';
import { HttpError } from '../lib/http';

interface RequestOptions {
  /** Ruwe stroom met dit type (standaard application/zip). */
  contentType?: string;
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
      headers['Content-Type'] = opts.contentType ?? 'application/zip';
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

  projects = () => this.get<ProjectCandidate[]>('/v1/projects', 30_000);
  site = (name: string) => this.get<SiteFiles>(`/v1/sites/${enc(name)}`, 20_000);
  deploy = (name: string, stream: Readable, protect: string[]) =>
    this.request<Job>(`/v1/sites/${enc(name)}/deploy?protect=${enc(protect.join(','))}`, { method: 'POST', stream, timeout: 30 * 60_000 });
  link = (name: string, path: string) => this.request<SiteFiles>(`/v1/sites/${enc(name)}/link`, { method: 'POST', body: { path }, timeout: 20_000 });
  siteAction = (name: string, action: SiteAction) => this.request<Job>(`/v1/sites/${enc(name)}/actions/${action}`, { method: 'POST' });
  siteLogs = (name: string, since?: number, tail = 300) => this.get<LogChunk>(`/v1/sites/${enc(name)}/logs?tail=${tail}${since ? `&since=${since}` : ''}`, 20_000);
  route = (name: string, input: RouteInput | null) => this.request<RouteResult>(`/v1/sites/${enc(name)}/route`, { method: 'PUT', body: input, timeout: 90_000 });
  siteHints = (name: string) => this.get<SiteHints>(`/v1/sites/${enc(name)}/hints`, 20_000);
  backups = (name: string) => this.get<BackupInfo[]>(`/v1/sites/${enc(name)}/backups`);
  restore = (name: string, id: string, protect: string[]) =>
    this.request<Job>(`/v1/sites/${enc(name)}/backups/${enc(id)}/restore`, { method: 'POST', body: { protected: protect } });
  removeSite = (name: string, purge: boolean) => this.request<Job>(`/v1/sites/${enc(name)}?purge=${purge ? 1 : 0}`, { method: 'DELETE' });
  // ---------------------------------------------------------------- bestanden

  fileRoots = () => this.get<FileRoot[]>('/v1/files/roots');
  listDir = (path: string) => this.get<DirListing>(`/v1/files/list?path=${enc(path)}`, 15_000);
  readFile = (path: string) => this.get<FileContent>(`/v1/files/read?path=${enc(path)}`, 15_000);
  searchFiles = (path: string, q: string) => this.get<FileSearchResult>(`/v1/files/search?path=${enc(path)}&q=${enc(q)}`, 30_000);
  writeFile = (body: { path: string; content: string; expectedModifiedAt?: number }) => this.request<FileEntry>('/v1/files/write', { method: 'PUT', body, timeout: 30_000 });
  createFile = (body: { dir: string; name: string; kind: 'file' | 'dir' }) => this.request<FileEntry>('/v1/files/create', { method: 'POST', body });
  moveFile = (body: { from: string; to: string }) => this.request<FileEntry>('/v1/files/move', { method: 'POST', body, timeout: 120_000 });
  chmodFile = (body: { path: string; mode: string }) => this.request<FileEntry>('/v1/files/chmod', { method: 'POST', body });
  trashFile = (path: string) => this.request<TrashItem>('/v1/files/trash', { method: 'POST', body: { path }, timeout: 120_000 });
  uploadFile = (dir: string, name: string, stream: Readable) =>
    this.request<FileEntry>(`/v1/files/upload?dir=${enc(dir)}&name=${enc(name)}`, { method: 'POST', stream, contentType: 'application/octet-stream', timeout: 60 * 60_000 });
  /** Geeft de ruwe Response terug, zodat de API het bestand kan doorstromen. */
  private async raw(path: string) {
    let res: Response;
    try {
      res = await fetch(new URL(path, this.baseUrl), { headers: { Authorization: `Bearer ${this.token}` }, signal: AbortSignal.timeout(60 * 60_000) });
    } catch {
      throw new HttpError(503, 'agent_offline', 'De agent op de server antwoordt niet.');
    }
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
      throw new HttpError(res.status >= 500 ? 502 : res.status, data?.error ?? 'agent_error', data?.message ?? 'Downloaden mislukt.');
    }
    return res;
  }
  download = (path: string) => this.raw(`/v1/files/download?path=${enc(path)}`);

  trash = () => this.get<TrashItem[]>('/v1/trash');
  restoreTrash = (id: string) => this.request<FileEntry>(`/v1/trash/${enc(id)}/restore`, { method: 'POST', timeout: 120_000 });
  purgeTrash = (id: string) => this.request<{ ok: true }>(`/v1/trash/${enc(id)}`, { method: 'DELETE', timeout: 120_000 });
  emptyTrash = () => this.request<{ removed: number }>('/v1/trash', { method: 'DELETE', timeout: 300_000 });

  // ---------------------------------------------------------------- terminal

  terminals = () => this.get<TerminalSession[]>('/v1/terminal');
  openTerminal = (target: TerminalTarget, cols: number, rows: number) => this.request<TerminalSession>('/v1/terminal', { method: 'POST', body: { target, cols, rows } });
  closeTerminal = (id: string) => this.request<{ ok: true }>(`/v1/terminal/${enc(id)}`, { method: 'DELETE' });
  /** Adres en sleutel voor de WebSocket naar een terminal. */
  terminalSocket(id: string) {
    const url = new URL(`/v1/terminal/${enc(id)}/ws`, this.baseUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return { url: url.toString(), headers: { Authorization: `Bearer ${this.token}` } };
  }

  // ---------------------------------------------------------------- onderhoud

  health = () => this.get<HealthReport>('/v1/maintenance/health', 45_000);
  updates = () => this.get<UpdatesInfo>('/v1/maintenance/updates', 45_000);
  systemLogs = (errorsOnly: boolean, since?: number, tail = 300) =>
    this.get<LogChunk>(`/v1/maintenance/logs?errors=${errorsOnly ? 1 : 0}&tail=${tail}${since ? `&since=${since}` : ''}`, 20_000);
  panel = () => this.get<PanelInfo>('/v1/panel', 45_000);
  updatePanel = () => this.request<{ ok: true }>('/v1/panel/update', { method: 'POST' });
  maintenance = (task: MaintenanceTask) => this.request<Job>(`/v1/maintenance/${task}`, { method: 'POST' });

  // ---------------------------------------------------------------- netwerk, firewall en energie

  networkInfo = () => this.get<NetworkInfo>('/v1/network/info', 10_000);
  networkPing = () => this.get<PingResult>('/v1/network/ping', 15_000);
  listeners = () => this.get<Listener[]>('/v1/network/listeners', 30_000);
  speedtest = () => this.request<SpeedResult>('/v1/network/speedtest', { method: 'POST', timeout: 90_000 });
  networkScan = () => this.request<ScanResult>('/v1/network/scan', { method: 'POST', timeout: 40_000 });
  wake = (mac: string) => this.request<{ ok: true }>('/v1/network/wake', { method: 'POST', body: { mac } });
  firewall = () => this.get<FirewallStatus>('/v1/firewall', 60_000);
  blocked = () => this.get<BlockedInfo>('/v1/firewall/blocked', 30_000);
  setFirewall = (enabled: boolean) => this.request<FirewallStatus>('/v1/firewall', { method: 'PUT', body: { enabled }, timeout: 90_000 });
  addFirewallRule = (rule: FirewallRuleInput) => this.request<FirewallStatus>('/v1/firewall/rules', { method: 'POST', body: rule, timeout: 90_000 });
  removeFirewallRule = (id: string) => this.request<FirewallStatus>(`/v1/firewall/rules?id=${enc(id)}`, { method: 'DELETE', timeout: 90_000 });
  readMeter = (kind: 'shelly' | 'tasmota', host: string) => this.get<{ watts: number }>(`/v1/energy/meter?kind=${kind}&host=${enc(host)}`, 12_000);

  // ---------------------------------------------------------------- printer

  printer = () => this.get<PrinterStatus>('/v1/printer', 25_000);
  knownPrinters = () => this.get<KnownPrinter[]>('/v1/printer/known', 25_000);
  setupPrinter = (body: PrinterSetup) => this.request<PrinterStatus>('/v1/printer', { method: 'PUT', body, timeout: 120_000 });
  testPrinter = (host: string) => this.request<PrinterTest>('/v1/printer/test', { method: 'POST', body: { host }, timeout: 15_000 });
  restartPrinter = () => this.request<{ ok: true }>('/v1/printer/restart', { method: 'POST', timeout: 90_000 });
  printTestPage = () => this.request<{ spoolId: string }>('/v1/printer/testpage', { method: 'POST', timeout: 90_000 });
  // Omzetten naar pdf kan even duren, en LibreOffice doet één bestand tegelijk.
  addPrintFile = (name: string, stream: Readable) => this.request<PreparedFile>(`/v1/printer/files?name=${enc(name)}`, { method: 'POST', stream, contentType: 'application/octet-stream', timeout: 10 * 60_000 });
  printPreview = (id: string) => this.raw(`/v1/printer/files/${enc(id)}`);
  removePrintFile = (id: string) => this.request<{ ok: true }>(`/v1/printer/files/${enc(id)}`, { method: 'DELETE' });
  printFile = (id: string, title: string, options: PrintOptions) => this.request<{ spoolId: string }>(`/v1/printer/files/${enc(id)}/print`, { method: 'POST', body: { title, options }, timeout: 90_000 });
  printJobs = (ids: string[]) => this.request<SpoolJob[]>('/v1/printer/jobs', { method: 'POST', body: { ids }, timeout: 15_000 });
  cancelPrint = (spoolId: string) => this.request<{ ok: true }>(`/v1/printer/jobs/${enc(spoolId)}`, { method: 'DELETE', timeout: 20_000 });

  scanner = () => this.get<ScannerInfo>('/v1/scanner', 15_000);
  scanDraft = (owner: number) => this.get<ScanDraft>(`/v1/scans/${owner}`, 10_000);
  startScan = (owner: number, body: ScanOptions) => this.request<ScanDraft>(`/v1/scans/${owner}`, { method: 'POST', body, timeout: 15_000 });
  stopScan = (owner: number) => this.request<{ ok: true }>(`/v1/scans/${owner}/stop`, { method: 'POST' });
  clearScan = (owner: number) => this.request<{ ok: true }>(`/v1/scans/${owner}`, { method: 'DELETE', timeout: 15_000 });
  removeScanPage = (owner: number, id: string) => this.request<ScanDraft>(`/v1/scans/${owner}/pages/${enc(id)}`, { method: 'DELETE', timeout: 15_000 });
  scanPage = (owner: number, id: string) => this.raw(`/v1/scans/${owner}/pages/${enc(id)}`);
  scanPdf = (owner: number) => this.raw(`/v1/scans/${owner}/pdf`);

  // ---------------------------------------------------------------- databases

  databases = () => this.get<DbServerList>('/v1/databases', 60_000);
  createDatabase = (body: NewDbInput) => this.request<CreatedDb>('/v1/databases', { method: 'POST', body, timeout: 60_000 });
  tables = (server: string, database: string) => this.get<DbTable[]>(`/v1/databases/tables?server=${enc(server)}&database=${enc(database)}`, 60_000);
  query = (body: QueryInput) => this.request<QueryResult>('/v1/databases/query', { method: 'POST', body, timeout: 60_000 });
  dbBackups = () => this.get<DbBackup[]>('/v1/databases/backups', 15_000);
  createDbBackup = (server: string, database: string) => this.request<Job>('/v1/databases/backups', { method: 'POST', body: { server, database }, timeout: 30_000 });
  dbBackup = (id: string) => this.raw(`/v1/databases/backups/${enc(id)}`);
  removeDbBackup = (id: string) => this.request<{ ok: true }>(`/v1/databases/backups/${enc(id)}`, { method: 'DELETE' });

  // ---------------------------------------------------------------- apps

  apps = () => this.get<AppList>('/v1/apps', 20_000);
  appValues = (id: AppId) => this.get<Record<string, string>>(`/v1/apps/${id}/values`);
  appSecrets = (id: AppId) => this.get<{ label: string; value: string }[]>(`/v1/apps/${id}/secrets`);
  installApp = (id: AppId, body: InstallAppInput) => this.request<Job>(`/v1/apps/${id}`, { method: 'PUT', body, timeout: 30_000 });
  appAction = (id: AppId, action: AppAction) => this.request<Job>(`/v1/apps/${id}/${action}`, { method: 'POST', timeout: 20_000 });
  removeApp = (id: AppId, purge: boolean) => this.request<Job>(`/v1/apps/${id}?purge=${purge ? 1 : 0}`, { method: 'DELETE', timeout: 20_000 });

  job = (id: string, from = 0) => this.get<Job>(`/v1/jobs/${enc(id)}?from=${from}`);
}
