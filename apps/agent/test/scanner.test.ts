import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ScanOptions } from '@rawendos/shared';
import { FileStream } from '../src/admin/files';
import { grayPng, joinJpeg, pngData, readJpeg, rgbPng } from '../src/printer/images';
import { countPdfPages, imagePdf } from '../src/printer/pdf';
import { NetworkScanner, parseInquiry, type ScannedImage } from '../src/printer/scanner';
import { ScanDesk, type ScanDevice } from '../src/printer/scans';

// Zo stelt een Xerox WorkCentre 3325 zich voor.
const INQUIRY = Buffer.from('a80043105865726f782020205865726f7820576f726b43656e7472652033333235202020' + '1133ce2b000027d8000041a00001510000010000000041a0000036d8331105051900', 'hex');

// ---------------------------------------------------------------- een kleine JPEG-schrijver

/** Eén kleurkanaal, elk blokje één helderheid en één detail. `interval` = om de hoeveel blokjes een herstart. */
function jpeg(width: number, levels: number[], interval: number, quality = 1) {
  const segment = (marker: number, ...data: number[]) => [0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255, ...data];
  const height = (levels.length / (width / 8)) * 8;
  let bits = '';
  const out: number[] = [];
  const flush = () => {
    bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, '1');
    for (const byte of bits.match(/.{8}/g) ?? []) {
      out.push(parseInt(byte, 2));
      if (byte === '11111111') out.push(0);
    }
    bits = '';
  };
  let previous = 0;
  levels.forEach((level, i) => {
    if (interval && i && i % interval === 0) {
      flush();
      out.push(0xff, 0xd0 + ((i / interval - 1) % 8));
      previous = 0;
    }
    const diff = level - previous;
    previous = level;
    const size = diff ? Math.floor(Math.log2(Math.abs(diff))) + 1 : 0;
    bits += size.toString(2).padStart(4, '0') + (size ? (diff < 0 ? diff + 2 ** size - 1 : diff).toString(2).padStart(size, '0') : '');
    // 16 nullen (f0), dan één detail (01), dan "rest is nul" (00).
    bits += '110' + '10' + (level % 2 ? '1' : '0') + '0';
  });
  flush();
  return Buffer.from([
    0xff, 0xd8,
    ...segment(0xdb, 0, ...Array<number>(64).fill(quality)),
    ...segment(0xdd, interval >> 8, interval & 255),
    ...segment(0xc0, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0),
    ...segment(0xc4, 0x00, 0, 0, 0, 12, ...Array<number>(12).fill(0), ...Array.from({ length: 12 }, (_, i) => i)),
    ...segment(0xc4, 0x10, 1, 1, 1, ...Array<number>(13).fill(0), 0x00, 0x01, 0xf0),
    ...segment(0xda, 1, 1, 0x00, 0, 63, 0),
    ...out, 0xff, 0xd9,
  ]);
}
const levels = (n: number, seed = 1) => Array.from({ length: n }, (_, i) => (((i + seed) * 7919) % 1500) - 750);

