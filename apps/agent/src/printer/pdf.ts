/** Maakt een eenvoudige pdf van regels tekst: voor de testpagina en de demo. */

const esc = (s: string) =>
  [...s.normalize('NFC')]
    .map((c) => (c === '\u20ac' ? '\\200' : c.codePointAt(0)! > 255 ? '?' : c))
    .join('')
    .replace(/(?<!\\200)[()]|\\(?!200)/g, (c) => `\\${c}`);

const PER_PAGE = 46;

export function textPdf(title: string, lines: string[]): Buffer {
  const wrapped = lines.flatMap((l) => l.match(/.{1,88}(?:\s|$)|.{1,88}/g) ?? ['']);
  const pages: string[][] = [];
  for (let i = 0; i < Math.max(wrapped.length, 1); i += PER_PAGE) pages.push(wrapped.slice(i, i + PER_PAGE));

  const objects: string[] = [];
  const add = (body: string) => objects.push(body);
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] >>`);
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  pages.forEach((page, i) => {
    const text = [`BT /F2 18 Tf 56 780 Td (${esc(title)}) Tj ET`, 'BT /F1 11 Tf 56 748 Td 15 TL', ...page.map((l) => `(${esc(l.trimEnd())}) Tj T*`), 'ET', `BT /F1 9 Tf 500 30 Td (${i + 1} / ${pages.length}) Tj ET`].join('\n');
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
    add(`<< /Length ${Buffer.byteLength(text, 'latin1')} >>\nstream\n${text}\nendstream`);
  });

  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** Telt bladzijden in eenvoudige pdf's (zonder samengeperste structuur); null als het niet zeker is. */
export function countPdfPages(data: Buffer): number | null {
  const n = data.toString('latin1').match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0;
  return n || null;
}

export const testPage = (printer: string) =>
  textPdf('RawendOS-testpagina', [
    `Printer: ${printer}`,
    `Gedrukt op: ${new Date().toLocaleString('nl-BE')}`,
    '',
    'Kan je dit lezen? Dan werkt je printer.',
    '',
    'Letters:  abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    'Cijfers:  0123456789   Accenten: é è ë ê ç à ù ï ö ü €',
    'Leestekens: . , ; : ! ? ( ) / & % + - = @ #',
  ]);

/** Zet gescande bladen in een pdf op ware grootte, zonder ze opnieuw te persen. Minstens A4. */
export function imagePdf(pages: { type: 'jpeg' | 'png'; data: Buffer; width: number; height: number; channels: number; dpi: number }[]): Buffer {
  const out: Buffer[] = [];
  const offsets: number[] = [];
  let at = 0;
  const push = (...parts: (string | Buffer)[]) => {
    for (const p of parts) {
      const b = typeof p === 'string' ? Buffer.from(p, 'latin1') : p;
      out.push(b);
      at += b.length;
    }
  };
  const object = (dict: string, stream?: Buffer) => {
    offsets.push(at);
    push(`${offsets.length} 0 obj\n`);
    if (stream) push(`<< ${dict} /Length ${stream.length} >>\nstream\n`, stream, '\nendstream');
    else push(`<< ${dict} >>`);
    push('\nendobj\n');
  };
  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  object('/Type /Catalog /Pages 2 0 R');
  object(`/Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]`);
  pages.forEach((p, i) => {
    const size = [p.width, p.height].map((n) => (n / p.dpi) * 72) as [number, number];
    // De scanner laat soms een paar millimeter vallen; het blad zelf blijft A4.
    const sheet = { width: 595.28, height: Math.max(841.89, size[1]) };
    const filter = p.type === 'jpeg' ? '/Filter /DCTDecode' : `/Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${p.channels} /BitsPerComponent 8 /Columns ${p.width} >>`;
    const n = 3 + i * 3;
    object(`/Type /Page /Parent 2 0 R /MediaBox [0 0 ${sheet.width} ${sheet.height.toFixed(2)}] /Resources << /XObject << /Im ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R`);
    object(`/Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace ${p.channels === 3 ? '/DeviceRGB' : '/DeviceGray'} /BitsPerComponent 8 ${filter}`, p.data);
    object('', Buffer.from(`q ${size[0].toFixed(2)} 0 0 ${size[1].toFixed(2)} 0 ${(sheet.height - size[1]).toFixed(2)} cm /Im Do Q`));
  });
  const xref = at;
  push(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(out);
}
