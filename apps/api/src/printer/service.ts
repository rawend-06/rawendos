import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import type Database from 'better-sqlite3';
import { defaultPrintOptions, isActiveJob, printOptionsSchema, type PreparedFile, type PrinterStatus, type PrintJob, type PrintJobState, type PrintOptions } from '@rawendos/shared';
import { conflict, HttpError, notFound } from '../lib/http';
import type { AgentClient } from '../metrics/agent-client';
import type { NotificationService } from '../notifications/service';

interface JobRow {
  id: string;
  user_id: number;
  file_id: string | null;
  name: string;
  options: string;
  pages: number | null;
  spool_id: string;
  state: PrintJobState;
  error: string | null;
  created_at: number;
  finished_at: number | null;
  user_name?: string;
  has_file?: number;
}
interface FileRow {
  id: string;
  user_id: number;
  name: string;
  kind: PreparedFile['kind'];
  pages: number | null;
  size: number;
  created_at: number;
}

const DAY = 86_400_000;
/** Zo lang kan je iets opnieuw afdrukken; daarna gaat het bestand weg. */
const KEEP_FILES = 7 * DAY;
const KEEP_JOBS = 90 * DAY;
const STATUS_EVERY = 5 * 60_000;
const LOW = 10;

/** Wie drukte wat af, hoe ver staat het, en waarschuwen als er iets is met de printer. */
export class PrinterService {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private lastStatus = 0;
  private lastCleanup = 0;
  private known = new Set<string>();

  constructor(
    private readonly sqlite: Database.Database,
    private readonly agentClient: AgentClient | null,
    private readonly notifications: NotificationService,
  ) {}

  get agent(): AgentClient {
    if (!this.agentClient) throw new HttpError(503, 'agent_missing', 'Er is geen agent ingesteld voor deze server.');
    return this.agentClient;
  }

  start() {
    if (!this.agentClient) return;
    this.timer = setInterval(() => void this.tick(), 4000);
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(now = Date.now()) {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.refreshJobs(now).catch(() => {});
      if (now - this.lastStatus >= STATUS_EVERY) {
        this.lastStatus = now;
        await this.agent.printer().then((s) => this.checkStatus(s), () => {});
      }
      if (now - this.lastCleanup >= 6 * 3600_000) {
        this.lastCleanup = now;
        await this.cleanup(now).catch(() => {});
      }
    } finally {
      this.busy = false;
    }
  }

  // ---------------------------------------------------------------- status en meldingen

  /** Meldt enkel wat nieuw is; is een probleem opgelost en komt het terug, dan volgt er opnieuw een melding. */
  checkStatus(s: PrinterStatus) {
    const found = new Map<string, 'warning' | 'danger'>();
    if (s.configured) {
      for (const a of s.alerts) found.set(a.text, a.level === 'error' ? 'danger' : 'warning');
      const tonerKnown = s.alerts.some((a) => /toner/i.test(a.text));
      for (const x of s.supplies) {
        if (x.level === null || x.level > LOW || x.kind === 'waste') continue;
        if (tonerKnown && x.kind === 'toner') continue;
        found.set(`${x.name} is bijna op.`, 'warning');
      }
    }
    for (const [text, level] of found) {
      if (this.known.has(text)) continue;
      const low = s.supplies.filter((x) => x.level !== null && x.level <= LOW && x.kind !== 'waste').map((x) => `${x.name}: ${x.level}%`);
      const demo = s.source === 'demo';
      this.notifications.notifyAdmins({ kind: demo ? 'demo.printer' : 'printer', level, title: `Printer: ${text.replace(/\.$/, '')}${demo ? ' (demo)' : ''}`, body: low.length && /op|toner/i.test(text) ? low.join(', ') : 'Bekijk de printer in RawendOS.' });
    }
    this.known = new Set(found.keys());
  }

  // ---------------------------------------------------------------- bestanden

