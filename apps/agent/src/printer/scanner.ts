import { connect, type Socket } from 'node:net';
import type { ScanOptions } from '@rawendos/shared';
import { HostingError } from '../hosting/files';
import { grayPng, joinJpeg, rgbPng } from './images';

/**
 * Scannen via het netwerk met Xerox- en Samsung-toestellen. Ze luisteren op poort 9400 en krijgen korte
 * opdrachten: reserveren, instellen, papier klaarleggen, blok per blok lezen en weer vrijgeven.
 */

export interface ScannedImage {
  type: 'jpeg' | 'png';
  data: Buffer;
  width: number;
  height: number;
  dpi: number;
}

export interface ScannerCaps {
  model: string;
  /** Papierinvoer bovenaan, voor meer bladen na elkaar. */
  feeder: boolean;
  feederLoaded: boolean;
  resolutions: number[];
  color: boolean;
  jpeg: boolean;
  /** Grootste vlak, in 1/1200 inch. */
  maxWidth: number;
  glassLength: number;
  feederLength: number;
}

const PORT = 9400;
const CMD = { abort: 0x06, inquiry: 0x12, reserve: 0x16, release: 0x17, window: 0x24, read: 0x28, image: 0x29, position: 0x31 } as const;
const STATUS = { check: 0x02, cancel: 0x04, busy: 0x08 } as const;
const LAST_BLOCK = 0x81;
const MODE = { gray: 0x03, color: 0x05 } as const;
/** Bitnummer in het antwoord van de scanner → dpi, en dpi → code in de opdracht. */
const DPI_BITS: Record<number, number> = { 0: 75, 1: 150, 4: 200, 5: 300, 8: 600, 12: 100 };
const DPI_CODES: Record<number, number> = { 75: 0, 150: 2, 300: 5, 600: 7, 200: 9, 100: 10 };
/** Toestellen die zeggen dat ze JPEG kennen, maar er fouten in maken. */
const BAD_JPEG = /SCX-4500W|SCX-472|C460|WorkCentre 322[05]|CLX-3170|4x2[48]|M288x/;
const A4 = { width: 9921, length: 14031 };
const MAX_PAGE = 160 * 1024 * 1024;
/** Zo lang mag de scanner opwarmen of bezig zijn met iets anders. */
const MAX_BUSY = 90_000;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fail = (text: string, code: string, status = 409) => new HostingError(text, status, code);

class NoPaper extends HostingError {}

/** Eén verbinding: schrijven, en lezen tot er precies genoeg bytes zijn. */
class Link {
  private chunks: Buffer[] = [];
  private size = 0;
  private broken: Error | null = null;
  private wake: (() => void) | null = null;

  private constructor(private readonly socket: Socket) {
    const end = (text: string) => () => {
      this.broken ??= fail(text, 'scanner_lost', 502);
      this.wake?.();
    };
    socket.on('data', (c: Buffer) => {
      this.chunks.push(c);
      this.size += c.length;
      this.wake?.();
    });
    socket.on('error', end('De verbinding met de scanner viel weg.'));
    socket.on('close', end('De scanner sloot de verbinding.'));
  }

  static open(host: string, port: number) {
    return new Promise<Link>((done, reject) => {
      const socket = connect({ host, port, timeout: 5000 });
      const no = () => {
        socket.destroy();
        reject(fail('De scanner antwoordt niet. Staat de printer aan?', 'scanner_offline', 503));
      };
      socket.once('error', no);
      socket.once('timeout', no);
      socket.once('connect', () => {
        socket.off('error', no);
        socket.off('timeout', no);
        socket.setTimeout(0);
        done(new Link(socket));
      });
    });
  }

  async read(length: number, timeout = 30_000): Promise<Buffer> {
    const until = Date.now() + timeout;
    while (this.size < length) {
      if (this.broken) throw this.broken;
      const left = until - Date.now();
      if (left <= 0) throw fail('De scanner antwoordt niet meer.', 'scanner_lost', 504);
      await new Promise<void>((r) => {
        const t = setTimeout(r, left);
        this.wake = () => (clearTimeout(t), r());
      });
      this.wake = null;
    }
    const all = this.chunks.length === 1 ? this.chunks[0]! : Buffer.concat(this.chunks);
    this.chunks = all.length > length ? [all.subarray(length)] : [];
    this.size = all.length - length;
    return all.subarray(0, length);
  }

