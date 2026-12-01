// SPDB — SPice Data Binary, the `.spicedata` document (private protocol).
//
// A working table is text by nature (cells keep the characters the user
// typed), so the container does not invent a numeric column store that would
// round `1.50` to `1.5` and quietly change the table. Instead it removes the
// two costs a JSON document pays on every save:
//   1. per-cell quoting and escaping disappear — rows are a length-prefixed
//      binary record, so tabs, quotes and newlines inside a cell are free;
//   2. the whole record stream is gzipped.
// The settings, mapping, graph and history stay JSON, which keeps the format
// inspectable and forward-compatible.
//
// File layout (little-endian):
//   0..3   magic  "SPDB"
//   4      u8     container version (1)
//   5      u8     flags (bit0 = payload gzipped)
//   6..7   u16    reserved (0)
//   8..11  u32    payload raw length
//   12..15 u32    payload stored length
//   16..   stored payload
//
// Payload (after inflate) = record stream:
//   [u8 kind][u32 len][bytes] ...
//   kind 0 = JSON header: the DataProject without `table.rows`
//   kind 1 = rows: u32 rowCount, then rowCount × headers.length cells, each
//            u32 byteLength followed by UTF-8 bytes
//
// Opening also accepts the earlier plain JSON and gzip-JSON exports, so a
// `.json` written by v0.6.x imports without a conversion step.

import { compressionAvailable, gzipBytes, gunzipBytes, looksGzip } from '$lib/project/codecs';
import {
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  normalizeDataProject,
  type DataProject
} from './types';

const MAGIC = [0x53, 0x50, 0x44, 0x42]; // "SPDB"
const CONTAINER_VERSION = 1;
const REC_JSON = 0;
const REC_ROWS = 1;

export const DATA_FILE_EXTENSION = 'spicedata';

export function looksLikeDataContainer(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 16 &&
    bytes[0] === MAGIC[0] &&
    bytes[1] === MAGIC[1] &&
    bytes[2] === MAGIC[2] &&
    bytes[3] === MAGIC[3]
  );
}

function putU32(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value, true);
}

function cellBytes(cell: string | undefined): Uint8Array {
  return new TextEncoder().encode(cell ?? '');
}

/** Encode a project into the binary document. Never mutates the input. */
export async function encodeDataFile(project: DataProject): Promise<Uint8Array> {
  const width = Math.min(project.table.headers.length, MAX_TABLE_COLUMNS);
  const rowCount = Math.min(project.table.rows.length, MAX_TABLE_ROWS);

  // Header: everything except the row payload, which travels as a binary record.
  const header = { ...project, table: { ...project.table, rows: [] } };
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));

  let rowsSize = 4;
  for (let row = 0; row < rowCount; row += 1) {
    const cells = project.table.rows[row] ?? [];
    for (let column = 0; column < width; column += 1) {
      let length = cellBytes(cells[column]).length;
      if (length > 0xffff_ffff) length = 0;
      rowsSize += 4 + length;
    }
  }

  const payload = new Uint8Array(5 + headerBytes.length + 5 + rowsSize);
  const view = new DataView(payload.buffer);
  let p = 0;
  payload[p] = REC_JSON;
  putU32(view, p + 1, headerBytes.length);
  p += 5;
  payload.set(headerBytes, p);
  p += headerBytes.length;

  payload[p] = REC_ROWS;
  putU32(view, p + 1, rowsSize);
  p += 5;
  putU32(view, p, rowCount);
  p += 4;
  for (let row = 0; row < rowCount; row += 1) {
    const cells = project.table.rows[row] ?? [];
    for (let column = 0; column < width; column += 1) {
      const bytes = cellBytes(cells[column]);
      putU32(view, p, bytes.length);
      p += 4;
      payload.set(bytes, p);
      p += bytes.length;
    }
  }

  let stored = payload;
  let flags = 0;
  if (compressionAvailable()) {
    try {
      const gz = await gzipBytes(payload);
      if (gz.length < payload.length) {
        stored = gz;
        flags |= 1;
      }
    } catch {
      /* keep the uncompressed payload */
    }
  }

  const file = new Uint8Array(16 + stored.length);
  const fileView = new DataView(file.buffer);
  file.set(MAGIC, 0);
  file[4] = CONTAINER_VERSION;
  file[5] = flags;
  fileView.setUint16(6, 0, true);
  putU32(fileView, 8, payload.length);
  putU32(fileView, 12, stored.length);
  file.set(stored, 16);
  return file;
}

