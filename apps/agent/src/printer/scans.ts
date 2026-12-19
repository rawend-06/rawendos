import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { ScanDraft, ScannerInfo, ScanOptions, ScanPage } from '@rawendos/shared';
import { FileStream } from '../admin/files';
import { HostingError } from '../hosting/files';
import { pngData, readJpeg } from './images';
import { imagePdf } from './pdf';
import type { ScannedImage } from './scanner';

/** Een scanner: de echte via het netwerk, of de nagebootste. */
export interface ScanDevice {
  info(): Promise<ScannerInfo>;
  scan(options: ScanOptions, onPage: (page: ScannedImage) => Promise<void>, signal: AbortSignal): Promise<void>;
}

interface StoredPage extends ScanPage {
  dpi: number;
}
interface Stored {
  updatedAt: number;
  pages: StoredPage[];
  error: string | null;
}

const ID = /^[0-9a-f-]{36}$/;
const OWNER = /^\d{1,12}$/;
const MAX_PAGES = 100;
const MAX_BYTES = 500 * 1024 * 1024;
/** Niet bewaard? Dan is het na een dag weg. */
const KEEP = 24 * 3600_000;

/**
 * Wat iemand aan het scannen is. Iedereen heeft eigen bladen; de scanner zelf kan maar één ding tegelijk.
 */
export class ScanDesk {
  private active: { owner: string; stop: AbortController } | null = null;
  private lastInfo: ScannerInfo | null = null;
  private lastCleanup = 0;

  constructor(
    private readonly root: string,
    private readonly device: ScanDevice,
  ) {}

  /** Tijdens het scannen laten we het toestel met rust en geven we het laatste antwoord. */
  async info(): Promise<ScannerInfo> {
    if (this.active && this.lastInfo) return this.lastInfo;
    const info = await this.device.info();
    if (info.available) this.lastInfo = info;
    return info;
  }

  private dir(owner: string) {
    if (!OWNER.test(owner)) throw new HostingError('Onbekende gebruiker.', 400, 'bad_id');
    return join(this.root, owner);
  }

  private async load(owner: string): Promise<Stored> {
    return readFile(join(this.dir(owner), 'info.json'), 'utf8').then((t) => JSON.parse(t) as Stored, () => ({ updatedAt: 0, pages: [], error: null }));
  }
  private async save(owner: string, s: Stored) {
    await mkdir(this.dir(owner), { recursive: true });
    const temp = join(this.dir(owner), 'info.json.nieuw');
    await writeFile(temp, JSON.stringify({ ...s, updatedAt: Date.now() }));
    await rename(temp, join(this.dir(owner), 'info.json'));
  }

  async draft(owner: string): Promise<ScanDraft> {
    await this.cleanup();
    const { pages, error } = await this.load(owner);
    return { state: this.active?.owner === owner ? 'scanning' : 'idle', error, pages: pages.map(({ dpi: _dpi, ...p }) => p) };
  }

  /** Begint te scannen en antwoordt meteen; de bladen komen er een voor een bij. */
  async start(owner: string, options: ScanOptions): Promise<ScanDraft> {
    this.dir(owner);
    if (this.active) throw new HostingError(this.active.owner === owner ? 'Je bent al aan het scannen.' : 'Iemand anders is aan het scannen. Probeer zo meteen opnieuw.', 409, 'scanner_busy');
    const stop = new AbortController();
    this.active = { owner, stop };
    try {
      await this.save(owner, { ...(await this.load(owner)), error: null });
    } catch (e) {
      this.active = null;
      throw e;
    }
    void this.run(owner, options, stop.signal);
    return this.draft(owner);
  }

  private async run(owner: string, options: ScanOptions, signal: AbortSignal) {
    let error: string | null = null;
    try {
      await this.device.scan(options, (p) => this.add(owner, p), signal);
    } catch (e) {
      if (!signal.aborted) {
        error = e instanceof HostingError ? e.message : 'Het scannen mislukte. Probeer opnieuw.';
        if (!(e instanceof HostingError)) console.error('[scanner]', e);
      }
    }
    if (error) await this.save(owner, { ...(await this.load(owner)), error }).catch(() => {});
    this.active = null;
  }

  private async add(owner: string, p: ScannedImage) {
    const s = await this.load(owner);
    if (s.pages.length >= MAX_PAGES || s.pages.reduce((n, x) => n + x.size, p.data.length) > MAX_BYTES) throw new HostingError('Dit zijn te veel bladen voor één document. Bewaar het eerst en scan dan verder.', 413, 'too_large');
    const id = randomUUID();
    await writeFile(join(this.dir(owner), id), p.data);
    await this.save(owner, { ...s, pages: [...s.pages, { id, type: p.type, width: p.width, height: p.height, dpi: p.dpi, size: p.data.length }] });
  }

  stop(owner: string) {
    if (this.active?.owner === owner) this.active.stop.abort();
  }

  private idle(owner: string) {
    if (this.active?.owner === owner) throw new HostingError('Wacht tot het scannen klaar is.', 409, 'scanner_busy');
  }

  async removePage(owner: string, id: string) {
    this.idle(owner);
    const s = await this.load(owner);
    if (!ID.test(id) || !s.pages.some((p) => p.id === id)) throw new HostingError('Dit blad is er niet meer.', 404, 'not_found');
    await this.save(owner, { ...s, error: null, pages: s.pages.filter((p) => p.id !== id) });
    await rm(join(this.dir(owner), id), { force: true });
    return this.draft(owner);
  }

  async clear(owner: string) {
    this.idle(owner);
    await rm(this.dir(owner), { recursive: true, force: true });
  }

  async page(owner: string, id: string) {
    const p = (await this.load(owner)).pages.find((x) => x.id === id);
    if (!p || !ID.test(id)) throw new HostingError('Dit blad is er niet meer.', 404, 'not_found');
    const data = await readFile(join(this.dir(owner), id));
    return new FileStream(Readable.from([data]), data.length, `scan.${p.type === 'jpeg' ? 'jpg' : 'png'}`, `image/${p.type}`);
  }

  /** Alle bladen samen in één pdf. */
  async pdf(owner: string) {
    const { pages } = await this.load(owner);
    if (!pages.length) throw new HostingError('Er is nog niets gescand.', 409, 'empty');
    const images = await Promise.all(
      pages.map(async (p) => {
        const file = await readFile(join(this.dir(owner), p.id));
        return p.type === 'png' ? { ...p, ...pngData(file) } : { ...p, data: file, channels: readJpeg(file)?.channels ?? 3 };
      }),
    );
    const data = imagePdf(images);
    return new FileStream(Readable.from([data]), data.length, 'scan.pdf', 'application/pdf');
  }

  private async cleanup(now = Date.now()) {
    if (now - this.lastCleanup < 3600_000) return;
    this.lastCleanup = now;
    for (const owner of await readdir(this.root).catch(() => [])) {
      if (!OWNER.test(owner) || this.active?.owner === owner) continue;
      if (now - (await this.load(owner)).updatedAt > KEEP) await rm(this.dir(owner), { recursive: true, force: true });
    }
  }
}
