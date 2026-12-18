import { z } from 'zod';
import type { MetricsSource } from './metrics';

/** Databases: PostgreSQL en MySQL/MariaDB in Docker, en SQLite-bestanden op de server. */

export type DbEngine = 'postgres' | 'mysql' | 'sqlite';

export interface DbInfo {
  name: string;
  size: number | null;
}

export interface DbServer {
  /** Naam van de container, of "sqlite" voor de losse bestanden. */
  id: string;
  engine: DbEngine;
  label: string;
  running: boolean;
  databases: DbInfo[];
  error: string | null;
}

export interface DbServerList {
  source: MetricsSource;
  servers: DbServer[];
}

export interface DbTable {
  schema: string | null;
  name: string;
  kind: 'table' | 'view';
  /** Geschat aantal rijen. */
  rows: number | null;
  size: number | null;
}

export interface QueryResult {
  columns: string[];
  rows: (string | null)[][];
  /** Er waren meer rijen dan getoond. */
  truncated: boolean;
  ms: number;
  /** Antwoord van opdrachten zonder rijen, bv. "UPDATE 3". */
  message: string | null;
}

export interface DbBackup {
  id: string;
  server: string;
  database: string;
  createdAt: number;
  size: number;
}

export const dbServerIdSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/, 'Onbekende databaseserver');
/** Naam van een database of, bij SQLite, het volledige pad. */
export const dbNameSchema = z.string().min(1, 'Kies een database').max(1000).refine((s) => !/[\u0000-\u001f]/.test(s) && !s.startsWith('-'), 'Ongeldige naam');

export const newDbSchema = z.object({
  server: dbServerIdSchema,
  name: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{0,30}$/, 'Gebruik kleine letters, cijfers en _ (begin met een letter)'),
});
export type NewDbInput = z.infer<typeof newDbSchema>;
export interface CreatedDb {
  name: string;
  user: string;
  /** Alleen nu te zien. */
  password: string;
  port: number;
}

export const QUERY_ROWS = 500;
export const EXPORT_ROWS = 50_000;

export const querySchema = z.object({
  server: dbServerIdSchema,
  database: dbNameSchema,
  sql: z.string().trim().min(1, 'Typ een query').max(20_000, 'Deze query is te lang'),
  /** Wijzigen moet je uitdrukkelijk toestaan. */
  write: z.boolean().default(false),
  limit: z.number().int().min(1).max(EXPORT_ROWS).default(QUERY_ROWS),
});
export type QueryInput = z.infer<typeof querySchema>;

// ---------------------------------------------------------------- sql bekijken

/** Splitst SQL in opdrachten, zonder commentaar en zonder te struikelen over tekst tussen aanhalingstekens. */
export function splitSql(sql: string): string[] {
  const out: string[] = [];
  let current = '';
  let i = 0;
  while (i < sql.length) {
    const c = sql[i]!;
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
    } else if (c === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
      current += ' ';
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < sql.length && !(sql[j] === c && sql[j + 1] !== c)) j += sql[j] === c ? 2 : 1;
      current += sql.slice(i, j + 1);
      i = j + 1;
    } else if (c === ';') {
      out.push(current);
      current = '';
      i++;
    } else {
      current += c;
      i++;
    }
  }
  out.push(current);
  return out.map((s) => s.trim()).filter(Boolean);
}

const READ_WORDS = /^\(*\s*(select|with|show|explain|describe|desc|table|values|pragma)\b/i;
export const returnsRows = (sql: string) => READ_WORDS.test(splitSql(sql)[0] ?? '');

/**
 * Mag deze query in de alleen-lezen-stand? Geeft de reden terug als het niet mag.
 * Dit is de eerste controle; de database zelf draait daarna ook nog in alleen-lezen.
 */
export function readOnlyProblem(sql: string): string | null {
  const statements = splitSql(sql);
  if (statements.length !== 1) return statements.length ? 'In de leesstand kan je één opdracht tegelijk uitvoeren.' : 'Typ een query.';
  // Backslashes betekenen per database iets anders; met een ; erbij is het niet zeker waar een tekst stopt.
  if ((sql.includes('\\') && sql.replace(/;\s*$/, '').includes(';')) || /\/\*[!M]/.test(sql) || sql.trimStart().startsWith('\\')) return 'Deze query kan niet in de leesstand.';
  const s = statements[0]!;
  if (!READ_WORDS.test(s)) return 'Dit wijzigt de database. Zet "Wijzigen toestaan" aan als je dat wil.';
  if (/^pragma\b/i.test(s) && !/^pragma\s+(\w+\.)?(table_info|table_xinfo|table_list|index_list|index_info|foreign_key_list|database_list|user_version|page_count|page_size|journal_mode|encoding)\s*(\(\s*["'`]?[\w ]+["'`]?\s*\))?$/i.test(s)) return 'Deze PRAGMA kan niet in de leesstand.';
  if (/\binto\s+(out|dump)file\b/i.test(s)) return 'Naar een bestand schrijven kan niet in de leesstand.';
  return null;
}

/** Naam van een tabel veilig tussen aanhalingstekens. */
export function quoteTable(engine: DbEngine, t: Pick<DbTable, 'schema' | 'name'>): string {
  const q = engine === 'mysql' ? '`' : '"';
  const one = (s: string) => q + s.replaceAll(q, q + q) + q;
  return t.schema && engine === 'postgres' ? `${one(t.schema)}.${one(t.name)}` : one(t.name);
}

/** CSV voor Excel in het Nederlands: puntkomma's, en geen formules uit vreemde gegevens. */
export function toCsv(columns: string[], rows: (string | null)[][]): string {
  const cell = (v: string | null) => {
    if (v === null) return '';
    const safe = /^[=+\-@\t\r]/.test(v) && !/^[+-]?\d+([.,]\d+)?$/.test(v) ? `'${v}` : v;
    return /[;"\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return '\ufeff' + [columns, ...rows].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}
