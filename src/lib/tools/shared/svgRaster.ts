// SVG raster export shared by the bench tools: draw a standalone SVG string
// onto a canvas and encode PNG, with physical DPI metadata and pixel caps so a
// poster-sized figure cannot allocate a multi-hundred-megapixel canvas.
//
// Pure helpers only; the DOM is touched at call time, never on import.

export interface PngResult {
  bytes: Uint8Array;
  width: number;
  height: number;
  dpi: number;
  reduced: boolean;
}

const MAX_PIXELS_PER_SIDE = 14000;
const MAX_TOTAL_PIXELS = 48_000_000;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Insert a pHYs chunk before IDAT so the PNG carries its print resolution. */
function withDpi(png: Uint8Array, dpi: number): Uint8Array {
  if (png.length < 33) return png;
  const ppm = Math.round(Math.max(1, dpi) / 0.0254);
  const phys = new Uint8Array(9);
  const view = new DataView(phys.buffer);
  view.setUint32(0, ppm);
  view.setUint32(4, ppm);
  phys[8] = 1;
  const chunk = pngChunk('pHYs', phys);
  let offset = 8;
  while (offset + 8 <= png.length) {
    const length = new DataView(png.buffer, png.byteOffset + offset, 4).getUint32(0);
    const type = String.fromCharCode(png[offset + 4], png[offset + 5], png[offset + 6], png[offset + 7]);
    if (type === 'IDAT') {
      const out = new Uint8Array(png.length + chunk.length);
      out.set(png.subarray(0, offset), 0);
      out.set(chunk, offset);
      out.set(png.subarray(offset), offset + chunk.length);
      return out;
    }
    offset += 12 + length;
  }
  return png;
}

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('PNG encoding failed'));
        return;
      }
      blob
        .arrayBuffer()
        .then((buffer) => resolve(new Uint8Array(buffer)))
        .catch(reject);
    }, 'image/png');
  });
}

/**
 * Rasterize a standalone SVG string. The source SVG is authored at 96 dpi, so
 * a 300 dpi export is drawn at 300/96 scale.
 */
export async function svgToPng(
  svg: string,
  width: number,
  height: number,
  requestedDpi: number,
  background: string
): Promise<PngResult> {
  const requestedScale = requestedDpi / 96;
  let scale = requestedScale;
  if (width * scale > MAX_PIXELS_PER_SIDE) scale = MAX_PIXELS_PER_SIDE / width;
  if (height * scale > MAX_PIXELS_PER_SIDE) scale = MAX_PIXELS_PER_SIDE / height;
  const totalPixels = width * scale * height * scale;
  if (totalPixels > MAX_TOTAL_PIXELS) {
    scale *= Math.sqrt(MAX_TOTAL_PIXELS / totalPixels);
  }

  const outputWidth = Math.max(1, Math.round(width * scale));
  const outputHeight = Math.max(1, Math.round(height * scale));

  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('SVG could not be rasterized'));
      image.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = outputWidth;
    canvas.height = outputHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is unavailable');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, outputWidth, outputHeight);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(image, 0, 0, outputWidth, outputHeight);

    return {
      bytes: withDpi(await canvasToPngBytes(canvas), Math.round(scale * 96)),
      width: outputWidth,
      height: outputHeight,
      dpi: Math.round(scale * 96),
      reduced: scale < requestedScale - 0.0001
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
