import type { KnownPrinter, PrinterAlert, PrinterState, PrintJobState, PrintOptions, Supply, SupplyKind } from '@rawendos/shared';

/** Leest de uitvoer van CUPS (lpstat, lpoptions, ipptool). Zuivere functies, getest met echte voorbeelden. */

/** `lpstat -v`: "device for Brother: ipp://192.168.0.50/ipp/print". */
export function parseQueues(devices: string, defaultLine: string): KnownPrinter[] {
  const def = /system default destination:\s*(\S+)/.exec(defaultLine)?.[1];
  return [...devices.matchAll(/^device for ([^:]+):\s*(.+)$/gm)].map((m) => ({ queue: m[1]!, uri: m[2]!.trim(), isDefault: m[1] === def }));
}

/** Adres van de printer uit de uri van CUPS; null bij usb of een onbekende soort. */
export function hostOfUri(uri: string): string | null {
  const m = /^(?:ipps?|https?|socket|lpd):\/\/(?:[^@/]*@)?([^:/?]+)/i.exec(uri);
  return m && !m[1]!.includes('._') && m[1] !== 'localhost' ? m[1]!.toLowerCase() : null;
}

/** `lpstat -p`: "printer Brother is idle. enabled since …" of "… now printing Brother-12." */
export function parseQueueState(text: string): { state: PrinterState; job: string | null } {
  const job = /now printing (\S+?)\.(?:\s|$)/.exec(text)?.[1] ?? null;
  if (/^printer \S+ disabled/m.test(text)) return { state: 'stopped', job };
  if (job) return { state: 'printing', job };
  if (/^printer \S+ is idle/m.test(text)) return { state: 'idle', job: null };
  return { state: 'unknown', job: null };
}

/** Attributen uit `ipptool -tv`: "    marker-levels (1setOf integer) = 80,50". */
export function parseAttributes(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of text.matchAll(/^\s+([a-z][a-z0-9-]*) \([^)]*\) = (.*)$/gm)) if (!out.has(m[1]!)) out.set(m[1]!, m[2]!.trim());
  return out;
}

const colorNames: [RegExp, string, string][] = [
  [/black|\bbk\b|zwart/i, '#1f2937', 'Zwart'],
  [/cyan/i, '#06b6d4', 'Cyaan'],
  [/magenta/i, '#d946ef', 'Magenta'],
  [/yellow|geel/i, '#eab308', 'Geel'],
];
const kindLabel: Record<SupplyKind, string> = { toner: 'Toner', ink: 'Inkt', drum: 'Drum', waste: 'Opvangbak', other: 'Onderdeel' };

function supplyKind(type: string, name: string): SupplyKind {
  const t = `${type} ${name}`.toLowerCase();
  if (/waste/.test(t)) return 'waste';
  if (/opc|drum|photoconductor/.test(t)) return 'drum';
  if (/toner/.test(t)) return 'toner';
  if (/ink/.test(t)) return 'ink';
  return 'other';
}

