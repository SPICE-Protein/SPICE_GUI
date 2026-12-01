// A `.spicedata` path received from the operating system. The root layout
// queues it and navigates to Data Studio; the queue covers the gap between the
// operating-system event and the page mounting, and a window event delivers it
// immediately when the page is already open.
export const DATA_OPEN_EVENT = 'spice-open-data-document';

let pendingPath: string | null = null;

export function requestDataDocument(path: string): void {
  pendingPath = path;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<string>(DATA_OPEN_EVENT, { detail: path }));
  }
}

export function takePendingDataPath(): string | null {
  const path = pendingPath;
  pendingPath = null;
  return path;
}