import { promisify } from 'node:util';
import { crc32, deflate } from 'node:zlib';

const pack = promisify(deflate);

function chunk(type: string, data: Buffer) {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0);
  b.write(type, 4, 'latin1');
  data.copy(b, 8);
  b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
}

/** Elke lijn bewaart het verschil met de lijn erboven: dat perst veel kleiner. */
async function png(pixels: Buffer, width: number, height: number, channels: 1 | 3) {
  const stride = width * channels;
  const rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0, out = 0, at = 0; y < height; y++) {
    rows[out++] = y ? 2 : 0;
    for (let x = 0; x < stride; x++, at++) rows[out++] = y ? pixels[at]! - pixels[at - stride]! : pixels[at]!;
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = channels === 3 ? 2 : 0;
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', await pack(rows, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

/** `stride` is de lengte van een lijn met de opvulling erbij; die opvulling valt weg. */
export function grayPng(pixels: Buffer, stride: number, height: number, width = stride) {
  if (width === stride) return png(pixels, width, height, 1);
  const trimmed = Buffer.alloc(width * height);
  for (let y = 0; y < height; y++) pixels.copy(trimmed, y * width, y * stride, y * stride + width);
  return png(trimmed, width, height, 1);
}

/** De scanner stuurt per lijn eerst al het rood, dan groen, dan blauw. */
export function rgbPng(bands: Buffer, stride: number, height: number, width = stride) {
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0, out = 0; y < height; y++) {
    const line = y * stride * 3;
    for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) pixels[out++] = bands[line + c * stride + x]!;
  }
  return png(pixels, width, height, 3);
}

/** De gegevens uit een png van hierboven; een pdf kan die letterlijk overnemen. */
export function pngData(file: Buffer) {
  const length = file.readUInt32BE(33);
  return { data: file.subarray(41, 41 + length), channels: file[25] === 2 ? 3 : 1 };
}

interface Component {
  /** Blokjes van 8 op 8 per groep. */
  blocks: number;
  dc: Huffman;
  ac: Huffman;
}

interface Huffman {
  /** Per 16 bits: lengte van de code × 256 + symbool; 0 = bestaat niet. */
  decode: Uint16Array;
  /** Per symbool: lengte × 65536 + code; 0 = bestaat niet. */
  encode: Uint32Array;
}

interface Jpeg {
  width: number;
  height: number;
  channels: number;
  head: Buffer;
  /** Plaats van de hoogte, en van het herstart-interval (of -1), in de kop. */
  heightAt: number;
  intervalAt: number;
  interval: number;
  /** Hoogte van één groep blokjes, en hoeveel groepen het beeld telt. */
  groupHeight: number;
  groups: number;
  /** Alles wat bepaalt hoe het beeld geperst is. */
  tables: Buffer;
  components: Component[];
  data: Buffer;
}

function huffman(counts: Buffer, symbols: Buffer): Huffman | null {
  const decode = new Uint16Array(65536);
  const encode = new Uint32Array(256);
  let code = 0;
  let n = 0;
  for (let length = 1; length <= 16; length++, code <<= 1) {
    for (let i = 0; i < counts[length - 1]!; i++, code++, n++) {
      const symbol = symbols[n];
      if (symbol === undefined || code >= 1 << length) return null;
      decode.fill(length * 256 + symbol, code << (16 - length), (code + 1) << (16 - length));
      encode[symbol] = length * 65536 + code;
    }
  }
  return { decode, encode };
}

