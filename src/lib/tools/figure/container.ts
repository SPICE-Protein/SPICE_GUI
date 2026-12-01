// SPFG — SPice FiGure, the `.spicefig` document (private protocol).
//
// The figure itself is JSON: node geometry, text, chart series and references
// to bundled BioArt assets. Raster images are the exception — a single
// microscopy frame can add tens of megabytes as a base64 data URL inside the
// JSON, where it is copied on every parse. This container moves every image
// into its own binary record and leaves the node pointing at that record by id,
// then gzips the whole record stream. Text, chart data and asset references
// stay JSON so the document remains inspectable and forward-compatible.
//
// File layout (little-endian):
//   0..3   magic  "SPFG"
//   4      u8     container version (1)
//   5      u8     flags (bit0 = payload gzipped)
//   6..7   u16    reserved (0)
//   8..11  u32    payload raw length
//   12..15 u32    payload stored length
//   16..   stored payload
//
// Payload (after inflate) = record stream:
//   [u8 kind][u32 len][bytes] ...
//   kind 0 = JSON header: the FigureDocument, image nodes with `dataUrl: ""`
//   kind 1 = image blob: u32 idLen, id, u32 mimeLen, mime, u32 dataLen, data
//
// Opening also accepts the earlier plain JSON and gzip-JSON `.spicefig`
// exports, so a file written by an older release loads without conversion.

import { base64ToBytes, bytesToBase64 } from '$lib/tools/shared/canvas';
import { compressionAvailable, gzipBytes, gunzipBytes, looksGzip } from '$lib/project/codecs';
import { normalizeFigureDocument } from './normalize';
import type { FigureDocument, ImageNode } from './types';

const MAGIC = [0x53, 0x50, 0x46, 0x47]; // "SPFG"
const CONTAINER_VERSION = 1;
const REC_JSON = 0;
const REC_BLOB = 1;

export const FIGURE_FILE_EXTENSION = 'spicefig';

