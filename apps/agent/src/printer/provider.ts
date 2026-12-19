import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { canPrint, cleanFileName, extensionOf, type KnownPrinter, type PreparedFile, type PrinterSetup, type PrinterStatus, type PrinterTest, type PrintOptions, type SpoolJob } from '@rawendos/shared';
import { FileStream, mimeOf } from '../admin/files';
import { HostingError, saveUpload } from '../hosting/files';
import type { ScanDesk } from './scans';

/** Alles rond de printer. Twee uitvoeringen: CUPS op de server en een nagebootste (demo). */
export interface PrinterProvider {
  status(): Promise<PrinterStatus>;
  known(): Promise<KnownPrinter[]>;
  setup(input: PrinterSetup): Promise<PrinterStatus>;
  test(host: string): Promise<PrinterTest>;
  /** Geeft het nummer van de opdracht in de wachtrij terug. */
  print(fileId: string, title: string, options: PrintOptions): Promise<{ spoolId: string }>;
  printTestPage(): Promise<{ spoolId: string }>;
  jobs(ids: string[]): Promise<SpoolJob[]>;
  cancel(spoolId: string): Promise<void>;
  restart(): Promise<void>;
  files: PrintFiles;
  scans: ScanDesk;
}

interface Meta extends PreparedFile {
  /** Bestand in de map dat getoond en afgedrukt wordt. */
  file: string;
}

/** Zet een Office- of tekstbestand om naar pdf in dezelfde map; geeft de bestandsnaam terug. */
export type Converter = (dir: string, file: string, name: string) => Promise<string>;
export type PageCounter = (path: string) => Promise<number | null>;

const ID = /^[0-9a-f-]{36}$/;
/** Deze kan CUPS zelf afdrukken en de browser zelf tonen. */
const DIRECT_IMAGES = new Set(['png', 'jpg', 'jpeg', 'gif']);

/** Klopt het begin van het bestand met de extensie? */
async function looksLike(path: string, ext: string) {
  const handle = await open(path);
  try {
    const b = Buffer.alloc(8);
    await handle.read(b, 0, 8, 0);
    const head = b.toString('latin1');
    if (ext === 'pdf') return head.includes('%PDF');
    if (ext === 'png') return head.startsWith('\x89PNG');
    if (ext === 'gif') return head.startsWith('GIF8');
    if (ext === 'jpg' || ext === 'jpeg') return head.startsWith('\xff\xd8');
    return true;
  } finally {
    await handle.close();
  }
}

/** Bestanden die afgedrukt worden: elk in een eigen map met wat informatie erbij. */
export class PrintFiles {
  constructor(
    private readonly root: string,
    private readonly convert: Converter,
    private readonly countPages: PageCounter,
    private readonly maxBytes = 200 * 1024 * 1024,
  ) {}

  private dir(id: string) {
    if (!ID.test(id)) throw new HostingError('Onbekend bestand.', 400, 'bad_id');
    return join(this.root, id);
  }

  async add(rawName: string, body: Readable): Promise<PreparedFile> {
    const name = cleanFileName(rawName);
    const ext = extensionOf(name);
    if (!canPrint(name)) {
      body.resume();
      throw new HostingError(`Een .${ext || '?'}-bestand kan niet afgedrukt worden. Gebruik pdf, een foto, Word, Excel, PowerPoint of tekst.`, 415, 'bad_type');
    }
    const id = randomUUID();
    const dir = this.dir(id);
    await mkdir(dir, { recursive: true });
    try {
      const original = `origineel.${ext}`;
      const size = await saveUpload(body, join(dir, original), this.maxBytes);
      if (!size) throw new HostingError('Dit bestand is leeg.', 400, 'empty');
      if (!(await looksLike(join(dir, original), ext))) throw new HostingError(`Dit is geen geldig ${ext}-bestand.`, 400, 'bad_file');
      const image = DIRECT_IMAGES.has(ext);
      const file = image || ext === 'pdf' ? original : await this.convert(dir, original, name);
      const meta: Meta = { id, name, kind: image ? 'image' : 'pdf', pages: image ? 1 : await this.countPages(join(dir, file)).catch(() => null), size, file };
      await writeFile(join(dir, 'info.json'), JSON.stringify(meta));
      const { file: _file, ...prepared } = meta;
      return prepared;
    } catch (e) {
      await rm(dir, { recursive: true, force: true });
      throw e;
    }
  }

  private async meta(id: string): Promise<Meta> {
    try {
      return JSON.parse(await readFile(join(this.dir(id), 'info.json'), 'utf8')) as Meta;
    } catch (e) {
      if (e instanceof HostingError) throw e;
      throw new HostingError('Dit bestand is er niet meer.', 404, 'not_found');
    }
  }

  async path(id: string) {
    return join(this.dir(id), (await this.meta(id)).file);
  }

  async stream(id: string) {
    const meta = await this.meta(id);
    const path = join(this.dir(id), meta.file);
    return new FileStream(createReadStream(path), (await stat(path)).size, meta.name, mimeOf(meta.file));
  }

  async remove(id: string) {
    await rm(this.dir(id), { recursive: true, force: true });
  }
}
