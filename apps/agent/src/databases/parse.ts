/** Leest de uitvoer van psql en mysql. */

/** Zo schrijft psql een lege waarde (NULL), om ze te onderscheiden van lege tekst. */
export const PG_NULL = '\u2400';

/** CSV zoals psql --csv: komma's, dubbele aanhalingstekens, regels binnen een cel mogen. Stopt na `maxRows` (zonder kop). */
export function parseCsv(text: string, maxRows: number): { columns: string[]; rows: (string | null)[][]; truncated: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let truncated = false;
  const endRow = () => {
    row.push(cell);
    rows.push(row);
    row = [];
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      endRow();
      if (rows.length > maxRows + 1) {
        truncated = true;
        break;
      }
    } else if (c !== '\r') cell += c;
  }
  if (!truncated && (cell || row.length)) endRow();
  const [columns = [], ...data] = rows;
  return { columns, rows: data.slice(0, maxRows).map((r) => r.map((v) => (v === PG_NULL ? null : v))), truncated };
}

/** mysql --batch: tabs tussen de kolommen, met \t \n \\ \0 als ontsnapping en NULL als woord. */
export function parseTsv(text: string, maxRows: number): { columns: string[]; rows: (string | null)[][]; truncated: boolean } {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const unescape = (v: string) => v.replace(/\\([tn0\\])/g, (_, c: string) => (c === 't' ? '\t' : c === 'n' ? '\n' : c === '0' ? '\0' : '\\'));
  const [head = '', ...data] = lines;
  return { columns: head ? head.split('\t').map(unescape) : [], rows: data.slice(0, maxRows).map((l) => l.split('\t').map((v) => (v === 'NULL' ? null : unescape(v)))), truncated: data.length > maxRows };
}

export const envOf = (json: string): Record<string, string> => Object.fromEntries((JSON.parse(json) as string[] | null ?? []).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));

/** Herkent een database aan de naam van het image. */
export function engineOfImage(image: string): 'postgres' | 'mysql' | null {
  const name = image.toLowerCase().split('@')[0]!.replace(/:[^/:]*$/, '');
  if (/(^|\/)(postgres|postgresql|postgis|timescaledb|pgvector)$/.test(name)) return 'postgres';
  if (/(^|\/)(mysql|mysql-server|mariadb)$/.test(name)) return 'mysql';
  return null;
}
