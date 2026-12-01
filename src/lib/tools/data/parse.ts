// Delimited-text parsing for Data Studio: CSV/TSV/SSV with quoted fields.
//
// The first non-empty row is the header, rows are padded or truncated to the
// header width, and every cap is reported instead of silently dropping data.
import {
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  type DataDelimiter,
  type DataTable
} from './types';

export interface ParsedData extends DataTable {
  delimiter: DataDelimiter;
  /** Workbook sheet this table came from, when applicable. */
  sheet?: string;
  /** Data rows before the row cap was applied. */
  totalRows: number;
  /** Data rows dropped by the row cap. */
  truncatedRows: number;
  /** Columns dropped by the column cap. */
  truncatedColumns: number;
}

const DELIMITERS: DataDelimiter[] = ['\t', ',', ';'];

/** Count candidate delimiters outside quoted sections of the header line. */
function detectDelimiter(line: string): DataDelimiter {
  const counts: Record<DataDelimiter, number> = { '\t': 0, ',': 0, ';': 0 };
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') i += 1;
      else inQuotes = !inQuotes;
    } else if (!inQuotes && (ch === '\t' || ch === ',' || ch === ';')) {
      counts[ch] += 1;
    }
  }
  let best: DataDelimiter = ',';
  let bestCount = 0;
  for (const delimiter of DELIMITERS) {
    if (counts[delimiter] > bestCount) {
      best = delimiter;
      bestCount = counts[delimiter];
    }
  }
  return best;
}

function splitFields(text: string, delimiter: DataDelimiter): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      endField();
    } else if (ch === '\n') {
      endRow();
    } else if (ch === '\r') {
      // CRLF closes on the LF; a lone CR is a newline of its own.
      if (text[i + 1] !== '\n') endRow();
    } else {
      field += ch;
    }
  }
  endField();
  rows.push(row);
  return rows;
}

/**
 * Parse pasted or uploaded table text. Empty lines are dropped; the first
 * remaining line becomes the header.
 */
export function parseDataText(text: string, delimiter?: DataDelimiter): ParsedData {
  const clean = text.replace(/^﻿/, '');
  const firstBreak = clean.search(/\r?\n/);
  const firstLine = firstBreak === -1 ? clean : clean.slice(0, firstBreak);
  const chosen = delimiter ?? detectDelimiter(firstLine);
  const rawRows = splitFields(clean, chosen).filter((row) => row.some((cell) => cell.trim() !== ''));
  if (!rawRows.length) {
    return {
      headers: [],
      rows: [],
      delimiter: chosen,
      totalRows: 0,
      truncatedRows: 0,
      truncatedColumns: 0
    };
  }

  const rawHeaders = rawRows[0];
  const headers = rawHeaders
    .slice(0, MAX_TABLE_COLUMNS)
    .map((cell) => cell.trim());
  const width = headers.length;
  const truncatedColumns = Math.max(0, rawHeaders.length - width);
  const body = rawRows.slice(1);
  const totalRows = body.length;

  const rows: string[][] = [];
  for (const raw of body) {
    if (rows.length >= MAX_TABLE_ROWS) break;
    const row: string[] = [];
    for (let i = 0; i < width; i += 1) row.push((raw[i] ?? '').trim());
    rows.push(row);
  }

  return {
    headers,
    rows,
    delimiter: chosen,
    totalRows,
    truncatedRows: Math.max(0, totalRows - rows.length),
    truncatedColumns
  };
}

/** Accept a table only when it has a header and at least one data row. */
export function isUsableTable(parsed: ParsedData): boolean {
  return parsed.headers.length > 0 && parsed.rows.length > 0;
}

// --------------------------------------------------------------- workbooks

export interface WorkbookSheet {
  name: string;
  parsed: ParsedData;
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(15)));
  }
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).trim();
}

/** Pick the first row that looks like a header rather than a sheet title. */
function headerRowIndex(matrix: string[][]): number {
  const width = Math.max(0, ...matrix.map((row) => row.filter((cell) => cell.trim() !== '').length));
  if (!width) return 0;
  for (let index = 0; index < Math.min(matrix.length, 30); index += 1) {
    const row = matrix[index];
    const filled = row.filter((cell) => cell.trim() !== '').length;
    if (filled < Math.max(2, Math.ceil(width * 0.5))) continue;
    const textCells = row.filter((cell) => cell.trim() !== '' && !Number.isFinite(Number(cell))).length;
    const next = matrix[index + 1] ?? [];
    const nextNumeric = next.filter((cell) => cell.trim() !== '' && Number.isFinite(Number(cell))).length;
    if (textCells >= 1 && nextNumeric >= 1) return index;
  }
  return 0;
}

function matrixToParsed(matrix: unknown[][], name: string): ParsedData {
  const text = matrix.map((row) => (Array.isArray(row) ? row.map(cellText) : []));
  const headerAt = headerRowIndex(text);
  const rawHeaders = text[headerAt] ?? [];
  const width = Math.min(MAX_TABLE_COLUMNS, rawHeaders.length);
  const truncatedColumns = Math.max(0, rawHeaders.length - width);
  const headers = rawHeaders.slice(0, width);
  const body = text.slice(headerAt + 1);
  let totalRows = 0;
  const rows: string[][] = [];
  for (const raw of body) {
    if (!raw.some((cell) => cell !== '')) continue;
    totalRows += 1;
    if (rows.length >= MAX_TABLE_ROWS) continue;
    const row: string[] = [];
    for (let i = 0; i < width; i += 1) row.push(raw[i] ?? '');
    rows.push(row);
  }
  if (!headers.length) {
    return {
      headers: [],
      rows: [],
      delimiter: ',',
      totalRows,
      truncatedRows: 0,
      truncatedColumns
    };
  }
  return {
    headers,
    rows,
    delimiter: ',',
    totalRows,
    truncatedRows: Math.max(0, totalRows - rows.length),
    truncatedColumns,
    ...(name ? { sheet: name } : {})
  };
}

/**
 * Read every sheet of an XLSX/XLS/ODS workbook. Sheets are kept in workbook
 * order and empty sheets are dropped; the caller chooses which one to load.
 */
export async function parseWorkbook(buffer: ArrayBuffer): Promise<WorkbookSheet[]> {
  const XLSX = await import('xlsx');
  const book = XLSX.read(buffer, { type: 'array', cellDates: false, cellText: false });
  const sheets: WorkbookSheet[] = [];
  for (const name of book.SheetNames) {
    const sheet = book.Sheets[name];
    if (!sheet) continue;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: '',
      blankrows: false
    });
    const parsed = matrixToParsed(matrix, name);
    if (parsed.headers.length && parsed.rows.length) sheets.push({ name, parsed });
  }
  return sheets;
}

/** True when a file name is a workbook Data Studio can unpack natively. */
export function isWorkbookName(name: string): boolean {
  return /\.(xlsx|xlsm|xlsb|xls|ods)$/i.test(name);
}
