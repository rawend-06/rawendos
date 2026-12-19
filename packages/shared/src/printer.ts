import { z } from 'zod';
import type { MetricsSource } from './metrics';
import { localHostSchema } from './network';

/** Printer: de agent praat met CUPS; de API bewaart wie wat heeft afgedrukt. */

export type PrinterState = 'idle' | 'printing' | 'stopped' | 'offline' | 'unknown';
export type SupplyKind = 'toner' | 'ink' | 'drum' | 'waste' | 'other';

export interface Supply {
  name: string;
  kind: SupplyKind;
  /** Hexkleur van de toner, als de printer die doorgeeft. */
  color: string | null;
  /** Procent over; null als de printer het niet zegt. */
  level: number | null;
}

export interface PrinterAlert {
  level: 'warning' | 'error';
  text: string;
}

export interface PrinterStatus {
  source: MetricsSource;
  /** Draait CUPS (de printerdienst) op de server? */
  available: boolean;
  reason: string | null;
  /** Is er een printer gekozen? */
  configured: boolean;
  queue: string | null;
  model: string | null;
  host: string | null;
  state: PrinterState;
  alerts: PrinterAlert[];
  supplies: Supply[];
  paper: 'ok' | 'low' | 'empty' | 'unknown';
  pageCount: number | null;
  options: {
    papers: string[];
    trays: { id: string; label: string }[];
    duplex: boolean;
    color: boolean;
  };
}

/** Printers die CUPS al kent, om uit te kiezen bij het instellen. */
export interface KnownPrinter {
  queue: string;
  uri: string;
  isDefault: boolean;
}

export const printerSetupSchema = z.union([
  z.object({ queue: z.string().regex(/^[A-Za-z0-9_.-]{1,100}$/, 'Ongeldige printernaam') }),
  z.object({ host: localHostSchema }),
]);
export type PrinterSetup = z.infer<typeof printerSetupSchema>;

export interface PrinterTest {
  reachable: boolean;
  message: string;
}

// ---------------------------------------------------------------- scannen

export const scanOptionsSchema = z.object({
  /** De glasplaat, of de papierinvoer bovenaan voor meer bladen na elkaar. */
  source: z.enum(['glass', 'feeder']).default('glass'),
  color: z.boolean().default(true),
  dpi: z.union([z.literal(150), z.literal(300), z.literal(600)]).default(300),
});
export type ScanOptions = z.infer<typeof scanOptionsSchema>;

export interface ScannerInfo {
  available: boolean;
  /** Waarom scannen niet kan. */
  reason: string | null;
  model: string | null;
  feeder: boolean;
  /** Ligt er papier in de invoer? */
  feederLoaded: boolean;
  resolutions: number[];
  color: boolean;
}

export interface ScanPage {
  id: string;
  type: 'jpeg' | 'png';
  width: number;
  height: number;
  size: number;
}

/** Wat je aan het scannen bent: de bladen blijven staan tot je ze bewaart of wist. */
export interface ScanDraft {
  state: 'idle' | 'scanning';
  pages: ScanPage[];
  /** Waarom de laatste scan stopte. */
  error: string | null;
}

// ---------------------------------------------------------------- afdrukken

export type PrintFileKind = 'pdf' | 'image';

export interface PreparedFile {
  id: string;
  name: string;
  /** Wat er afgedrukt en getoond wordt; Office-bestanden zijn al omgezet naar pdf. */
  kind: PrintFileKind;
  pages: number | null;
  size: number;
}

export const printExtensions = ['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'doc', 'docx', 'odt', 'rtf', 'xls', 'xlsx', 'ods', 'csv', 'ppt', 'pptx', 'odp', 'txt', 'md', 'log'] as const;
export const extensionOf = (name: string) => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase() ?? '';
export const canPrint = (name: string) => (printExtensions as readonly string[]).includes(extensionOf(name));

/** "1-3,5,8-" zoals lp het verwacht; leeg = alles. */
export const pageRangeSchema = z
  .string()
  .trim()
  .max(100)
  .transform((s) => s.replace(/\s+/g, ''))
  .refine((s) => s === '' || /^\d{1,4}(-\d{1,4})?(,\d{1,4}(-\d{1,4})?)*$/.test(s), 'Schrijf pagina’s als 1-3,5')
  .refine((s) => s.split(',').every((p) => !p.includes('-') || Number(p.split('-')[0]) <= Number(p.split('-')[1])), 'Het eerste nummer moet het kleinste zijn')
  .refine((s) => s === '' || !s.split(/[,-]/).some((n) => Number(n) === 0), 'Pagina’s beginnen bij 1');

export const perSheetOptions = [1, 2, 4, 6, 9, 16] as const;

export const printOptionsSchema = z.object({
  copies: z.number().int().min(1, 'Minstens 1 exemplaar').max(99, 'Hooguit 99 exemplaren').default(1),
  pages: pageRangeSchema.default(''),
  sides: z.enum(['one', 'long', 'short']).default('one'),
  orientation: z.enum(['auto', 'portrait', 'landscape']).default('auto'),
  paper: z.string().regex(/^[A-Za-z0-9_.-]{1,40}$/).nullable().default(null),
  tray: z.string().regex(/^[A-Za-z0-9_.-]{1,40}$/).nullable().default(null),
  perSheet: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(6), z.literal(9), z.literal(16)]).default(1),
  color: z.boolean().default(true),
});
export type PrintOptions = z.infer<typeof printOptionsSchema>;
export const defaultPrintOptions: PrintOptions = printOptionsSchema.parse({});

/** Hoeveel bladzijden er gekozen zijn, als het totaal bekend is. */
export function selectedPages(range: string, total: number): number {
  if (!range) return total;
  const picked = new Set<number>();
  for (const part of range.split(',')) {
    const [a, b] = part.split('-').map(Number);
    for (let p = a!; p <= Math.min(b ?? a!, total); p++) picked.add(p);
  }
  return picked.size;
}

/** Aantal vellen papier voor deze opdracht. */
export function sheetCount(pages: number, o: Pick<PrintOptions, 'pages' | 'perSheet' | 'sides' | 'copies'>): number {
  const sides = Math.ceil(selectedPages(o.pages, pages) / o.perSheet);
  return (o.sides === 'one' ? sides : Math.ceil(sides / 2)) * o.copies;
}

export type PrintJobState = 'queued' | 'printing' | 'done' | 'canceled' | 'failed';
export const isActiveJob = (s: PrintJobState) => s === 'queued' || s === 'printing';

export interface PrintJob {
  id: string;
  name: string;
  state: PrintJobState;
  options: PrintOptions;
  pages: number | null;
  createdAt: number;
  finishedAt: number | null;
  error: string | null;
  /** Naam van wie het afdrukte; alleen voor de beheerder ingevuld bij anderen. */
  user: string | null;
  /** Kan nog eens afgedrukt worden (het bestand is er nog). */
  canReprint: boolean;
}

/** Zoals de agent een opdracht in CUPS ziet. */
export interface SpoolJob {
  spoolId: string;
  state: PrintJobState;
}
