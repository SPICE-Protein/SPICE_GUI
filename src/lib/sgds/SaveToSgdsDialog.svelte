<script lang="ts">
  import { Server, Upload, X } from 'lucide-svelte';
  import { goto } from '$app/navigation';
  import { pushToast } from '$lib/ui/toast.svelte.ts';
  import { getSgdsClient, selectSgdsLibrary, sgdsState } from './store.svelte';
  import type { SgdsDocument, SgdsFolder } from './types';
  import { m } from './i18n';

  let {
    name,
    mime,
    bytes,
    onclose,
    onsaved,
  }: {
    name: string;
    mime: string;
    bytes: Uint8Array;
    onclose: () => void;
    onsaved?: (document: SgdsDocument) => void;
  } = $props();

  interface FolderRow extends SgdsFolder {
    depth: number;
  }

  let fileName = $state('');
  let seeded = false;
  let folderId = $state('');
  let folders = $state<FolderRow[]>([]);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let loadedLibrary = '';

  function flatten(rows: SgdsFolder[], depth = 0): FolderRow[] {
    const output: FolderRow[] = [];
    for (const row of rows) {
      output.push({ ...row, depth });
      output.push(...flatten(row.children ?? [], depth + 1));
    }
    return output;
  }

  $effect(() => {
    if (!seeded) {
      fileName = name;
      seeded = true;
    }
  });

  $effect(() => {
    const id = sgdsState.selectedLibraryId;
    if (!sgdsState.configured || !id || id === loadedLibrary) return;
    loadedLibrary = id;
    void loadFolders();
  });

  async function loadFolders(): Promise<void> {
    if (!sgdsState.selectedLibraryId) return;
    try {
      const tree = await getSgdsClient().tree(sgdsState.selectedLibraryId);
      folders = flatten(tree.folders);
      folderId = '';
    } catch (errorValue) {
      error = errorValue instanceof Error ? errorValue.message : String(errorValue);
    }
  }

  function selectLibrary(event: Event): void {
    selectSgdsLibrary((event.currentTarget as HTMLSelectElement).value);
  }

  async function save(): Promise<void> {
    const clean = fileName.trim();
    if (!clean || !sgdsState.selectedLibraryId) return;
    busy = true;
    error = null;
    try {
      const document = await getSgdsClient().uploadDocument(sgdsState.selectedLibraryId, {
        name: clean,
        mime,
        bytes,
        folderId: folderId || null,
      });
      pushToast('success', m.sgdsSavedToServer(), clean);
      onsaved?.(document);
      onclose();
    } catch (errorValue) {
      error = errorValue instanceof Error ? errorValue.message : String(errorValue);
    } finally {
      busy = false;
    }
  }
</script>

<div class="save-backdrop" role="presentation" onclick={onclose}>
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="save-dialog pix-panel" data-testid="sgds-save-dialog" onclick={(event) => event.stopPropagation()}>
    <div class="save-head">
      <span><Server size={14} /> {m.sgdsSaveToServer()}</span>
      <button class="save-close" onclick={onclose} aria-label={m.sgdsCancel()}><X size={14} /></button>
    </div>

    {#if !sgdsState.configured}
      <div class="save-empty">
        <span>{m.sgdsNoServer()}</span>
        <button class="pix-btn ok" onclick={() => goto('/settings')}>{m.sgdsGoSettings()}</button>
      </div>
    {:else}
      <label>
        <span>{m.sgdsLibrary()}</span>
        <select class="pix-select" data-testid="sgds-save-library" value={sgdsState.selectedLibraryId} onchange={selectLibrary}>
          {#each sgdsState.libraries as library (library.id)}
            <option value={library.id}>{library.name}</option>
          {/each}
        </select>
      </label>

      <label>
        <span>{m.sgdsChooseFolder()}</span>
        <select class="pix-select" data-testid="sgds-save-folder" bind:value={folderId}>
          <option value="">{m.sgdsRoot()}</option>
          {#each folders as folder (folder.id)}
            <option value={folder.id}>{'· '.repeat(folder.depth)}{folder.name}</option>
          {/each}
        </select>
      </label>

      <label>
        <span>{m.sgdsFileName()}</span>
        <input class="pix-input" data-testid="sgds-save-name" bind:value={fileName} />
      </label>

      {#if error}<div class="save-error">{error}</div>{/if}

      <div class="save-actions">
        <button class="pix-btn tiny" data-testid="sgds-save-cancel" onclick={onclose}>{m.sgdsCancel()}</button>
        <button class="pix-btn ok tiny" data-testid="sgds-save-confirm" onclick={save} disabled={busy || !fileName.trim()}>
          <Upload size={12} /> {busy ? m.sgdsUploading() : m.sgdsSave()}
        </button>
      </div>
    {/if}
  </div>
</div>

<style>
  .save-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.58);
    z-index: 5000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    font-family: var(--pix-font);
  }
  .save-dialog {
    width: min(460px, 100%);
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    border-width: 2px;
    box-sizing: border-box;
  }
  .save-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    color: var(--pix-accent-2);
    font-size: 11px;
    font-weight: bold;
  }
  .save-head > span { display: inline-flex; align-items: center; gap: 6px; }
  .save-close {
    border: 0;
    background: transparent;
    color: var(--pix-fg-dim);
    cursor: pointer;
    padding: 2px;
  }
  .save-dialog label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    color: var(--pix-fg-dim);
    font-size: 9px;
  }
  .save-dialog label input,
  .save-dialog label select {
    width: 100%;
    box-sizing: border-box;
    padding: 4px 6px;
    font-size: 10px;
  }
  .save-actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }
  .save-actions button { display: inline-flex; align-items: center; gap: 4px; padding: 3px 12px !important; font-size: 9px !important; }
  .save-empty {
    display: flex;
    flex-direction: column;
    gap: 10px;
    align-items: flex-start;
    color: var(--pix-fg-dim);
    font-size: 10px;
  }
  .save-error {
    color: #ff8d85;
    font-size: 9px;
    word-break: break-word;
  }
</style>