  async addFile(userId: number, name: string, body: Readable): Promise<PreparedFile> {
    const file = await this.agent.addPrintFile(name, body);
    this.sqlite.prepare('INSERT INTO print_files (id, user_id, name, kind, pages, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(file.id, userId, file.name, file.kind, file.pages, file.size, Date.now());
    return file;
  }

  file(userId: number, id: string): PreparedFile {
    const r = this.sqlite.prepare('SELECT * FROM print_files WHERE id = ? AND user_id = ?').get(id, userId) as FileRow | undefined;
    if (!r) throw notFound('Dit bestand is er niet meer. Kies het opnieuw.');
    return { id: r.id, name: r.name, kind: r.kind, pages: r.pages, size: r.size };
  }

  /** Niet afgedrukt en toch niet nodig: meteen weg. Anders blijft het nog even voor "opnieuw afdrukken". */
  async discard(userId: number, id: string) {
    this.file(userId, id);
    if (this.sqlite.prepare('SELECT 1 FROM print_jobs WHERE file_id = ? LIMIT 1').get(id)) return;
    await this.dropFile(id);
  }
  private async dropFile(id: string) {
    await this.agent.removePrintFile(id);
    this.sqlite.prepare('DELETE FROM print_files WHERE id = ?').run(id);
  }

  // ---------------------------------------------------------------- opdrachten

  private toJob(r: JobRow, viewer: { id: number; admin: boolean }): PrintJob {
    const own = r.user_id === viewer.id;
    return {
      id: r.id,
      name: r.name,
      state: r.state,
      options: printOptionsSchema.parse(JSON.parse(r.options)),
      pages: r.pages,
      createdAt: r.created_at,
      finishedAt: r.finished_at,
      error: r.error,
      user: !own && viewer.admin ? (r.user_name ?? null) : null,
      canReprint: own && !!r.has_file && !isActiveJob(r.state),
    };
  }

  private row(viewer: { id: number; admin: boolean }, id: string) {
    const r = this.sqlite.prepare('SELECT j.*, u.display_name AS user_name, f.id IS NOT NULL AS has_file FROM print_jobs j JOIN users u ON u.id = j.user_id LEFT JOIN print_files f ON f.id = j.file_id WHERE j.id = ?').get(id) as JobRow | undefined;
    if (!r || (r.user_id !== viewer.id && !viewer.admin)) throw notFound('Deze afdruk bestaat niet meer.');
    return r;
  }

  /** Je eigen afdrukken; de beheerder ziet die van iedereen. */
  jobs(viewer: { id: number; admin: boolean }): PrintJob[] {
    const rows = this.sqlite
      .prepare(`SELECT j.*, u.display_name AS user_name, f.id IS NOT NULL AS has_file FROM print_jobs j JOIN users u ON u.id = j.user_id LEFT JOIN print_files f ON f.id = j.file_id ${viewer.admin ? '' : 'WHERE j.user_id = @id'} ORDER BY j.created_at DESC LIMIT 100`)
      .all(viewer.admin ? {} : { id: viewer.id }) as JobRow[];
    return rows.map((r) => this.toJob(r, viewer));
  }

  private save(viewer: { id: number; admin: boolean }, spoolId: string, name: string, file: PreparedFile | null, options: PrintOptions) {
    const id = randomUUID();
    this.sqlite
      .prepare("INSERT INTO print_jobs (id, user_id, file_id, name, options, pages, spool_id, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?)")
      .run(id, viewer.id, file?.id ?? null, name, JSON.stringify(options), file?.pages ?? (file ? null : 1), spoolId, Date.now());
    return this.toJob(this.row(viewer, id), viewer);
  }

  async print(viewer: { id: number; admin: boolean }, fileId: string, options: PrintOptions): Promise<PrintJob> {
    const file = this.file(viewer.id, fileId);
    const { spoolId } = await this.agent.printFile(file.id, file.name, options);
    return this.save(viewer, spoolId, file.name, file, options);
  }

  async testPage(viewer: { id: number; admin: boolean }) {
    const { spoolId } = await this.agent.printTestPage();
    return this.save(viewer, spoolId, 'Testpagina', null, defaultPrintOptions);
  }

  async reprint(viewer: { id: number; admin: boolean }, id: string) {
    const r = this.row(viewer, id);
    if (r.user_id !== viewer.id) throw notFound('Deze afdruk bestaat niet meer.');
    if (!r.file_id) return this.testPage(viewer);
    return this.print(viewer, r.file_id, printOptionsSchema.parse(JSON.parse(r.options)));
  }

  async cancel(viewer: { id: number; admin: boolean }, id: string) {
    const r = this.row(viewer, id);
    if (!isActiveJob(r.state)) throw conflict('Deze afdruk is al klaar.');
    await this.agent.cancelPrint(r.spool_id);
    this.finish(r, 'canceled', Date.now());
    return this.toJob(this.row(viewer, id), viewer);
  }

  private finish(r: JobRow, state: PrintJobState, now: number) {
    this.sqlite.prepare('UPDATE print_jobs SET state = ?, finished_at = ?, error = ? WHERE id = ?').run(state, isActiveJob(state) ? null : now, state === 'failed' ? 'De printer kon dit niet afdrukken.' : null, r.id);
  }

  /** Haalt de stand van lopende opdrachten op bij de printerdienst. */
  async refreshJobs(now = Date.now()) {
    const rows = this.sqlite.prepare("SELECT * FROM print_jobs WHERE state IN ('queued', 'printing')").all() as JobRow[];
    if (!rows.length) return;
    const states = new Map((await this.agent.printJobs(rows.map((r) => r.spool_id))).map((j) => [j.spoolId, j.state]));
    for (const r of rows) {
      const state = states.get(r.spool_id);
      if (!state || state === r.state) continue;
      // Intussen geannuleerd? Dan niet meer aanpassen.
      const current = this.sqlite.prepare('SELECT state FROM print_jobs WHERE id = ?').get(r.id) as { state: PrintJobState } | undefined;
      if (!current || !isActiveJob(current.state)) continue;
      this.finish(r, state, now);
      if (state === 'failed') this.notifications.create(r.user_id, { kind: 'printer.job', level: 'danger', title: `Afdrukken van ${r.name} mislukt`, body: 'Kijk of er iets is met de printer en probeer opnieuw.' });
    }
  }

  clearHistory(viewer: { id: number }) {
    this.sqlite.prepare("DELETE FROM print_jobs WHERE user_id = ? AND state NOT IN ('queued', 'printing')").run(viewer.id);
  }

  async cleanup(now = Date.now()) {
    this.sqlite.prepare("DELETE FROM print_jobs WHERE created_at < ? AND state NOT IN ('queued', 'printing')").run(now - KEEP_JOBS);
    const old = this.sqlite
      .prepare("SELECT id FROM print_files WHERE created_at < ? AND id NOT IN (SELECT file_id FROM print_jobs WHERE file_id IS NOT NULL AND (state IN ('queued', 'printing') OR created_at > ?))")
      .all(now - DAY, now - KEEP_FILES) as { id: string }[];
    for (const f of old) await this.dropFile(f.id).catch(() => {});
  }
}
