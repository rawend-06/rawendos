import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addPrinter, dropAttributes, withPrinterUri } from '../src/printer/ipp-filter';

// ---------------------------------------------------------------- kleine IPP-schrijver

const attr = (tag: number, name: string, value: string | Buffer) => {
  const v = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const head = Buffer.alloc(3);
  head[0] = tag;
  head.writeUInt16BE(name.length, 1);
  const len = Buffer.alloc(2);
  len.writeUInt16BE(v.length);
  return Buffer.concat([head, Buffer.from(name), len, v]);
};
const message = (...attrs: Buffer[]) => Buffer.concat([Buffer.from([2, 0, 0, 0, 0, 0, 0, 1, 0x04]), ...attrs, Buffer.from([0x03])]);
const good = [attr(0x42, 'printer-name', 'Laser'), attr(0x44, 'sides-supported', 'one-sided'), attr(0x44, '', 'two-sided-long-edge')];
const moreInfo = attr(0x45, 'printer-more-info', 'MoreInfo');
/** Een verzameling met een fout lid: CUPS noemt dan de naam van dat lid. */
const collection = [attr(0x34, 'media-col-default', ''), attr(0x4a, '', 'media-info'), attr(0x41, '', 'x'), attr(0x37, '', '')];

describe('gegevens uit een IPP-antwoord halen', () => {
  it('laat enkel het genoemde gegeven weg, met al zijn waarden', () => {
    expect(dropAttributes(message(good[0]!, moreInfo, good[1]!, good[2]!), new Set(['printer-more-info']))).toEqual(message(...good));
    expect(dropAttributes(message(...good), new Set(['sides-supported']))).toEqual(message(good[0]!));
    expect(dropAttributes(message(...collection, ...good), new Set(['media-info']))).toEqual(message(...good));
    expect(dropAttributes(message(...good), new Set())).toEqual(message(...good));
  });

  it('blijft van een kapot bericht af', () => {
    for (const bad of [Buffer.alloc(0), Buffer.from([2, 0, 0, 0]), message(...good).subarray(0, 30), Buffer.from([2, 0, 0, 0, 0, 0, 0, 1, 0x42, 0xff, 0xff, 1])]) {
      expect(dropAttributes(bad, new Set(['printer-name']))).toEqual(bad);
      expect(withPrinterUri(bad, 'ipp://x/')).toEqual(bad);
    }
  });
});

// ---------------------------------------------------------------- toevoegen

let printer: Server;
let port: number;
let answer: Buffer[];
let asked: string[];
let calls: string[][];

beforeEach(async () => {
  answer = [...good, moreInfo];
  asked = [];
  calls = [];
  printer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      asked.push(Buffer.concat(chunks).toString('latin1'));
      res.writeHead(200, { 'Content-Type': 'application/ipp' }).end(message(...answer));
    });
  });
  await new Promise<void>((r) => printer.listen(0, '127.0.0.1', r));
  port = (printer.address() as AddressInfo).port;
});
afterEach(() => new Promise((r) => printer.close(r)));

/** Doet wat lpadmin doet: gegevens opvragen, ze controleren en bij een fout weigeren. */
const lpadmin = (bad: Record<string, string>) => async (args: string[]) => {
  calls.push(args);
  if (!args.includes('everywhere')) return;
  const uri = args[args.indexOf('-v') + 1]!;
  const body = await new Promise<string>((done, fail) => {
    const req = request(uri.replace('ipp:', 'http:'), { method: 'POST', agent: false, headers: { 'Content-Type': 'application/ipp', Expect: '100-continue' } }, (res) => {
      let text = '';
      res.setEncoding('latin1').on('data', (c: string) => (text += c)).on('end', () => done(text));
    });
    req.on('error', fail);
    req.on('continue', () => req.end(message(attr(0x45, 'printer-uri', uri))));
    req.flushHeaders();
  });
  for (const [value, name] of Object.entries(bad)) {
    if (body.includes(value)) throw Object.assign(new Error('lpadmin'), { stderr: `lpadmin: Printer returned invalid data: "${name}": Bad value "${value}" - Bad scheme in URI (RFC 8011 section 5.1.6).\n` });
  }
};