  write(data: Buffer) {
    this.socket.write(data);
  }
  close() {
    this.socket.destroy();
  }
}

/** Waarom de scanner weigert, in gewone taal. Null = even wachten. */
function refusal(state: number): Error | null {
  if (state & 0x010) return new NoPaper('Er ligt geen papier in de invoer bovenaan.', 409, 'no_paper');
  if (state & 0x020) return fail('Er zit papier vast in de scanner.', 'jam');
  if (state & 0x040) return fail('Er staat een klep van de scanner open.', 'cover_open');
  if (state & 0x100) return fail('De scanner is vergrendeld.', 'locked');
  if (state & 0x206) return fail('De scanner aanvaardt deze instellingen niet. Probeer een andere kwaliteit.', 'bad_settings');
  return null;
}

async function command(link: Link, code: number, length = 32, packet: Buffer = Buffer.from([0x1b, 0xa8, code, 0])) {
  link.write(packet);
  const answer = await link.read(length);
  if (answer[0] !== 0xa8) throw fail('De scanner gaf een onverwacht antwoord.', 'scanner_protocol', 502);
  return answer;
}

/** Stuurt een opdracht, en wacht zolang de scanner bezig is. */
async function ready(link: Link, code: number, signal: AbortSignal, packet?: Buffer) {
  const until = Date.now() + MAX_BUSY;
  for (let pause = 50; ; pause = Math.min(pause * 2, 1000)) {
    signal.throwIfAborted();
    const answer = await command(link, code, 32, packet);
    const status = answer[1]!;
    if (status === STATUS.cancel) throw fail('Het scannen is op de printer zelf gestopt.', 'stopped');
    if (status === STATUS.check) {
      const state = answer.readUInt16BE(code === CMD.read ? 12 : 4);
      const problem = refusal(state);
      if (problem) throw problem;
      // Enkel "geen fout" telt als klaar.
      if (!(state & ~0x001)) return answer;
    } else if (status !== STATUS.busy) return answer;
    if (Date.now() > until) throw fail('De scanner blijft bezig. Wacht even en probeer opnieuw.', 'scanner_busy');
    await wait(pause);
  }
}

export function parseInquiry(b: Buffer): ScannerCaps {
  const bits = (b[0x37]! << 16) | b.readUInt16BE(0x24);
  const model = b.toString('latin1', 0x04, 0x24).replace(/\0/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(\S+) \1 /i, '$1 ');
  const feeder = (b[0x26]! & 0x03) !== 0;
  return {
    model,
    feeder,
    feederLoaded: feeder && b[0x35] === 0x02,
    resolutions: Object.entries(DPI_BITS).filter(([bit]) => bits & (1 << Number(bit))).map(([, dpi]) => dpi).sort((x, y) => x - y),
    color: !!(b[0x27]! & (1 << MODE.color)),
    jpeg: !!(b[0x32]! & (1 << 6)) && !BAD_JPEG.test(model),
    maxWidth: b.readUInt32BE(0x28),
    feederLength: b.readUInt32BE(0x38),
    glassLength: b.readUInt32BE(0x3c),
  };
}

async function inquire(link: Link) {
  const b = await command(link, CMD.inquiry, 70);
  if (b[3] !== 0x10) throw fail('De scanner gaf een onverwacht antwoord.', 'scanner_protocol', 502);
  return parseInquiry(b);
}

function windowPacket(o: ScanOptions, caps: ScannerCaps) {
  const b = Buffer.alloc(25);
  b.set([0x1b, 0xa8, CMD.window, 0x13, 0x30]);
  b.writeUInt32BE(Math.min(A4.width, caps.maxWidth), 5);
  b.writeUInt32BE(Math.min(A4.length, (o.source === 'feeder' ? caps.feederLength : caps.glassLength) || A4.length), 9);
  b[13] = b[14] = DPI_CODES[o.dpi]!;
  b[19] = o.color ? MODE.color : MODE.gray;
  b[20] = caps.jpeg ? 0x06 : 0;
  b[23] = o.source === 'feeder' ? 0x20 : 0x40;
  return b;
}