describe('beelden van de scanner', () => {
  it('zet JPEG-stroken onder elkaar zonder iets aan het beeld te veranderen', async () => {
    const all = levels(4 * 15);
    // Strook van 6 rijen = 24 blokjes, herstart om de 9: de strook stopt dus midden in een groep.
    const strips = [all.slice(0, 24), all.slice(24, 48), all.slice(48)].map((l) => jpeg(32, l, 9));
    const joined = await joinJpeg(strips.map((s) => Buffer.concat([s, Buffer.from([0xd9, 0, 0])])));
    expect(joined).toMatchObject({ width: 32, height: 120, channels: 1 });
    expect(joined!.data).toEqual(jpeg(32, all, 0));
    expect(await joinJpeg([strips[0]!])).toMatchObject({ height: 48 });
  });

  it('weigert stroken die niet bij elkaar horen of kapot zijn', async () => {
    const a = jpeg(32, levels(8), 4);
    expect(await joinJpeg([a, jpeg(16, levels(8), 4)])).toBeNull();
    expect(await joinJpeg([a, jpeg(32, levels(8), 4, 2)])).toBeNull();
    expect(await joinJpeg([])).toBeNull();
    expect(await joinJpeg([a, Buffer.concat([a.subarray(0, readJpeg(a)!.head.length), Buffer.from([0xff, 0xd9])])])).toBeNull();
    for (let n = 0; n < a.length - 40; n += 7) expect(readJpeg(a.subarray(0, n))?.data.length ?? 0).toBeLessThan(a.length);
  });

  it('maakt een pdf met elk blad op ware grootte', async () => {
    const png = pngData(await grayPng(Buffer.alloc(12, 200), 4, 3));
    expect(inflateSync(png.data)).toEqual(Buffer.from([0, 200, 200, 200, 200, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0]));
    const pdf = imagePdf([{ type: 'jpeg', data: jpeg(32, levels(8), 0), width: 1240, height: 1728, channels: 1, dpi: 150 }, { type: 'png', ...png, width: 4, height: 3, dpi: 300 }]);
    const text = pdf.toString('latin1');
    expect(countPdfPages(pdf)).toBe(2);
    expect(text).toContain('q 595.20 0 0 829.44 0 12.45 cm');
    // Elk adres in de tabel achteraan klopt.
    const table = Number(/startxref\n(\d+)/.exec(text)![1]);
    const rows = [...text.slice(table).matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
    expect(rows).toHaveLength(8);
    rows.forEach((at, i) => expect(text.slice(at, at + 12)).toContain(`${i + 1} 0 obj`));
  });
});

// ---------------------------------------------------------------- een nagebootste scanner

interface Block {
  lines: number;
  columns: number;
  data: Buffer;
}
let server: Server;
let port: number;
let seen: number[];
let windows: Buffer[];
let sheets: Block[][];
let busy: number;

const reply = (status: number, message = 0, state = 0) => {
  const b = Buffer.alloc(32);
  b.set([0xa8, status, 29, message]);
  b.writeUInt16BE(state, 4);
  return b;
};
function serve(socket: Socket) {
  let page: Block[] = [];
  let next: Block | undefined;
  let held = Buffer.alloc(0);
  socket.on('error', () => {});
  socket.on('data', (d: Buffer) => {
    held = Buffer.concat([held, d]);
    while (held.length >= 4) {
      const code = held[2]!;
      const length = code === 0x24 ? 25 : 4;
      if (held.length < length) return;
      const packet = held.subarray(0, length);
      held = held.subarray(length);
      seen.push(code);
      if (code === 0x12) socket.write(INQUIRY);
      else if (code === 0x16 && busy-- > 0) socket.write(reply(0x08));
      else if (code === 0x24) {
        windows.push(Buffer.from(packet));
        socket.write(reply(0));
      } else if (code === 0x31) {
        const sheet = sheets.shift();
        page = [...(sheet ?? [])];
        socket.write(sheet ? reply(0) : reply(0x02, 0x20, 0x010));
      } else if (code === 0x28) {
        next = page.shift()!;
        const b = reply(0, page.length ? 0x80 : 0x81);
        b.writeUInt32BE(next.data.length, 4);
        b.writeUInt16BE(next.lines, 8);
        b.writeUInt16BE(next.columns, 10);
        socket.write(b);
      } else if (code === 0x29) {
        // In stukken, zoals over een echt netwerk.
        socket.write(next!.data.subarray(0, 10));
        setTimeout(() => socket.write(next!.data.subarray(10)), 5);
      } else socket.write(reply(0));
    }
  });
}

beforeEach(async () => {
  seen = [];
  windows = [];
  sheets = [];
  busy = 0;
  server = createServer(serve);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterEach(() => new Promise((r) => server.close(r)));

const options = (o: Partial<ScanOptions> = {}): ScanOptions => ({ source: 'glass', color: false, dpi: 150, ...o });
const scan = async (o: ScanOptions, signal = new AbortController().signal) => {
  const pages: ScannedImage[] = [];
  await new NetworkScanner(port).scan('127.0.0.1', o, async (p) => void pages.push(p), signal);
  return pages;
};
const RELEASE = 0x17;

describe('scannen via het netwerk', () => {
  it('leest wat het toestel kan', () => {
    expect(parseInquiry(INQUIRY)).toEqual({ model: 'Xerox WorkCentre 3325', feeder: true, feederLoaded: false, resolutions: [75, 100, 150, 200, 300, 600], color: true, jpeg: true, maxWidth: 10200, feederLength: 16800, glassLength: 14040 });
  });

  it('scant de glasplaat in JPEG-stroken, ook als de scanner eerst bezig is', async () => {
    busy = 2;
    const all = levels(12);
    sheets = [[{ lines: 16, columns: 32, data: jpeg(32, all.slice(0, 8), 3) }, { lines: 8, columns: 32, data: jpeg(32, all.slice(8), 3) }]];
    const [page] = await scan(options({ color: true, dpi: 300 }));
    expect(page).toMatchObject({ type: 'jpeg', width: 32, height: 24, dpi: 300 });
    expect(page!.data).toEqual(jpeg(32, all, 0));
    expect(windows[0]!.toString('hex')).toBe('1ba8241330000026c1000036cf050500000000050600004000');
    expect(seen.filter((c) => c === 0x16)).toHaveLength(3);
    expect(seen.at(-1)).toBe(RELEASE);
  });

  it('kan ook zonder JPEG, en laat de opvulling van elke lijn weg', async () => {
    const line = Buffer.concat([Buffer.alloc(1240, 9), Buffer.alloc(40, 255)]);
    sheets = [[{ lines: 2, columns: 1280, data: Buffer.concat([line, line, Buffer.alloc(16)]) }]];
    const [page] = await scan(options());
    expect(page).toMatchObject({ type: 'png', width: 1240, height: 2 });
    expect(inflateSync(pngData(page!.data).data).subarray(1, 1241)).toEqual(Buffer.alloc(1240, 9));
    // Kleur komt als alle rood, dan alle groen, dan alle blauw van een lijn.
    const rgb = pngData(await rgbPng(Buffer.from([1, 2, 3, 4, 5, 6]), 2, 1));
    expect([...inflateSync(rgb.data)]).toEqual([0, 1, 3, 5, 2, 4, 6]);
  });

  it('scant alle bladen in de invoer en stopt als die leeg is', async () => {
    const sheet = [{ lines: 1, columns: 8, data: Buffer.alloc(24, 7) }];
    sheets = [sheet, sheet, sheet];
    expect(await scan(options({ source: 'feeder' }))).toHaveLength(3);
    expect(windows[0]![23]).toBe(0x20);
    expect(seen.at(-1)).toBe(RELEASE);
    await expect(scan(options({ source: 'feeder' }))).rejects.toThrow(/geen papier/);
    expect(seen.at(-1)).toBe(RELEASE);
  });

  it('geeft de scanner altijd weer vrij, ook na stoppen of een kapot beeld', async () => {
    busy = 1000;
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 120);
    await expect(scan(options(), stop.signal)).rejects.toThrow(/gestopt/);
    busy = 0;
    sheets = [[{ lines: 8, columns: 8, data: Buffer.from([0xff, 0xd8, ...Array<number>(60).fill(1)]) }]];
    await expect(scan(options())).rejects.toThrow(/klopt/);
    expect(seen.at(-1)).toBe(RELEASE);
    await new Promise((r) => server.close(r));
    await expect(scan(options())).rejects.toThrow(/antwoordt niet/);
    server = createServer().listen(0);
  });
});

// ---------------------------------------------------------------- bladen per gebruiker

describe('gescande bladen', () => {
  let root: string;
  let desk: ScanDesk;
  let release: () => void;
  let problem: Error | null;
  const read = async (f: FileStream) => Buffer.concat(await f.stream.toArray());
  const settle = async (owner: string) => {
    for (let i = 0; i < 100; i++) {
      const d = await desk.draft(owner);
      if (d.state === 'idle') return d;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error('blijft bezig');
  };

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'rawendos-scan-'));
    problem = null;
    const device: ScanDevice = {
      info: async () => ({ available: true, reason: null, model: 'x', feeder: true, feederLoaded: false, resolutions: [300], color: true }),
      scan: async (_o, onPage, signal) => {
        await onPage({ type: 'jpeg', data: jpeg(32, levels(8), 0), width: 32, height: 16, dpi: 300 });
        await Promise.race([new Promise<void>((r) => (release = r)), new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('stop'))))]);
        if (problem) throw problem;
      },
    };
    desk = new ScanDesk(root, device);
  });
  afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

  it('houdt bladen per gebruiker apart en laat er maar één tegelijk scannen', async () => {
    expect(await desk.start('1', options())).toMatchObject({ state: 'scanning' });
    await expect(desk.start('2', options())).rejects.toThrow(/Iemand anders/);
    await expect(desk.clear('1')).rejects.toThrow(/klaar/);
    desk.stop('2');
    await new Promise((r) => setTimeout(r, 30));
    release();
    const { pages } = await settle('1');
    expect(pages).toHaveLength(1);
    expect(pages[0]).not.toHaveProperty('dpi');
    expect((await desk.draft('2')).pages).toEqual([]);
    await expect(desk.page('2', pages[0]!.id)).rejects.toThrow(/niet meer/);
    await expect(desk.draft('../1')).rejects.toThrow();
    await expect(desk.page('1', '../info.json')).rejects.toThrow();
    expect(countPdfPages(await read(await desk.pdf('1')))).toBe(1);
    expect((await desk.removePage('1', pages[0]!.id)).pages).toEqual([]);
    await expect(desk.pdf('1')).rejects.toThrow(/nog niets/);
  });

  it('bewaart de bladen die er al waren als het scannen stopt of misloopt', async () => {
    await desk.start('1', options());
    await new Promise((r) => setTimeout(r, 30));
    desk.stop('1');
    expect(await settle('1')).toMatchObject({ error: null, pages: [{}] });
    const { HostingError } = await import('../src/hosting/files');
    problem = new HostingError('Er zit papier vast in de scanner.', 409, 'jam');
    await desk.start('1', options());
    await new Promise((r) => setTimeout(r, 30));
    release();
    expect(await settle('1')).toMatchObject({ error: 'Er zit papier vast in de scanner.', pages: [{}, {}] });
    await desk.clear('1');
    expect(await desk.draft('1')).toEqual({ state: 'idle', pages: [], error: null });
  });
});