/** Leest de kop van een gewone (baseline) JPEG. Null als het bestand niet klopt. */
export function readJpeg(b: Buffer): Jpeg | null {
  try {
    if (b.readUInt16BE(0) !== 0xffd8) return null;
    const tables: Buffer[] = [];
    const huffmans = new Map<number, Huffman>();
    let frame: { at: number; ids: Map<number, number> } | null = null;
    let intervalAt = -1;
    for (let i = 2; ; ) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1]!;
      const next = i + 2 + b.readUInt16BE(i + 2);
      if (next > b.length) return null;
      if (marker === 0xdb || marker === 0xc4) tables.push(b.subarray(i, next));
      if (marker === 0xdd) intervalAt = i + 4;
      if (marker === 0xc4) {
        for (let k = i + 4; k < next; ) {
          const counts = b.subarray(k + 1, k + 17);
          const total = counts.reduce((x, y) => x + y, 0);
          const table = huffman(counts, b.subarray(k + 17, Math.min(next, k + 17 + total)));
          if (!table) return null;
          huffmans.set(b[k]!, table);
          k += 17 + total;
        }
      }
      if (marker === 0xc0) {
        const ids = new Map<number, number>();
        for (let c = 0; c < b[i + 9]!; c++) ids.set(b[i + 10 + c * 3]!, b[i + 11 + c * 3]!);
        tables.push(b.subarray(i + 9, next));
        frame = { at: i, ids };
      }
      if (marker === 0xda) {
        if (!frame || b[i + 4] !== frame.ids.size) return null;
        const channels = frame.ids.size;
        const height = b.readUInt16BE(frame.at + 5);
        const width = b.readUInt16BE(frame.at + 7);
        const components: Component[] = [];
        for (let c = 0; c < channels; c++) {
          const sampling = frame.ids.get(b[i + 5 + c * 2]!);
          const use = b[i + 6 + c * 2]!;
          const dc = huffmans.get(use >> 4);
          const ac = huffmans.get(0x10 | (use & 15));
          if (!sampling || !dc || !ac) return null;
          components.push({ blocks: channels === 1 ? 1 : (sampling >> 4) * (sampling & 15), dc, ac });
        }
        const samplings = [...frame.ids.values()];
        const groupWidth = channels === 1 ? 8 : 8 * Math.max(...samplings.map((s) => s >> 4));
        const groupHeight = channels === 1 ? 8 : 8 * Math.max(...samplings.map((s) => s & 15));
        if (!width || !height) return null;
        // De beeldgegevens lopen tot het eerste merkteken dat geen herstart is.
        let end = next;
        while (end + 1 < b.length && !(b[end] === 0xff && b[end + 1] !== 0 && !(b[end + 1]! >= 0xd0 && b[end + 1]! <= 0xd7))) end++;
        tables.push(b.subarray(i, next));
        return {
          width, height, channels, head: b.subarray(0, next), heightAt: frame.at + 5, intervalAt, interval: intervalAt < 0 ? 0 : b.readUInt16BE(intervalAt),
          groupHeight, groups: Math.ceil(width / groupWidth) * Math.ceil(height / groupHeight), tables: Buffer.concat(tables), components, data: b.subarray(next, end),
        };
      }
      i = next;
    }
  } catch {
    // Buiten het bestand gelezen: afgebroken of kapot.
    return null;
  }
}

/** Leest bits uit de beeldgegevens; een 0 na ff hoort er niet bij. */
class BitReader {
  private at = 0;
  private bits = 0;
  private count = 0;
  constructor(private readonly data: Buffer) {}

  /** De volgende `n` bits (hooguit 16), zonder ze weg te nemen. Voorbij het einde volgen enen. */
  peek(n: number) {
    while (this.count < n) {
      let byte = this.data[this.at] ?? 0xff;
      if (byte === 0xff) {
        if (this.data[this.at + 1] === 0) this.at += 2;
        else byte = 0xff;
      } else this.at++;
      this.bits = ((this.bits & 0xffff) << 8) | byte;
      this.count += 8;
    }
    return (this.bits >>> (this.count - n)) & ((1 << n) - 1);
  }
  skip(n: number) {
    this.count -= n;
  }
  take(n: number) {
    if (!n) return 0;
    const v = this.peek(n);
    this.count -= n;
    return v;
  }
  /** Naar het volgende herstartpunt. */
  restart() {
    this.bits = this.count = 0;
    while (this.at + 1 < this.data.length && !(this.data[this.at] === 0xff && this.data[this.at + 1] !== 0)) this.at++;
    this.at += 2;
  }
}

