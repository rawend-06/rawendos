/**
 * Net genoeg XML voor CalDAV. Geen DTD's of eigen entiteiten: die slaan we over, zodat een
 * kwaadwillig bestand niets kan uitrollen of ophalen.
 */
export interface XmlNode {
  /** "{naamruimte}naam" */
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|lt|gt|amp|quot|apos);/gi, (_, e: string) => {
    if (e[0] === '#') {
      const code = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e.toLowerCase()]!;
  });

export const escapeXml = (s: string) =>
  s
    // Tekens die in XML niet mogen (bv. uit een geplakte tekst).
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Leest attributen teken per teken; een regex met herhalingen in herhalingen kan hier vastlopen. */
function readTag(source: string, from: number): { name: string; attrs: [string, string][]; selfClosing: boolean; end: number } | null {
  const space = /\s/;
  let i = from;
  const word = () => {
    const start = i;
    while (i < source.length && !space.test(source[i]!) && !'/>=<'.includes(source[i]!)) i++;
    return source.slice(start, i);
  };
  const skip = () => {
    while (i < source.length && space.test(source[i]!)) i++;
  };
  const name = word();
  const attrs: [string, string][] = [];
  while (i < source.length) {
    skip();
    if (source[i] === '>') return { name, attrs, selfClosing: false, end: i + 1 };
    if (source[i] === '/') return source[i + 1] === '>' ? { name, attrs, selfClosing: true, end: i + 2 } : null;
    const key = word();
    skip();
    if (!key || source[i] !== '=') return null;
    i++;
    skip();
    const quote = source[i];
    if (quote !== '"' && quote !== "'") return null;
    const close = source.indexOf(quote, i + 1);
    if (close < 0) return null;
    attrs.push([key, decode(source.slice(i + 1, close))]);
    i = close + 1;
  }
  return null;
}

/** Geeft null als het geen nette XML is. */
export function parseXml(source: string): XmlNode | null {
  let root: XmlNode | null = null;
  const stack: { node: XmlNode; raw: string; ns: Record<string, string> }[] = [];
  let i = 0;
  while (i < source.length) {
    const open = source.indexOf('<', i);
    const top = stack.at(-1);
    if (open < 0) break;
    if (top && open > i) top.node.text += decode(source.slice(i, open));
    const jump = (start: string, end: string) => {
      if (!source.startsWith(start, open)) return -1;
      const at = source.indexOf(end, open + start.length);
      return at < 0 ? source.length : at + end.length;
    };
    const cdata = jump('<![CDATA[', ']]>');
    if (cdata >= 0) {
      if (top) top.node.text += source.slice(open + 9, cdata - 3);
      i = cdata;
      continue;
    }
    const skipped = Math.max(jump('<!--', '-->'), jump('<?', '?>'));
    if (skipped >= 0) {
      i = skipped;
      continue;
    }
    if (source[open + 1] === '!') return null;
    if (source[open + 1] === '/') {
      const end = source.indexOf('>', open);
      if (end < 0 || stack.pop()?.raw !== source.slice(open + 2, end).trim()) return null;
      i = end + 1;
      continue;
    }
    const found = readTag(source, open + 1);
    if (!found?.name) return null;
    const ns = { ...(top?.ns ?? {}) };
    const attrs: Record<string, string> = {};
    for (const [key, value] of found.attrs) {
      if (key === 'xmlns') ns[''] = value;
      else if (key.startsWith('xmlns:')) ns[key.slice(6)] = value;
      else attrs[key] = value;
    }
    const colon = found.name.indexOf(':');
    const prefix = colon < 0 ? '' : found.name.slice(0, colon);
    const node: XmlNode = { name: `{${ns[prefix] ?? ''}}${found.name.slice(colon + 1)}`, attrs, children: [], text: '' };
    if (top) top.node.children.push(node);
    else if (root) return null;
    else root = node;
    if (!found.selfClosing) stack.push({ node, raw: found.name, ns });
    if (stack.length > 40) return null;
    i = found.end;
  }
  return stack.length ? null : root;
}

export const child = (node: XmlNode | null | undefined, name: string) => node?.children.find((c) => c.name === name);