export function parseSupplies(attrs: Map<string, string>): Supply[] {
  const list = (key: string) => attrs.get(key)?.split(/(?<!\\),/).map((s) => s.trim().replace(/^['"]|['"]$/g, '').replace(/\\(.)/g, '$1')) ?? [];
  const levels = list('marker-levels');
  const types = list('marker-types');
  // Staan er komma's in de namen, dan kloppen de aantallen niet: dan liever de soort dan een foute naam.
  const rawNames = list('marker-names');
  const names = rawNames.length === levels.length ? rawNames : levels.map(() => '');
  const colors = list('marker-colors');
  return levels.map((raw, i) => {
    const kind = supplyKind(types[i] ?? '', names[i]!);
    const known = colorNames.find(([re]) => re.test(names[i]!));
    const hex = /^#[0-9a-f]{6}/i.exec(colors[i] ?? '')?.[0] ?? null;
    const colored = kind === 'toner' || kind === 'ink';
    const level = Number(raw);
    return {
      name: colored && known ? `${kindLabel[kind]} ${known[2].toLowerCase()}` : kind === 'other' && names[i] ? names[i]! : kindLabel[kind],
      kind,
      color: colored ? (known?.[1] ?? hex) : null,
      // -1, -2 en -3 betekenen "weet ik niet".
      level: raw !== '' && Number.isFinite(level) && level >= 0 ? Math.min(100, Math.round(level)) : null,
    };
  });
}

const reasonText: [RegExp, PrinterAlert['level'], string][] = [
  [/^media-empty|^media-needed/, 'error', 'Het papier is op.'],
  [/^media-low/, 'warning', 'Het papier is bijna op.'],
  [/^media-jam/, 'error', 'Er zit papier vast.'],
  [/^(cover|door|interlock)-open/, 'error', 'Er staat een klep open.'],
  [/^toner-empty|^marker-supply-empty/, 'error', 'De toner is op.'],
  [/^toner-low|^marker-supply-low/, 'warning', 'De toner is bijna op.'],
  [/^opc-near-eol/, 'warning', 'De drum is bijna versleten.'],
  [/^opc-life-over/, 'error', 'De drum moet vervangen worden.'],
  [/^marker-waste-(almost-)?full/, 'warning', 'De opvangbak is (bijna) vol.'],
  [/^(offline|shutdown|timed-out|connecting-to-device)/, 'error', 'De printer antwoordt niet. Staat hij aan?'],
  [/^cups-(missing-filter|insecure-filter)/, 'error', 'Er ontbreekt een onderdeel van de printerdienst op de server.'],
  [/^paused|^moving-to-paused/, 'warning', 'De printer staat op pauze.'],
];

/** Redenen zoals "media-empty-error,toner-low-warning" in gewone taal. */
export function parseReasons(value: string | undefined): PrinterAlert[] {
  const out: PrinterAlert[] = [];
  for (const reason of (value ?? '').split(',').map((r) => r.trim())) {
    const hit = reasonText.find(([re]) => re.test(reason));
    if (hit && !out.some((a) => a.text === hit[2])) out.push({ level: hit[1], text: hit[2] });
  }
  return out;
}

export const paperState = (reasons: string | undefined): 'ok' | 'low' | 'empty' | 'unknown' =>
  reasons === undefined ? 'unknown' : /media-(empty|needed)/.test(reasons) ? 'empty' : /media-low/.test(reasons) ? 'low' : 'ok';

/** `lpoptions -l`: "PageSize/Media Size: *A4 A5 Letter". */
export function parseOptions(text: string) {
  const all = new Map<string, string[]>();
  for (const m of text.matchAll(/^([^/:\s]+)(?:\/[^:]*)?:\s*(.+)$/gm)) all.set(m[1]!, m[2]!.split(/\s+/).map((v) => v.replace(/^\*/, '')).filter((v) => /^[A-Za-z0-9_.-]{1,40}$/.test(v)));
  const trayLabel = (id: string) => (/^(auto|default)$/i.test(id) ? 'Automatisch' : /^upper$/i.test(id) ? 'Papierlade' : /manual|bypass|multipurpose|mp/i.test(id) ? 'Handmatige invoer' : id.replace(/^tray-?/i, 'Lade ').replace(/^Lade (\d)/, 'Lade $1'));
  return {
    papers: (all.get('PageSize') ?? all.get('media') ?? []).filter((p) => !/^Custom|Borderless/i.test(p)),
    trays: (all.get('InputSlot') ?? all.get('media-source') ?? []).map((id) => ({ id, label: trayLabel(id) })),
    duplex: (all.get('Duplex') ?? all.get('sides') ?? []).some((v) => /duplex(no)?tumble|two-sided/i.test(v)),
    color: (all.get('ColorModel') ?? all.get('print-color-mode') ?? []).some((v) => /^(rgb|cmyk|color|srgb)/i.test(v)),
  };
}

/** Argumenten voor `lp`. Elke waarde is vooraf gecontroleerd met printOptionsSchema. */
export function lpArgs(queue: string, file: string, title: string, o: PrintOptions, trayOption = 'InputSlot'): string[] {
  const args = ['-d', queue, '-n', String(o.copies), '-t', title.replace(/[^\p{L}\p{N} ._()-]/gu, '').slice(0, 80) || 'RawendOS'];
  const opt = (v: string) => args.push('-o', v);
  if (o.pages) args.push('-P', o.pages);
  opt(`sides=${o.sides === 'one' ? 'one-sided' : o.sides === 'long' ? 'two-sided-long-edge' : 'two-sided-short-edge'}`);
  if (o.orientation !== 'auto') opt(`orientation-requested=${o.orientation === 'portrait' ? 3 : 4}`);
  if (o.paper) opt(`media=${o.paper}`);
  if (o.tray) opt(`${trayOption}=${o.tray}`);
  if (o.perSheet > 1) opt(`number-up=${o.perSheet}`);
  if (!o.color) opt('print-color-mode=monochrome');
  if (o.copies > 1) opt('collate=true');
  opt('fit-to-page');
  args.push('--', file);
  return args;
}

/** "request id is Brother-12 (1 file(s))" */
export const parseRequestId = (text: string) => /request id is (\S+-\d+)/.exec(text)?.[1] ?? null;

/** Namen van opdrachten die nog bezig zijn: eerste woord van elke regel van `lpstat -o`. */
export const parseActiveJobs = (text: string) => text.split('\n').map((l) => /^(\S+-\d+)\s/.exec(l)?.[1]).filter((v): v is string => !!v);

/** `lpstat -l -W completed -o`: per opdracht een regel "Alerts: job-completed-successfully". */
export function parseCompleted(text: string): Map<string, PrintJobState> {
  const out = new Map<string, PrintJobState>();
  let id: string | null = null;
  for (const line of text.split('\n')) {
    const head = /^(\S+-\d+)\s/.exec(line)?.[1];
    if (head) {
      id = head;
      out.set(id, 'done');
    } else if (id && /^\s+Alerts:/i.test(line)) {
      if (/cancel/i.test(line)) out.set(id, 'canceled');
      else if (/abort|error|fail/i.test(line)) out.set(id, 'failed');
    }
  }
  return out;
}