class BitWriter {
  private size = 0;
  private bits = 0;
  private count = 0;
  constructor(private out: Buffer) {}

  put(value: number, n: number) {
    if (this.size + 8 > this.out.length) this.out = Buffer.concat([this.out, Buffer.alloc(this.out.length)]);
    this.bits = ((this.bits & 0xff) << n) | value;
    this.count += n;
    while (this.count >= 8) {
      const byte = (this.bits >>> (this.count - 8)) & 0xff;
      this.out[this.size++] = byte;
      if (byte === 0xff) this.out[this.size++] = 0;
      this.count -= 8;
    }
  }
  end() {
    if (this.count) this.put((1 << (8 - this.count)) - 1, 8 - this.count);
    return this.out.subarray(0, this.size);
  }
}

/**
 * Scanners sturen een bladzijde soms als losse JPEG-stroken. Die komen hier onder elkaar. Het beeld wordt
 * niet opnieuw geperst: we zetten de blokjes letterlijk over en rekenen enkel de overgang tussen twee
 * blokjes om. Null als de stroken niet bij elkaar passen of beschadigd zijn.
 */
export async function joinJpeg(files: Buffer[]): Promise<{ data: Buffer; width: number; height: number; channels: number } | null> {
  const strips = files.map(readJpeg);
  const first = strips[0];
  if (!first) return null;
  const { width, channels } = first;
  let height = 0;
  for (const [n, s] of strips.entries()) {
    if (!s || s.width !== width || !s.tables.equals(first.tables) || (n < strips.length - 1 && s.height % s.groupHeight)) return null;
    height += s.height;
  }
  if (height > 65535) return null;
  const end = Buffer.from([0xff, 0xd9]);
  if (strips.length === 1) return { data: Buffer.concat([first.head, first.data, end]), width, height, channels };

  const out = new BitWriter(Buffer.alloc(strips.reduce((n, s) => n + s!.data.length, 4096)));
  const written = new Int32Array(channels);
  for (const s of strips as Jpeg[]) {
    const input = new BitReader(s.data);
    const level = new Int32Array(channels);
    for (let group = 0; group < s.groups; group++) {
      if (s.interval && group && group % s.interval === 0) {
        input.restart();
        level.fill(0);
      }
      for (let c = 0; c < channels; c++) {
        const { blocks, dc, ac } = s.components[c]!;
        for (let b = 0; b < blocks; b++) {
          // Helderheid van het blokje: bewaard als verschil met het vorige.
          const code = dc.decode[input.peek(16)]!;
          const n = code & 255;
          if (!code || n > 11) return null;
          input.skip(code >> 8);
          const raw = input.take(n);
          level[c]! += n && raw < 1 << (n - 1) ? raw - (1 << n) + 1 : raw;
          const diff = level[c]! - written[c]!;
          written[c] = level[c]!;
          const size = 32 - Math.clz32(Math.abs(diff));
          const to = dc.encode[size]!;
          if (!to) return null;
          out.put(to & 0xffff, to >>> 16);
          if (size) out.put(diff < 0 ? diff + (1 << size) - 1 : diff, size);
          // De details: letterlijk overnemen.
          for (let k = 1; k < 64; k++) {
            const detail = ac.decode[input.peek(16)]!;
            if (!detail) return null;
            const length = detail >> 8;
            out.put(input.take(length), length);
            const bits = detail & 15;
            const zeros = (detail >> 4) & 15;
            if (!bits && zeros !== 15) break;
            if (bits) out.put(input.take(bits), bits);
            k += zeros;
          }
        }
      }
    }
    // Een blad op 600 dpi duurt even; laat de rest van de agent ertussen.
    await new Promise((r) => setImmediate(r));
  }
  const head = Buffer.from(first.head);
  head.writeUInt16BE(height, first.heightAt);
  if (first.intervalAt >= 0) head.writeUInt16BE(0, first.intervalAt);
  return { data: Buffer.concat([head, out.end(), end]), width, height, channels };
}
