import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Sommige printers sturen bij hun gegevens een waarde die niet mag, bv. "MoreInfo" als webadres.
 * CUPS weigert dan de hele printer. Tijdens het toevoegen zit RawendOS er daarom even tussen en
 * laat enkel het foute gegeven weg. CUPS blijft zelf alles controleren; daarna praat het weer
 * rechtstreeks met de printer.
 */

const QUEUE_PATH = '/ipp/print';
const MAX_BODY = 8 * 1024 * 1024;
const MAX_DROPPED = 20;

interface Part {
  /** Naam van het gegeven, of null voor een scheiding tussen groepen. */
  name: string | null;
  /** Namen binnen een verzameling (bv. media-col); CUPS noemt bij een fout soms enkel die. */
  members: string[];
  start: number;
  end: number;
}

/** Deelt een IPP-bericht op in gegevens (RFC 8010). Null als het bericht niet klopt. */
function parts(message: Buffer): Part[] | null {
  const out: Part[] = [];
  let i = 8; // versie, status en volgnummer
  while (i < message.length) {
    const start = i;
    const tag = message[i++]!;
    if (tag < 0x10) {
      // 0x03 is het einde; wat daarna komt hoort bij het document.
      out.push({ name: null, members: [], start, end: tag === 0x03 ? message.length : i });
      if (tag === 0x03) return out;
      continue;
    }
    if (i + 2 > message.length) return null;
    const nameEnd = i + 2 + message.readUInt16BE(i);
    if (nameEnd + 2 > message.length) return null;
    const name = message.toString('latin1', i + 2, nameEnd);
    const end = nameEnd + 2 + message.readUInt16BE(nameEnd);
    if (end > message.length) return null;
    // Zonder naam is het een volgende waarde van hetzelfde gegeven.
    if (name) out.push({ name, members: [], start, end });
    const current = out.at(-1);
    if (!current?.name) return null;
    current.end = end;
    if (tag === 0x4a) current.members.push(message.toString('latin1', nameEnd + 2, end));
    i = end;
  }
  return null;
}

/** Laat de genoemde gegevens weg uit een IPP-antwoord. De rest blijft letterlijk staan. */
export function dropAttributes(message: Buffer, drop: ReadonlySet<string>): Buffer {
  const list = parts(message);
  if (!list) return message;
  const keep = list.filter((p) => !p.name || !(drop.has(p.name) || p.members.some((m) => drop.has(m))));
  return Buffer.concat([message.subarray(0, 8), ...keep.map((p) => message.subarray(p.start, p.end))]);
}

/** De ruwe tekst van één gegeven met al zijn waarden; leeg als de printer het niet noemt. */
function textOf(message: Buffer, name: string) {
  const p = parts(message)?.find((x) => x.name === name);
  return p ? message.toString('latin1', p.start, p.end) : '';
}

/** Eén gegeven van het soort tekst (0x45 = uri, 0x47 = tekenset …). */
function attribute(tag: number, name: string, value: string) {
  const b = Buffer.alloc(5 + name.length + value.length);
  b[0] = tag;
  b.writeUInt16BE(name.length, 1);
  b.write(name, 3, 'latin1');
  b.writeUInt16BE(value.length, 3 + name.length);
  b.write(value, 5 + name.length, 'latin1');
  return b;
}

/** Zet het echte adres van de printer in de vraag van CUPS; die kent enkel ons tijdelijke adres. */
export function withPrinterUri(message: Buffer, uri: string): Buffer {
  const list = parts(message);
  if (!list) return message;
  return Buffer.concat([message.subarray(0, 8), ...list.map((p) => (p.name === 'printer-uri' ? attribute(0x45, 'printer-uri', uri) : message.subarray(p.start, p.end)))]);
}

