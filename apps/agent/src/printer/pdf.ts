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
