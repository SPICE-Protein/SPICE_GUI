// A document path handed to the app by the operating system. The root layout
// queues it and navigates to the owning tool; the queue covers the gap between
// the OS event and the page mounting, and a window event delivers it
// immediately when the page is already open.
export const DOCUMENT_OPEN_EVENT = 'spice-open-document';

export type PendingDocumentKind = 'data' | 'figure';

const EXTENSION_KIND: Record<string, PendingDocumentKind> = {
  spicedata: 'data',
  spicefig: 'figure'
};

let pending: { path: string; kind: PendingDocumentKind } | null = null;

/** Which tool owns a path, or null when the extension is not a document. */
export function documentKindOf(path: string): PendingDocumentKind | null {
  const name = path.split(/[\\/]/).pop() ?? path;
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  return EXTENSION_KIND[name.slice(dot + 1).toLowerCase()] ?? null;
}

export function routeForDocument(kind: PendingDocumentKind): string {
  return kind === 'figure' ? '/tools/figure' : '/tools/data';
}

export function requestDocument(path: string): void {
  const kind = documentKindOf(path);
  if (!kind) return;
  pending = { path, kind };
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<string>(DOCUMENT_OPEN_EVENT, { detail: path }));
  }
}

/** Take the queued path only when it belongs to `kind`. */
export function takePendingDocument(kind: PendingDocumentKind): string | null {
  if (pending?.kind !== kind) return null;
  const path = pending.path;
  pending = null;
  return path;
}