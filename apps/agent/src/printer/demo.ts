import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { extensionOf, type KnownPrinter, type PrinterSetup, type PrinterStatus, type PrinterTest, type PrintJobState, type PrintOptions, type SpoolJob } from '@rawendos/shared';
import { HostingError } from '../hosting/files';
import { countPdfPages, textPdf } from './pdf';
import { PrintFiles, type PrinterProvider } from './provider';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const QUEUE_MS = 3000;
const PRINT_MS = 9000;

/** NAGEBOOTSTE printer: er komt nooit papier uit. Uploaden en voorbeelden werken wel echt. */
export class DemoPrinter implements PrinterProvider {
  readonly files: PrintFiles;
  private host = '192.168.0.50';
  private pages = 4218;
  private counter = 100;
  private readonly jobList = new Map<string, { at: number; state?: PrintJobState }>();

  constructor(dataDir: string) {
    this.files = new PrintFiles(
      join(dataDir, 'print'),
      async (dir, file, name) => {
        const ext = extensionOf(file);
        const text = ['txt', 'md', 'log', 'csv'].includes(ext) ? (await readFile(join(dir, file), 'utf8')).split(/\r?\n/) : ['Dit is een nagebootst voorbeeld.', '', 'Op de echte server zet LibreOffice dit bestand om,', 'en zie je hier je document zelf.'];
        await writeFile(join(dir, 'document.pdf'), textPdf(name, text));
        return 'document.pdf';
      },
      async (path) => countPdfPages(await readFile(path)),
    );
  }

  private stateOf(id: string): PrintJobState {
    const job = this.jobList.get(id);
    if (!job) return 'done';
    if (job.state) return job.state;
    const age = Date.now() - job.at;
    return age < QUEUE_MS ? 'queued' : age < PRINT_MS ? 'printing' : 'done';
  }

  async status(): Promise<PrinterStatus> {
    return {
      source: 'demo',
      available: true,
      reason: null,
      configured: true,
      queue: 'Brother_demo',
      model: 'Brother HL-L3230CDW (demo)',
      host: this.host,
      state: [...this.jobList.keys()].some((id) => this.stateOf(id) === 'printing') ? 'printing' : 'idle',
      alerts: [{ level: 'warning', text: 'De toner is bijna op.' }],
      supplies: [
        { name: 'Toner zwart', kind: 'toner', color: '#1f2937', level: 9 },
        { name: 'Toner cyaan', kind: 'toner', color: '#06b6d4', level: 64 },
        { name: 'Toner magenta', kind: 'toner', color: '#d946ef', level: 71 },
        { name: 'Toner geel', kind: 'toner', color: '#eab308', level: 58 },
        { name: 'Drum', kind: 'drum', color: null, level: 82 },
      ],
      paper: 'ok',
      pageCount: this.pages,
      options: { papers: ['A4', 'A5', 'Letter', 'EnvDL'], trays: [{ id: 'Auto', label: 'Automatisch' }, { id: 'Tray1', label: 'Lade 1' }, { id: 'Manual', label: 'Handmatige invoer' }], duplex: true, color: true },
    };
  }

  async known(): Promise<KnownPrinter[]> {
    return [{ queue: 'Brother_demo', uri: `ipp://${this.host}/ipp/print`, isDefault: true }];
  }

  async setup(input: PrinterSetup) {
    await wait(600);
    if ('host' in input) this.host = input.host;
    return this.status();
  }

  async test(host: string): Promise<PrinterTest> {
    await wait(600);
    return host.endsWith('.99') ? { reachable: false, message: 'Op dit adres antwoordt geen printer. Staat hij aan, en klopt het adres?' } : { reachable: true, message: 'De printer antwoordt (nagebootst).' };
  }

  private enqueue(pages: number) {
    const spoolId = `Brother_demo-${++this.counter}`;
    this.jobList.set(spoolId, { at: Date.now() });
    this.pages += pages;
    return { spoolId };
  }

  async print(fileId: string, _title: string, options: PrintOptions) {
    await this.files.path(fileId);
    return this.enqueue(options.copies);
  }

  async printTestPage() {
    return this.enqueue(1);
  }

  async jobs(ids: string[]): Promise<SpoolJob[]> {
    return ids.map((spoolId) => ({ spoolId, state: this.stateOf(spoolId) }));
  }

  async cancel(spoolId: string) {
    const state = this.stateOf(spoolId);
    if (state !== 'queued' && state !== 'printing') throw new HostingError('Deze opdracht is al klaar.', 409, 'cancel_failed');
    this.jobList.get(spoolId)!.state = 'canceled';
  }

  async restart() {
    await wait(800);
  }
}