describe('printer toevoegen', () => {
  it('werkt gewoon rechtstreeks als de gegevens kloppen', async () => {
    answer = good;
    await addPrinter(lpadmin({ MoreInfo: 'printer-more-info' }), 'RawendOS', '127.0.0.1', { port });
    expect(calls).toEqual([['-p', 'RawendOS', '-E', '-v', `ipp://127.0.0.1:${port}/ipp/print`, '-m', 'everywhere']]);
  });

  it('laat foute gegevens weg en verbindt daarna rechtstreeks met de printer', async () => {
    answer = [...good, moreInfo, ...collection];
    await addPrinter(lpadmin({ MoreInfo: 'printer-more-info', 'media-info': 'media-info' }), 'RawendOS', '127.0.0.1', { port });
    const real = `ipp://127.0.0.1:${port}/ipp/print`;
    expect(calls).toHaveLength(4);
    expect(calls[2]![4]).not.toBe(real);
    expect(calls.at(-1)).toEqual(['-p', 'RawendOS', '-v', real]);
    // De printer krijgt zijn eigen adres te zien, niet dat van ons.
    expect(asked.every((a) => a.includes(real))).toBe(true);
  });

  it('kiest PostScript of PCL voor een oudere printer zonder AirPrint', async () => {
    const refuse = async (args: string[]) => {
      calls.push(args);
      if (args.includes('everywhere')) throw Object.assign(new Error('x'), { stderr: 'lpadmin: Unable to create PPD: Printer does not support required IPP attributes or document formats.' });
    };
    const formats = (...list: string[]) => list.map((v, i) => attr(0x49, i ? '' : 'document-format-supported', v));
    // Zo antwoordt een Xerox WorkCentre 3325.
    answer = [...good, moreInfo, ...formats('application/octet-stream', 'application/postscript', 'application/vnd.hp-PCL')];
    await addPrinter(refuse, 'RawendOS', '127.0.0.1', { port, raw: 'socket://127.0.0.1:9100' });
    expect(calls.at(-1)).toEqual(['-p', 'RawendOS', '-E', '-v', 'socket://127.0.0.1:9100', '-m', 'drv:///sample.drv/generic.ppd', '-o', 'PageSize=A4', '-o', 'Option1=True']);

    answer = [good[0]!, ...formats('application/vnd.hp-PCL')];
    await addPrinter(refuse, 'RawendOS', '127.0.0.1', { port });
    expect(calls.at(-1)).toEqual(['-p', 'RawendOS', '-E', '-v', `ipp://127.0.0.1:${port}/ipp/print`, '-m', 'drv:///sample.drv/generpcl.ppd', '-o', 'PageSize=A4', '-o', 'Option1=False']);

    answer = [good[0]!, ...formats('application/octet-stream')];
    await expect(addPrinter(refuse, 'RawendOS', '127.0.0.1', { port })).rejects.toMatchObject({ stderr: expect.stringContaining('Unable to create PPD') });
  });

  it('geeft andere fouten door en blijft niet proberen', async () => {
    const denied = Object.assign(new Error('x'), { stderr: 'lpadmin: Forbidden' });
    await expect(addPrinter(async () => Promise.reject(denied), 'RawendOS', '127.0.0.1', { port })).rejects.toBe(denied);
    // Een fout die blijft, ook zonder dat gegeven.
    await expect(addPrinter(lpadmin({ Laser: 'iets-anders' }), 'RawendOS', '127.0.0.1', { port })).rejects.toMatchObject({ stderr: expect.stringContaining('iets-anders') });
    expect(calls).toHaveLength(2);
  });
});
