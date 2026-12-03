// Shared Document Server connection state. Settings writes it; the navigation
// tab and /documents page read it. Credentials persist in localStorage so the
// connection survives a restart, and a failed refresh leaves the tab in place
// with the server error visible.
import { SgdsClient, normalizeSgdsBaseUrl } from './client';
import type { SgdsLibrary, SgdsServerInfo } from './types';

const KEY_BASE = 'spice_sgds_base_url';
const KEY_TOKEN = 'spice_sgds_token';
const KEY_LIBRARY = 'spice_sgds_library';

function storage(): Storage | undefined {
  return typeof localStorage === 'undefined' ? undefined : localStorage;
}

function readBase(): string {
  return normalizeSgdsBaseUrl(storage()?.getItem(KEY_BASE) ?? '');
}

function readToken(): string {
  return storage()?.getItem(KEY_TOKEN) ?? '';
}

// Save the pair as soon as Connect is pressed, not only after the server
// answers. A lab server is often down or unreachable on first setup, and
// losing the address and token on restart forces the whole paste again.
function writeCredentials(baseUrl: string, token: string): void {
  const store = storage();
  if (!store) return;
  if (baseUrl) store.setItem(KEY_BASE, baseUrl);
  else store.removeItem(KEY_BASE);
  if (token) store.setItem(KEY_TOKEN, token);
  else store.removeItem(KEY_TOKEN);
}

export const sgdsState = $state({
  baseUrl: readBase(),
  token: readToken(),
  configured: false,
  connecting: false,
  connected: false,
  server: null as SgdsServerInfo | null,
  libraries: [] as SgdsLibrary[],
  selectedLibraryId: storage()?.getItem(KEY_LIBRARY) ?? '',
  error: null as string | null,
});

let activeClient: SgdsClient | null = null;
let initPromise: Promise<boolean> | null = null;

sgdsState.configured = !!sgdsState.baseUrl && !!sgdsState.token;

export function getSgdsClient(): SgdsClient {
  if (!activeClient) activeClient = new SgdsClient(sgdsState.baseUrl, sgdsState.token);
  return activeClient;
}

export function currentSgdsLibrary(): SgdsLibrary | null {
  return sgdsState.libraries.find((library) => library.id === sgdsState.selectedLibraryId) ?? null;
}

export function selectSgdsLibrary(id: string): void {
  sgdsState.selectedLibraryId = id;
  const store = storage();
  if (store) {
    if (id) store.setItem(KEY_LIBRARY, id);
    else store.removeItem(KEY_LIBRARY);
  }
}

function applyLibraries(libraries: SgdsLibrary[]): void {
  sgdsState.libraries = libraries;
  const saved = sgdsState.selectedLibraryId;
  if (saved && libraries.some((library) => library.id === saved)) return;
  selectSgdsLibrary(libraries[0]?.id ?? '');
}

export async function connectSgds(baseUrl: string, token: string): Promise<boolean> {
  const base = normalizeSgdsBaseUrl(baseUrl);
  const trimmed = token.trim();
  sgdsState.baseUrl = base;
  sgdsState.token = trimmed;
  sgdsState.configured = false;
  sgdsState.connecting = true;
  sgdsState.connected = false;
  sgdsState.error = null;
  writeCredentials(base, trimmed);
  activeClient = new SgdsClient(base, trimmed);
  try {
    if (!base) throw new Error('server URL is empty');
    if (!trimmed) throw new Error('token is empty');
    const server = await activeClient.serverInfo();
    const libraries = await activeClient.listLibraries();
    sgdsState.server = server;
    applyLibraries(libraries);
    sgdsState.connected = true;
    sgdsState.configured = true;
    return true;
  } catch (error) {
    sgdsState.error = error instanceof Error ? error.message : String(error);
    sgdsState.configured = !!base && !!trimmed;
    return false;
  } finally {
    sgdsState.connecting = false;
  }
}

export async function refreshSgds(): Promise<boolean> {
  if (!sgdsState.baseUrl || !sgdsState.token) return false;
  return connectSgds(sgdsState.baseUrl, sgdsState.token);
}

export function disconnectSgds(): void {
  activeClient = null;
  initPromise = null;
  sgdsState.baseUrl = '';
  sgdsState.token = '';
  sgdsState.configured = false;
  sgdsState.connected = false;
  sgdsState.server = null;
  sgdsState.libraries = [];
  sgdsState.selectedLibraryId = '';
  sgdsState.error = null;
  const store = storage();
  store?.removeItem(KEY_BASE);
  store?.removeItem(KEY_TOKEN);
  store?.removeItem(KEY_LIBRARY);
}

/** Restore the saved connection once per session. Failures are reported in
 *  state, not thrown, so the shell can keep rendering. */
export function initSgds(): Promise<boolean> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (!sgdsState.baseUrl || !sgdsState.token) return false;
    return connectSgds(sgdsState.baseUrl, sgdsState.token);
  })();
  return initPromise;
}