/** Leest één bladzijde in blokken: gewone lijnen, of JPEG-stroken. */
async function readPage(link: Link, o: ScanOptions, signal: AbortSignal): Promise<ScannedImage> {
  const parts: Buffer[] = [];
  let total = 0;
  let width = 0;
  let height = 0;
  let jpeg = false;
  for (;;) {
    const head = await ready(link, CMD.read, signal);
    const length = head.readUInt32BE(4);
    const lines = head.readUInt16BE(8);
    const columns = head.readUInt16BE(10);
    const stride = columns * (o.color ? 3 : 1);
    total += length;
    if (!length || total > MAX_PAGE || (width && columns !== width)) throw fail('De scanner gaf een onverwacht antwoord.', 'scanner_protocol', 502);
    link.write(Buffer.from([0x1b, 0xa8, CMD.image, 0]));
    const block = await link.read(length, 120_000);
    if (!parts.length) jpeg = block.readUInt16BE(0) === 0xffd8;
    if (!jpeg && length < lines * stride) throw fail('De scanner gaf een onverwacht antwoord.', 'scanner_protocol', 502);
    // Achter de lijnen staat opvulling.
    parts.push(jpeg ? block : block.subarray(0, lines * stride));
    width = columns;
    height += lines;
    if (head[3] === LAST_BLOCK) break;
  }
  if (jpeg) {
    const image = await joinJpeg(parts);
    if (!image) throw fail('De scanner stuurde een beeld dat niet klopt.', 'bad_image', 502);
    return { type: 'jpeg', data: image.data, width: image.width, height: image.height, dpi: o.dpi };
  }
  if (!width || !height) throw fail('De scanner stuurde een leeg beeld.', 'bad_image', 502);
  // De scanner vult elke lijn aan met wit; zo breed is een A4 niet.
  const used = Math.min(width, Math.round((A4.width / 1200) * o.dpi));
  return { type: 'png', data: await (o.color ? rgbPng : grayPng)(Buffer.concat(parts), width, height, used), width: used, height, dpi: o.dpi };
}

export class NetworkScanner {
  constructor(private readonly port = PORT) {}

  async caps(host: string): Promise<ScannerCaps> {
    const link = await Link.open(host, this.port);
    try {
      return await inquire(link);
    } finally {
      link.close();
    }
  }

  /** Scant de glasplaat, of alle bladen in de invoer. Geeft elk blad door zodra het klaar is. */
  async scan(host: string, o: ScanOptions, onPage: (page: ScannedImage) => Promise<void>, signal: AbortSignal) {
    const link = await Link.open(host, this.port);
    let reserved = false;
    try {
      const caps = await inquire(link);
      if (!caps.resolutions.includes(o.dpi) || (o.color && !caps.color)) throw fail('De scanner kent deze kwaliteit niet.', 'bad_settings');
      if (o.source === 'feeder' && !caps.feeder) throw fail('Deze scanner heeft geen papierinvoer.', 'bad_settings');
      await ready(link, CMD.reserve, signal);
      reserved = true;
      await ready(link, CMD.window, signal, windowPacket(o, caps));
      for (let count = 0; ; count++) {
        try {
          await ready(link, CMD.position, signal);
        } catch (e) {
          // De invoer is leeg: na het eerste blad is dat gewoon het einde.
          if (e instanceof NoPaper && count) break;
          throw e;
        }
        await onPage(await readPage(link, o, signal));
        if (o.source === 'glass') break;
      }
    } catch (e) {
      if (reserved) await command(link, CMD.abort).catch(() => {});
      throw signal.aborted ? fail('Het scannen is gestopt.', 'stopped') : e;
    } finally {
      // Anders blijft de scanner bezet voor wie er voor staat.
      if (reserved) await command(link, CMD.release).catch(() => {});
      link.close();
    }
  }
}