export function looksLikeFigureContainer(bytes: Uint8Array): boolean {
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

interface ImageBlob {
  id: string;
  mime: string;
  bytes: Uint8Array;
}

/** Only base64 data URLs are moved out of the JSON; anything else stays inline. */
function splitDataUrl(url: string): { mime: string; bytes: Uint8Array } | null {
  const match = /^data:([^;,]*)(;base64)?,/s.exec(url);
  if (!match || !match[2]) return null;
  const body = url.slice(match[0].length);
  try {
    return { mime: match[1] || 'application/octet-stream', bytes: base64ToBytes(body) };
  } catch {
    return null;
  }
}

/** Encode a figure into the binary document. Never mutates the input. */
export async function encodeFigureFile(doc: FigureDocument): Promise<Uint8Array> {
  const header = JSON.parse(JSON.stringify(doc)) as FigureDocument;
  const blobs: ImageBlob[] = [];
  for (const node of header.nodes) {
    if (node.type !== 'image') continue;
    const image = node as ImageNode;
    const split = splitDataUrl(image.dataUrl);
    if (!split) continue;
    blobs.push({ id: image.id, mime: image.mime || split.mime, bytes: split.bytes });
    image.dataUrl = '';
  }

  const encoder = new TextEncoder();
  const headerBytes = encoder.encode(JSON.stringify(header));
  const encodedBlobs = blobs.map((blob) => {
    const id = encoder.encode(blob.id);
    const mime = encoder.encode(blob.mime);
    return { id, mime, bytes: blob.bytes };
  });

  let blobsSize = 0;
  for (const blob of encodedBlobs) {
    // 5-byte record header + three u32 lengths + the id, mime and data.
    blobsSize += 17 + blob.id.length + blob.mime.length + blob.bytes.length;
  }

  const payload = new Uint8Array(5 + headerBytes.length + blobsSize);
  const view = new DataView(payload.buffer);
  let p = 0;
  payload[p] = REC_JSON;
  putU32(view, p + 1, headerBytes.length);
  p += 5;
  payload.set(headerBytes, p);
  p += headerBytes.length;

  for (const blob of encodedBlobs) {
    payload[p] = REC_BLOB;
    putU32(view, p + 1, 12 + blob.id.length + blob.mime.length + blob.bytes.length);
    p += 5;
    putU32(view, p, blob.id.length);
    p += 4;
    payload.set(blob.id, p);
    p += blob.id.length;
    putU32(view, p, blob.mime.length);
    p += 4;
    payload.set(blob.mime, p);
    p += blob.mime.length;
    putU32(view, p, blob.bytes.length);
    p += 4;
    payload.set(blob.bytes, p);
    p += blob.bytes.length;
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

interface FigureRecords {
  header: Record<string, unknown>;
  blobs: Map<string, ImageBlob>;
}

function readRecords(payload: Uint8Array): FigureRecords {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const decoder = new TextDecoder();
  let p = 0;
  let header: Record<string, unknown> | null = null;
  const blobs = new Map<string, ImageBlob>();

  while (p + 5 <= payload.length) {
    const kind = payload[p];
    const length = view.getUint32(p + 1, true);
    p += 5;
    if (p + length > payload.length) throw new Error('SPFG: truncated record');
    const body = payload.subarray(p, p + length);
    p += length;

    if (kind === REC_JSON) {
      const parsed = JSON.parse(decoder.decode(body)) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('SPFG: header is not an object');
      }
      header = parsed as Record<string, unknown>;
    } else if (kind === REC_BLOB) {
      const bodyView = new DataView(body.buffer, body.byteOffset, body.byteLength);
      let q = 0;
      const takeString = (): string => {
        if (q + 4 > body.length) throw new Error('SPFG: truncated blob');
        const size = bodyView.getUint32(q, true);
        q += 4;
        if (q + size > body.length) throw new Error('SPFG: truncated blob string');
        const text = decoder.decode(body.subarray(q, q + size));
        q += size;
        return text;
      };
      const id = takeString();
      const mime = takeString();
      if (q + 4 > body.length) throw new Error('SPFG: truncated blob data');
      const size = bodyView.getUint32(q, true);
      q += 4;
      if (q + size > body.length) throw new Error('SPFG: truncated blob body');
      blobs.set(id, { id, mime, bytes: body.subarray(q, q + size) });
    }
  }

  if (!header) throw new Error('SPFG: missing header');
  return { header, blobs };
}

function restoreImages(header: Record<string, unknown>, blobs: Map<string, ImageBlob>): void {
  const nodes = Array.isArray(header.nodes) ? header.nodes : [];
  for (const raw of nodes) {
    if (!raw || typeof raw !== 'object') continue;
    const node = raw as Record<string, unknown>;
    if (node.type !== 'image') continue;
    const id = typeof node.id === 'string' ? node.id : '';
    const blob = blobs.get(id);
    if (!blob || typeof node.dataUrl !== 'string' || node.dataUrl) continue;
    node.dataUrl = `data:${blob.mime};base64,${bytesToBase64(blob.bytes)}`;
  }
}

/** Decode a container or a legacy JSON/gzip-JSON figure. */
export async function decodeFigureFile(bytes: Uint8Array): Promise<unknown> {
  if (looksLikeFigureContainer(bytes)) {
    if (bytes[4] !== CONTAINER_VERSION) {
      throw new Error(`unsupported SPFG version ${bytes[4]}`);
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const rawLength = view.getUint32(8, true);
    const storedLength = view.getUint32(12, true);
    if (16 + storedLength > bytes.length) throw new Error('SPFG: truncated payload');
    let payload = bytes.subarray(16, 16 + storedLength);
    if (bytes[5] & 1) {
      if (!compressionAvailable()) {
        throw new Error('SPFG payload is gzipped but DecompressionStream is unavailable');
      }
      payload = await gunzipBytes(new Uint8Array(payload));
    }
    if (payload.length !== rawLength) {
      throw new Error(`SPFG: length mismatch (${payload.length} != ${rawLength})`);
    }
    const records = readRecords(new Uint8Array(payload));
    restoreImages(records.header, records.blobs);
    return records.header;
  }

  if (looksGzip(bytes)) {
    if (!compressionAvailable()) {
      throw new Error('this file is gzip-compressed but DecompressionStream is unavailable');
    }
    return JSON.parse(new TextDecoder().decode(await gunzipBytes(bytes)));
  }

  const text = new TextDecoder().decode(bytes);
  if (!text.trim()) throw new Error('SPFG: empty file');
  return JSON.parse(text);
}

/** Decode and validate; null means the file is not a Figure Studio document. */
export async function readFigureFile(bytes: Uint8Array): Promise<FigureDocument | null> {
  try {
    return normalizeFigureDocument(await decodeFigureFile(bytes));
  } catch {
    return null;
  }
}