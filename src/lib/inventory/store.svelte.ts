// SPICE lab inventory singleton store.
//
// Items live in localStorage as a plain JSON array under
// `spice_inventory_items`. Writes are debounced (400ms) so rapid quantity
// edits do not hammer storage, matching the project store's persistence style.
//
// The store runs in one of two modes. Local mode is the default. When a
// Document Server library is linked (`sharedLibraryId`), that library is the
// source of truth: the first link uploads the desktop items, later reads pull
// the shared rows, and every mutation is mirrored to the server. The local
// snapshot stays as an offline cache.
//
// Rules:
// - No module-scope $effect (illegal outside components). The constructor only
//   hydrates; mutators call persistSoon().
// - A corrupt snapshot is discarded instead of blocking the UI.
import * as m from '$lib/paraglide/messages.js';
import { getSgdsClient, sgdsState } from '$lib/sgds/store.svelte';
import { pushToast } from '$lib/ui/toast.svelte';
import {
  PRIMER_LEGACY_STORAGE_KEY,
  PRIMER_MIGRATION_KEY,
  migrateLegacyPrimers as migrateLegacyPrimerRecords,
} from './primers';
import { inventoryToSgds, sgdsToInventory } from './sgdsSync';
import {
  createInventoryItem,
  normalizeInventoryItem,
  searchInventory,
  validateInventoryFile,
  INVENTORY_FORMAT,
  INVENTORY_VERSION,
  type CreateInventoryItemInput,
  type InventoryFilter,
  type InventoryItem,
  type SpiceInventoryFile
} from './types';

export const INVENTORY_STORAGE_KEY = 'spice_inventory_items';
/** Linked Document Server library; empty means the local-only store. */
export const INVENTORY_SGDS_LIBRARY_KEY = 'spice_inventory_sgds_library';
export const INVENTORY_LOW_THRESHOLD = 1;
const PERSIST_DELAY_MS = 400;

function storage(): Storage | undefined {
  return typeof localStorage === 'undefined' ? undefined : localStorage;
}

