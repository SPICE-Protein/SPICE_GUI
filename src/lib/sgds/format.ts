// Small presentation helpers shared by the document browser and save dialog.

export function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size < 0) return '—';
  if (size < 1024) return `${size} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = size / 1024;
  let unit = units[0];
  for (let i = 1; i < units.length && value >= 1024; i += 1) {
    value /= 1024;
    unit = units[i];
  }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${unit}`;
}

export function formatSgdsDate(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function isImageMime(mime: string, name = ''): boolean {
  if (mime.startsWith('image/')) return true;
  return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(name);
}

export function isTextMime(mime: string, name = ''): boolean {
  if (mime.startsWith('text/')) return true;
  if (/json|xml|javascript|yaml|csv|markdown/i.test(mime)) return true;
  return /\.(txt|md|markdown|csv|tsv|json|xml|ya?ml|log|fasta|fa|gb|gbk|gff|bed|vcf|py|r|ts|js|css|html|svg|spiceg|spicep|spicefig|spiceproj|spicedata)$/i.test(
    name,
  );
}

export function isPdfMime(mime: string, name = ''): boolean {
  return mime === 'application/pdf' || /\.pdf$/i.test(name);
}

export function fileExtension(name: string): string {
  const index = name.lastIndexOf('.');
  return index >= 0 ? name.slice(index + 1).toUpperCase() : 'FILE';
}

export function contentDispositionName(header: string, fallback: string): string {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1]);
    } catch {
      return fallback;
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain?.[1] || fallback;
}

export function downloadBlobUrl(bytes: Uint8Array, mime: string): string {
  return URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: mime || 'application/octet-stream' }));
}