async function collect(stream: AsyncIterable<Buffer>) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of stream) {
    size += c.length;
    if (size > MAX_BODY) throw new Error('te groot');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

const forward = (host: string, port: number, body: Buffer) =>
  new Promise<{ status: number; body: Buffer }>((done, fail) => {
    const req = request({ host, port, path: QUEUE_PATH, method: 'POST', timeout: 20_000, headers: { 'Content-Type': 'application/ipp', 'Content-Length': body.length } }, (res) => {
      collect(res).then((b) => done({ status: res.statusCode ?? 502, body: b }), fail);
    });
    req.on('timeout', () => req.destroy(new Error('geen antwoord')));
    req.on('error', fail);
    req.end(body);
  });

type Lpadmin = (args: string[]) => Promise<unknown>;
const ippUri = (host: string, port: number) => `ipp://${host}${port === 631 ? '' : `:${port}`}${QUEUE_PATH}`;

/** De naam uit "Printer returned invalid data: "printer-more-info": Bad URI value …". */
export const invalidAttribute = (error: unknown) => /invalid data: "([^"]+)"/i.exec((error as { stderr?: string }).stderr ?? '')?.[1] ?? null;

/**
 * Oudere laserprinters kennen geen AirPrint, maar wel PostScript of PCL. Daarvoor heeft CUPS een gewoon
 * stuurprogramma. Geeft de opties voor lpadmin, of null als de printer geen van beide kent.
 */
async function classicDriver(host: string, port: number) {
  // IPP 1.1, want dat verstaan ook oude printers.
  const ask = Buffer.concat([
    Buffer.from([1, 1, 0, 0x0b, 0, 0, 0, 1, 0x01]),
    attribute(0x47, 'attributes-charset', 'utf-8'),
    attribute(0x48, 'attributes-natural-language', 'en'),
    attribute(0x45, 'printer-uri', `ipp://${host}${QUEUE_PATH}`),
    Buffer.from([0x03]),
  ]);
  const { body } = await forward(host, port, ask);
  const formats = textOf(body, 'document-format-supported');
  const model = /application\/postscript/i.test(formats) ? 'generic' : /hp-?pcl|application\/pcl/i.test(formats) ? 'generpcl' : null;
  if (!model) return null;
  return ['-m', `drv:///sample.drv/${model}.ppd`, '-o', 'PageSize=A4', '-o', `Option1=${textOf(body, 'sides-supported').includes('two-sided') ? 'True' : 'False'}`];
}

/**
 * Voegt de printer toe: eerst zonder stuurprogramma (AirPrint), en kan dat niet, met het gewone
 * stuurprogramma voor PostScript of PCL. `raw` is het adres voor rechtstreeks afdrukken, als dat openstaat.
 */
export async function addPrinter(lpadmin: Lpadmin, queue: string, host: string, { port = 631, raw = null as string | null } = {}) {
  try {
    await addDriverless(lpadmin, queue, host, port);
  } catch (e) {
    const driver = await classicDriver(host, port).catch(() => null);
    if (!driver) throw e;
    await lpadmin(['-p', queue, '-E', '-v', raw ?? ippUri(host, port), ...driver]);
  }
}

/**
 * Voegt de printer toe met `lpadmin -m everywhere`. Weigert CUPS een gegeven, dan gaat het opnieuw
 * zonder dat gegeven, tot het lukt of er een andere fout komt.
 */
async function addDriverless(lpadmin: Lpadmin, queue: string, host: string, port: number) {
  const uri = ippUri(host, port);
  const add = (from: string) => lpadmin(['-p', queue, '-E', '-v', from, '-m', 'everywhere']);
  const drop = new Set<string>();
  try {
    await add(uri);
    return;
  } catch (e) {
    const bad = invalidAttribute(e);
    if (!bad) throw e;
    drop.add(bad);
  }

  const server = createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== QUEUE_PATH) return void res.writeHead(404).end();
    collect(req)
      .then((body) => forward(host, port, withPrinterUri(body, uri)))
      .then((answer) => {
        const body = answer.status === 200 ? dropAttributes(answer.body, drop) : answer.body;
        res.writeHead(answer.status, { 'Content-Type': 'application/ipp', 'Content-Length': body.length }).end(body);
      })
      .catch(() => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
  });
  await new Promise<void>((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done));
  try {
    const local = `ipp://127.0.0.1:${(server.address() as AddressInfo).port}${QUEUE_PATH}`;
    for (;;) {
      try {
        await add(local);
        break;
      } catch (e) {
        const bad = invalidAttribute(e);
        if (!bad || drop.has(bad) || drop.size >= MAX_DROPPED) throw e;
        drop.add(bad);
      }
    }
    // De instellingen staan er; vanaf nu weer rechtstreeks naar de printer.
    await lpadmin(['-p', queue, '-v', uri]);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
