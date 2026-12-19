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

/** Zet het echte adres van de printer in de vraag van CUPS; die kent enkel ons tijdelijke adres. */
export function withPrinterUri(message: Buffer, uri: string): Buffer {
  const list = parts(message);
  if (!list) return message;
  const attribute = (name: string, value: string) => {
    const b = Buffer.alloc(5 + name.length + value.length);
    b[0] = 0x45; // uri
    b.writeUInt16BE(name.length, 1);
    b.write(name, 3, 'latin1');
    b.writeUInt16BE(value.length, 3 + name.length);
    b.write(value, 5 + name.length, 'latin1');
    return b;
  };
  return Buffer.concat([message.subarray(0, 8), ...list.map((p) => (p.name === 'printer-uri' ? attribute('printer-uri', uri) : message.subarray(p.start, p.end)))]);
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

/** De naam uit "Printer returned invalid data: "printer-more-info": Bad URI value …". */
export const invalidAttribute = (error: unknown) => /invalid data: "([^"]+)"/i.exec((error as { stderr?: string }).stderr ?? '')?.[1] ?? null;

/**
 * Voegt de printer toe met `lpadmin -m everywhere`. Weigert CUPS een gegeven, dan gaat het opnieuw
 * zonder dat gegeven, tot het lukt of er een andere fout komt.
 */
export async function addPrinter(lpadmin: (args: string[]) => Promise<unknown>, queue: string, host: string, port = 631) {
  const uri = `ipp://${host}${port === 631 ? '' : `:${port}`}${QUEUE_PATH}`;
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
