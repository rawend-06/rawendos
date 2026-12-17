import { randomUUID } from 'node:crypto';
import type { Job, JobKind, JobLine } from '@rawendos/shared';

export type Log = (text: string, level?: JobLine['level']) => void;

interface StoredJob extends Omit<Job, 'total'> {}

/**
 * Lange opdrachten (uploaden, bouwen, terugzetten) lopen als "taak" met een verslag.
 * De app vraagt het verslag op met `from` en krijgt alleen de nieuwe regels.
 * Per site loopt er hooguit één taak tegelijk.
 */
export class Jobs {
  private readonly jobs = new Map<string, StoredJob>();
  private readonly busy = new Map<string, string>();

  constructor(private readonly keep = 60) {}

  isBusy(site: string) {
    return this.busy.has(site);
  }

  start(kind: JobKind, site: string, run: (log: Log) => Promise<void>): Job {
    if (this.busy.has(site)) throw Object.assign(new Error('Er loopt al een taak voor deze site.'), { status: 409, code: 'site_busy' });
    const job: StoredJob = { id: randomUUID(), kind, site, state: 'running', startedAt: Date.now(), endedAt: null, lines: [] };
    this.jobs.set(job.id, job);
    this.busy.set(site, job.id);
    this.prune();

    const log: Log = (text, level = 'info') => {
      for (const line of text.split(/\r?\n/)) {
        if (line.trim()) job.lines.push({ t: Date.now(), level, text: line.slice(0, 2000) });
      }
      if (job.lines.length > 5000) job.lines.splice(0, job.lines.length - 5000);
    };

    void run(log)
      .then(() => {
        job.state = 'done';
        log('Klaar.', 'done');
      })
      .catch((error: unknown) => {
        job.state = 'failed';
        log(error instanceof Error ? error.message : String(error), 'error');
      })
      .finally(() => {
        job.endedAt = Date.now();
        this.busy.delete(site);
      });

    return this.view(job, 0);
  }

  get(id: string, from = 0): Job | null {
    const job = this.jobs.get(id);
    return job ? this.view(job, from) : null;
  }

  private view(job: StoredJob, from: number): Job {
    return { ...job, lines: job.lines.slice(Math.max(0, from)), total: job.lines.length };
  }

  private prune() {
    const done = [...this.jobs.values()].filter((j) => j.state !== 'running');
    for (const job of done.slice(0, Math.max(0, this.jobs.size - this.keep))) this.jobs.delete(job.id);
  }
}