interface DataRecords {
  header: Record<string, unknown>;
  rows: string[][];
}

function readRecords(payload: Uint8Array): DataRecords {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  let p = 0;
  let header: Record<string, unknown> | null = null;
  let rows: string[][] | null = null;
  const decoder = new TextDecoder();

  while (p + 5 <= payload.length) {
    const kind = payload[p];
    const length = view.getUint32(p + 1, true);
    p += 5;
    if (p + length > payload.length) throw new Error('SPDB: truncated record');
    const body = payload.subarray(p, p + length);
    p += length;
    if (kind === REC_JSON) {
      const parsed = JSON.parse(decoder.decode(body)) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('SPDB: header is not an object');
      }
      header = parsed as Record<string, unknown>;
    } else if (kind === REC_ROWS) {
      const bodyView = new DataView(body.buffer, body.byteOffset, body.byteLength);
      const table = (header?.table ?? {}) as Record<string, unknown>;
      const headers = Array.isArray(table.headers) ? table.headers : [];
      const width = Math.min(headers.length, MAX_TABLE_COLUMNS);
      let q = 0;
      if (q + 4 > body.length) throw new Error('SPDB: truncated row count');
      const rowCount = Math.min(bodyView.getUint32(q, true), MAX_TABLE_ROWS);
      q += 4;
      const parsedRows: string[][] = [];
      for (let row = 0; row < rowCount; row += 1) {
        const cells: string[] = [];
        for (let column = 0; column < width; column += 1) {
          if (q + 4 > body.length) throw new Error('SPDB: truncated cell');
          const cellLength = bodyView.getUint32(q, true);
          q += 4;
          if (q + cellLength > body.length) throw new Error('SPDB: truncated cell body');
          cells.push(decoder.decode(body.subarray(q, q + cellLength)));
          q += cellLength;
        }
        parsedRows.push(cells);
      }
      rows = parsedRows;
    }
  }

  if (!header) throw new Error('SPDB: missing header');
  if (!rows) throw new Error('SPDB: missing rows');
  return { header, rows };
}

/** Decode a container (or a legacy JSON/gzip-JSON export) into a raw payload. */
export async function decodeDataFile(bytes: Uint8Array): Promise<unknown> {
  if (looksLikeDataContainer(bytes)) {
    if (bytes[4] !== CONTAINER_VERSION) throw new Error(`unsupported SPDB version ${bytes[4]}`);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const rawLength = view.getUint32(8, true);
    const storedLength = view.getUint32(12, true);
    if (16 + storedLength > bytes.length) throw new Error('SPDB: truncated payload');
    let payload = bytes.subarray(16, 16 + storedLength);
    if (bytes[5] & 1) {
      if (!compressionAvailable()) throw new Error('SPDB payload is gzipped but DecompressionStream is unavailable');
      payload = await gunzipBytes(new Uint8Array(payload));
    }
    if (payload.length !== rawLength) {
      throw new Error(`SPDB: length mismatch (${payload.length} != ${rawLength})`);
    }
    const records = readRecords(new Uint8Array(payload));
    return { ...records.header, table: { ...(records.header.table as object), rows: records.rows } };
  }
  if (looksGzip(bytes)) {
    if (!compressionAvailable()) throw new Error('this file is gzip-compressed but DecompressionStream is unavailable');
    return JSON.parse(new TextDecoder().decode(await gunzipBytes(bytes)));
  }
  const text = new TextDecoder().decode(bytes);
  if (!text.trim()) throw new Error('SPDB: empty file');
  return JSON.parse(text);
}

/** Decode and validate; null means the file is not a Data Studio document. */
export async function readDataFile(bytes: Uint8Array): Promise<DataProject | null> {
  try {
    return normalizeDataProject(await decodeDataFile(bytes));
  } catch {
    return null;
  }
}

/** File name for the document, derived from the title or the source name. */
export function dataFileName(project: DataProject, fallback = 'dataset'): string {
  const base =
    project.title.trim() ||
    project.source.name.replace(/\.[^.]+$/, '') ||
    fallback;
  const slug = base.replace(/[^\w.\- ]+/g, '').trim().replace(/\s+/g, ' ').slice(0, 80) || fallback;
  return `${slug}.${DATA_FILE_EXTENSION}`;
}