function readSharedLibrary(): string {
  try {
    return storage()?.getItem(INVENTORY_SGDS_LIBRARY_KEY) ?? '';
  } catch {
    return '';
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function safeParse(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

class InventoryStore {
  items = $state<InventoryItem[]>([]);
  sharedLibraryId = $state(readSharedLibrary());
  syncing = $state(false);
  syncError = $state<string | null>(null);

  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  /** Mutations run one after another so a quick +/− pair reaches the server
   *  in the order the user made it. */
  private mutationChain: Promise<void> = Promise.resolve();

  constructor() {
    this.hydrate();
    this.migrateLegacyPrimers();
  }

  get shared(): boolean {
    return this.sharedLibraryId !== '';
  }

  get sharedRole(): 'owner' | 'editor' | 'viewer' | null {
    if (!this.sharedLibraryId) return null;
    return sgdsState.libraries.find((library) => library.id === this.sharedLibraryId)?.role ?? null;
  }

  get writable(): boolean {
    return !this.shared || this.sharedRole !== 'viewer';
  }

  private hydrate() {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(INVENTORY_STORAGE_KEY);
    if (!raw) {
      this.items = [];
      return;
    }
    const parsed = safeParse(raw);
    // Current snapshots are a bare array; accept an { items } wrapper too.
    const source = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
        ? ((parsed as { items: unknown[] }).items)
        : null;
    if (!source) {
      console.warn('[inventory] corrupt snapshot - reset');
      localStorage.removeItem(INVENTORY_STORAGE_KEY);
      this.items = [];
      return;
    }
    this.items = source
      .map(entry => normalizeInventoryItem(entry))
      .filter((entry): entry is InventoryItem => entry !== null);
  }

  /** Import primers from the retired Gene Editor LIMS store exactly once. The
   *  legacy key is kept so a bad migration can still be recovered by hand. */
  private migrateLegacyPrimers() {
    if (typeof localStorage === 'undefined') return;
    if (localStorage.getItem(PRIMER_MIGRATION_KEY)) return;
    const raw = localStorage.getItem(PRIMER_LEGACY_STORAGE_KEY);
    if (!raw) return;
    const parsed = safeParse(raw);
    if (!Array.isArray(parsed)) {
      console.warn('[inventory] corrupt primer snapshot - migration skipped');
      return;
    }
    const existing = new Set(this.items.map(item => item.id));
    const additions = migrateLegacyPrimerRecords(parsed).filter(item => !existing.has(item.id));
    if (additions.length > 0) {
      this.items = [...this.items, ...additions];
      this.persistNow();
    }
    localStorage.setItem(PRIMER_MIGRATION_KEY, new Date().toISOString());
  }

  // ---------------- persistence ----------------

  private persistSoon() {
    if (typeof localStorage === 'undefined') return;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistNow();
    }, PERSIST_DELAY_MS);
  }

  /** Flush immediately (lifecycle hooks, tests, export-to-disk flows). */
  persistNow() {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(INVENTORY_STORAGE_KEY, JSON.stringify(this.items));
    } catch {
      // QuotaExceeded: the inventory is a local convenience cache; keep the
      // in-memory state usable and let the caller export explicitly.
    }
  }

  // ---------------- Document Server sync ----------------

  /** Link a library (`''` returns to local-only). The first link uploads the
   *  desktop items when the library has none yet, so the primers and strains
   *  already in use show up on the server web without a manual export. */
  async useLibrary(libraryId: string): Promise<void> {
    if (!libraryId) {
      this.sharedLibraryId = '';
      this.syncError = null;
      try {
        storage()?.removeItem(INVENTORY_SGDS_LIBRARY_KEY);
      } catch {
        // Storage may be unavailable (private browsing); the in-memory mode
        // still switches back to local.
      }
      return;
    }
    this.sharedLibraryId = libraryId;
    try {
      storage()?.setItem(INVENTORY_SGDS_LIBRARY_KEY, libraryId);
    } catch {
      // Non-fatal: linking lasts for this session.
    }
    await this.sync({ uploadLocalWhenEmpty: true });
  }

  /** Pull the shared inventory. Pending writes finish first so the pull does
   *  not undo an optimistic edit that has not reached the server yet. */
  async sync(options: { uploadLocalWhenEmpty?: boolean } = {}): Promise<void> {
    if (!this.sharedLibraryId) return;
    this.syncing = true;
    this.syncError = null;
    const libraryId = this.sharedLibraryId;
    try {
      if (!sgdsState.connected) throw new Error(m.invSyncOffline());
      await this.mutationChain;
      let remote = await this.fetchRemote(libraryId);
      if (!remote.length && options.uploadLocalWhenEmpty && this.items.length) {
        const count = this.items.length;
        await getSgdsClient().importInventory(
          libraryId,
          this.items.map((item) => inventoryToSgds(item, { keepId: true })),
        );
        remote = await this.fetchRemote(libraryId);
        pushToast('success', m.invSyncUploadedTitle(), m.invSyncUploadedBody({ count: String(count) }));
      }
      if (this.sharedLibraryId !== libraryId) return;
      this.items = remote;
      this.persistNow();
    } catch (error) {
      this.syncError = errorText(error);
    } finally {
      this.syncing = false;
    }
  }

  private async fetchRemote(libraryId: string): Promise<InventoryItem[]> {
    const rows = await getSgdsClient().listInventory(libraryId);
    return rows
      .map((row) => sgdsToInventory(row))
      .filter((item): item is InventoryItem => item !== null);
  }

  private queue(task: () => Promise<unknown>): void {
    this.mutationChain = this.mutationChain
      .then(task)
      .then(() => {
        this.syncError = null;
      })
      .catch((error) => {
        this.syncError = errorText(error);
        pushToast('error', m.invSyncFailedTitle(), errorText(error));
        // Reconcile with the server after a failed write. Deferred so this
        // pull runs after the chain settles instead of awaiting itself.
        setTimeout(() => {
          if (this.sharedLibraryId) void this.sync();
        }, 0);
      });
  }

  private pushCreate(item: InventoryItem): void {
    if (!this.shared || !this.writable) return;
    if (!sgdsState.connected) {
      this.syncError = m.invSyncOffline();
      return;
    }
    const libraryId = this.sharedLibraryId;
    this.queue(async () => {
      await getSgdsClient().createInventoryItem(libraryId, inventoryToSgds(item, { keepId: true }));
    });
  }

  private pushUpdate(item: InventoryItem): void {
    if (!this.shared || !this.writable) return;
    if (!sgdsState.connected) {
      this.syncError = m.invSyncOffline();
      return;
    }
    this.queue(async () => {
      const { id: _id, ...body } = inventoryToSgds(item);
      await getSgdsClient().updateInventoryItem(item.id, body);
    });
  }

  private pushDelete(id: string): void {
    if (!this.shared || !this.writable) return;
    if (!sgdsState.connected) {
      this.syncError = m.invSyncOffline();
      return;
    }
    this.queue(async () => {
      await getSgdsClient().deleteInventoryItem(id);
    });
  }

  private pushAll(items: InventoryItem[]): void {
    if (!this.shared || !this.writable || !items.length) return;
    if (!sgdsState.connected) {
      this.syncError = m.invSyncOffline();
      return;
    }
    const libraryId = this.sharedLibraryId;
    this.queue(async () => {
      await getSgdsClient().importInventory(
        libraryId,
        items.map((item) => inventoryToSgds(item, { keepId: true })),
      );
    });
  }

  // ---------------- reads ----------------

  getById(id: string): InventoryItem | null {
    return this.items.find(item => item.id === id) ?? null;
  }

  search(query: string, filters: InventoryFilter = {}): InventoryItem[] {
    return searchInventory(this.items, query, filters);
  }

  // ---------------- mutations ----------------

  addItem(partial: CreateInventoryItemInput = {}): InventoryItem {
    const item = createInventoryItem(partial);
    this.items = [...this.items, item];
    this.persistSoon();
    this.pushCreate(item);
    return item;
  }

  updateItem(id: string, patch: Partial<InventoryItem>): InventoryItem | null {
    const index = this.items.findIndex(item => item.id === id);
    if (index < 0) return null;
    const current = this.items[index];
    const next = normalizeInventoryItem({
      ...current,
      ...patch,
      id: current.id,
      createdAt: current.createdAt,
      updatedAt: new Date().toISOString()
    });
    if (!next) return null;
    const items = [...this.items];
    items[index] = next;
    this.items = items;
    this.persistSoon();
    this.pushUpdate(next);
    return next;
  }

  removeItem(id: string): boolean {
    if (!this.items.some(item => item.id === id)) return false;
    this.items = this.items.filter(item => item.id !== id);
    this.persistSoon();
    this.pushDelete(id);
    return true;
  }

  /** Relative stock change. Quantity is clamped at zero. Archived and
   *  quarantined items keep their status; everything else follows stock:
   *  <= 0 depleted, <= threshold low, otherwise available. */
  adjustQuantity(id: string, delta: number, opts: { lowThreshold?: number } = {}): InventoryItem | null {
    const current = this.getById(id);
    if (!current) return null;
    const threshold =
      typeof opts.lowThreshold === 'number' && Number.isFinite(opts.lowThreshold)
        ? opts.lowThreshold
        : INVENTORY_LOW_THRESHOLD;
    const step = Number.isFinite(delta) ? delta : 0;
    const quantity = Math.max(0, current.quantity + step);
    let status = current.status;
    if (status !== 'archived' && status !== 'quarantine') {
      status = quantity <= 0 ? 'depleted' : quantity <= threshold ? 'low' : 'available';
    }
    return this.updateItem(id, { quantity, status });
  }

  // ---------------- import / export ----------------

  /** Replace the current inventory with a validated file or bare item array. */
  importText(text: string): { ok: boolean; error?: string; added?: number } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    const result = validateInventoryFile(parsed);
    if (!result.ok) return { ok: false, error: result.error };
    this.items = result.file.items;
    this.persistNow();
    this.pushAll(this.items);
    return { ok: true, added: this.items.length };
  }

  exportText(name = 'Inventory'): string {
    const now = new Date().toISOString();
    const file: SpiceInventoryFile = {
      format: INVENTORY_FORMAT,
      version: INVENTORY_VERSION,
      meta: { name: name.trim() || 'Inventory', createdAt: now, updatedAt: now },
      items: this.items
    };
    return JSON.stringify(file, null, 2);
  }
}

export const inventoryStore = new InventoryStore();
