// Types and validation shared by the table-script worker and its client. The
// sandbox itself is wasmoon (Lua 5.4 in a Web Worker); this module only
// decides whether the table a script returned can be used.
import { MAX_TABLE_COLUMNS, MAX_TABLE_ROWS, type DataTable } from './types';

export interface ScriptRunRequest {
  id: number;
  script: string;
  headers: string[];
  rows: string[][];
}

export interface ScriptRunResponse {
  id: number;
  ok: boolean;
  headers?: string[];
  rows?: string[][];
  logs?: string[];
  error?: string;
}

/** Coerce one returned cell to the stored string form. */
function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export interface SanitizedTable {
  table: DataTable | null;
  error: string;
}

/**
 * Validate a Lua return value: `{ headers = {...}, rows = {{...}, ...} }`.
 * Cells are converted to text; short rows are padded, extra cells dropped, and
 * the table is capped at the document limits. Anything else is an error, not a
 * silent empty table.
 */
export function sanitizeScriptTable(raw: unknown, fallbackHeaders: string[]): SanitizedTable {
  if (!raw || typeof raw !== 'object') {
    return { table: null, error: 'the script must return { headers = {...}, rows = {...} }' };
  }
  const record = raw as Record<string, unknown>;
  const rawHeaders = record.headers;
  const rawRows = record.rows;
  if (!Array.isArray(rawHeaders)) {
    return { table: null, error: 'the returned table has no headers array' };
  }
  if (!Array.isArray(rawRows)) {
    return { table: null, error: 'the returned table has no rows array' };
  }
  const headers: string[] = [];
  for (const value of rawHeaders.slice(0, MAX_TABLE_COLUMNS)) {
    const name = cellText(value).trim();
    if (name) headers.push(name);
  }
  if (!headers.length) {
    return { table: null, error: 'the returned headers array is empty' };
  }
  void fallbackHeaders;

  const rows: string[][] = [];
  for (const rawRow of rawRows) {
    if (rows.length >= MAX_TABLE_ROWS) break;
    if (!Array.isArray(rawRow)) {
      return { table: null, error: `row ${rows.length + 1} is not an array` };
    }
    const row: string[] = [];
    for (let index = 0; index < headers.length; index += 1) row.push(cellText(rawRow[index]));
    rows.push(row);
  }
  return { table: { headers, rows }, error: '' };
}

/** Make a header list unique so a downstream mapping cannot bind twice. */
export function uniqueHeaders(headers: string[]): string[] {
  const seen = new Map<string, number>();
  return headers.map((header, index) => {
    const base = header.trim() || `Column ${index + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count ? `${base} (${count + 1})` : base;
  });
}