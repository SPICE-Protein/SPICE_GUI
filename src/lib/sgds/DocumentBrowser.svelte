<script lang="ts">
  import { onDestroy } from 'svelte';
  import {
    ChevronRight,
    Download,
    FileText,
    Folder,
    FolderOpen,
    FolderPlus,
    Image as ImageIcon,
    Lock,
    LockOpen,
    Move,
    Pencil,
    RefreshCw,
    RotateCcw,
    Search,
    Trash2,
    Upload,
    X,
  } from 'lucide-svelte';
  import { backend } from '$lib/backend/api';
  import { pushToast } from '$lib/ui/toast.svelte.ts';
  import { getSgdsClient, selectSgdsLibrary, sgdsState } from './store.svelte';
  import type {
    SgdsDocument,
    SgdsDocumentVersion,
    SgdsFolder,
    SgdsFolderTree,
  } from './types';
  import {
    contentDispositionName,
    fileExtension,
    formatBytes,
    formatSgdsDate,
    isImageMime,
    isTextMime,
  } from './format';
  import { m } from './i18n';

  interface FolderRow extends SgdsFolder {
    depth: number;
  }

  let tree = $state<SgdsFolderTree | null>(null);
  let documents = $state<SgdsDocument[]>([]);
  let currentFolderId = $state<string | null>(null);
  let search = $state('');
  let loading = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);

  let selected = $state<SgdsDocument | null>(null);
  let previewUrl = $state<string | null>(null);
  let previewText = $state<string | null>(null);
  let previewError = $state<string | null>(null);
  let previewTooLarge = $state(false);
  let previewLoading = $state(false);
  let previewSeq = 0;

  let noteBuf = $state('');
  let versions = $state<SgdsDocumentVersion[]>([]);
  let versionsOpen = $state(false);

  let editing = $state(false);
  let editText = $state('');
  let editDirty = $state(false);
  let lockHeader = $state<string | null>(null);
  let lockDocId = $state<string | null>(null);
  let saving = $state(false);
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  let modal = $state<'new-folder' | 'rename' | 'move' | null>(null);
  let modalValue = $state('');
  let moveTarget = $state('');

  let fileInput = $state<HTMLInputElement | null>(null);
  let replaceInput = $state<HTMLInputElement | null>(null);
  let activeLibraryId = '';
  let searchTimer: ReturnType<typeof setTimeout> | null = null;

  const flatFolders = $derived(flatten(tree?.folders ?? [], 0));
  const childFolders = $derived(flatFolders.filter((folder) => folder.parent_id === currentFolderId));
  const currentFolder = $derived(flatFolders.find((folder) => folder.id === currentFolderId) ?? null);
  const clientReady = $derived(sgdsState.configured);

  function flatten(folders: SgdsFolder[], depth: number): FolderRow[] {
    const rows: FolderRow[] = [];
    for (const folder of folders) {
      rows.push({ ...folder, depth });
      rows.push(...flatten(folder.children ?? [], depth + 1));
    }
    return rows;
  }

  function report(errorValue: unknown, fallback: string): void {
    error = errorValue instanceof Error ? errorValue.message : String(errorValue);
    pushToast('error', fallback, error);
  }

  function selectLibrary(event: Event): void {
    selectSgdsLibrary((event.currentTarget as HTMLSelectElement).value);
  }

  $effect(() => {
    const id = sgdsState.selectedLibraryId;
    if (!id || id === activeLibraryId) return;
    activeLibraryId = id;
    currentFolderId = null;
    search = '';
    void clearSelection();
    void loadAll();
  });

  async function loadAll(): Promise<void> {
    if (!activeLibraryId) return;
    loading = true;
    error = null;
    try {
      const client = getSgdsClient();
      const [nextTree, page] = await Promise.all([
        client.tree(activeLibraryId),
        client.listDocuments(activeLibraryId, {
          folderId: currentFolderId ?? 'root',
          sort: 'name',
          order: 'asc',
          limit: 500,
        }),
      ]);
      tree = nextTree;
      documents = page.documents;
      if (selected) {
        const fresh = page.documents.find((doc) => doc.id === selected?.id);
        if (fresh) selected = fresh;
      }
    } catch (errorValue) {
      report(errorValue, m.sgdsLoadFailed());
    } finally {
      loading = false;
    }
  }

  async function loadDocuments(): Promise<void> {
    if (!activeLibraryId) return;
    loading = true;
    error = null;
    try {
      const page = await getSgdsClient().listDocuments(activeLibraryId, {
        folderId: search.trim() ? undefined : currentFolderId ?? 'root',
        query: search.trim() || undefined,
        sort: 'name',
        order: 'asc',
        limit: 500,
      });
      documents = page.documents;
    } catch (errorValue) {
      report(errorValue, m.sgdsLoadFailed());
    } finally {
      loading = false;
    }
  }

  function openFolder(id: string | null): void {
    currentFolderId = id;
    search = '';
    void loadDocuments();
  }

  function onSearchInput(event: Event): void {
    search = (event.currentTarget as HTMLInputElement).value;
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void loadDocuments(), 250);
  }

  function revokePreview(): void {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  }

  async function selectDocument(doc: SgdsDocument): Promise<void> {
    if (selected?.id === doc.id) return;
    if (editing && lockDocId !== doc.id) {
      if (editDirty && !confirm(m.sgdsDiscardEdit())) return;
      await releaseEdit(true);
    }
    selected = doc;
    noteBuf = doc.note;
    versions = [];
    versionsOpen = false;
    previewText = null;
    previewError = null;
    previewTooLarge = false;
    revokePreview();
    void loadPreview(doc);
    void loadVersions(doc);
  }

  async function clearSelection(): Promise<void> {
    if (editing) await releaseEdit(true);
    selected = null;
    previewText = null;
    previewError = null;
    versions = [];
    noteBuf = '';
    revokePreview();
  }

  async function loadPreview(doc: SgdsDocument): Promise<void> {
    const seq = ++previewSeq;
    previewLoading = true;
    previewError = null;
    previewTooLarge = false;
    previewText = null;
    revokePreview();
    try {
      const content = await getSgdsClient().downloadContent(doc.id);
      if (seq !== previewSeq) return;
      if (isImageMime(doc.mime, doc.name)) {
        previewUrl = URL.createObjectURL(
          new Blob([content.bytes.slice().buffer as ArrayBuffer], { type: doc.mime || content.contentType }),
        );
      } else if (isTextMime(doc.mime, doc.name)) {
        if (content.bytes.length > 400_000) previewTooLarge = true;
        else previewText = new TextDecoder().decode(content.bytes);
      }
    } catch (errorValue) {
      if (seq === previewSeq) {
        previewError = errorValue instanceof Error ? errorValue.message : String(errorValue);
      }
    } finally {
      if (seq === previewSeq) previewLoading = false;
    }
  }

  async function loadVersions(doc: SgdsDocument): Promise<void> {
    try {
      const rows = await getSgdsClient().listVersions(doc.id);
      if (selected?.id === doc.id) versions = rows;
    } catch {
      versions = [];
    }
  }

  async function uploadFiles(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length || !activeLibraryId) return;
    busy = true;
    try {
      const client = getSgdsClient();
      for (const file of files) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await client.uploadDocument(activeLibraryId, {
          name: file.name,
          mime: file.type || 'application/octet-stream',
          bytes,
          folderId: currentFolderId,
        });
      }
      pushToast('success', m.sgdsUploaded(), files.map((file) => file.name).join(', '));
      await loadAll();
      if (search.trim()) await loadDocuments();
    } catch (errorValue) {
      report(errorValue, m.sgdsUploadFailed());
    } finally {
      busy = false;
    }
  }

  async function createFolder(): Promise<void> {
    const name = modalValue.trim();
    if (!name || !activeLibraryId) return;
    busy = true;
    try {
      await getSgdsClient().createFolder(activeLibraryId, name, currentFolderId);
      modal = null;
      modalValue = '';
      pushToast('success', m.sgdsFolderCreated(), name);
      await loadAll();
    } catch (errorValue) {
      report(errorValue, m.sgdsActionFailed());
    } finally {
      busy = false;
    }
  }

  function openModal(kind: 'new-folder' | 'rename' | 'move'): void {
    modal = kind;
    if (kind === 'new-folder') modalValue = '';
    if (kind === 'rename') modalValue = selected?.name ?? '';
    if (kind === 'move') moveTarget = selected?.folder_id ?? '';
  }

  async function submitModal(): Promise<void> {
    if (modal === 'new-folder') return createFolder();
    if (modal === 'rename' && selected) {
      const name = modalValue.trim();
      if (!name) return;
      busy = true;
      try {
        selected = await getSgdsClient().updateDocument(selected.id, { name });
        modal = null;
        pushToast('success', m.sgdsRenamed(), name);
        await loadAll();
      } catch (errorValue) {
        report(errorValue, m.sgdsActionFailed());
      } finally {
        busy = false;
      }
      return;
    }
    if (modal === 'move' && selected) {
      busy = true;
      try {
        selected = await getSgdsClient().updateDocument(selected.id, {
          folder_id: moveTarget || null,
        });
        modal = null;
        pushToast('success', m.sgdsMoved(), selected.name);
        await loadAll();
      } catch (errorValue) {
        report(errorValue, m.sgdsActionFailed());
      } finally {
        busy = false;
      }
    }
  }

  async function saveNote(): Promise<void> {
    if (!selected) return;
    busy = true;
    try {
      selected = await getSgdsClient().updateDocument(selected.id, { note: noteBuf });
      pushToast('success', m.sgdsNote(), m.sgdsSaveNote());
    } catch (errorValue) {
      report(errorValue, m.sgdsActionFailed());
    } finally {
      busy = false;
    }
  }

  async function download(doc: SgdsDocument, version?: number): Promise<void> {
    busy = true;
    try {
      const content = version
        ? await getSgdsClient().downloadVersion(doc.id, version)
        : await getSgdsClient().downloadContent(doc.id);
      const name = contentDispositionName(content.contentDisposition, doc.name);
      const result = await backend.saveExport(name, content.bytes);
      if (result.error) throw new Error(result.error);
    } catch (errorValue) {
      report(errorValue, m.sgdsActionFailed());
    } finally {
      busy = false;
    }
  }

  async function deleteDocument(): Promise<void> {
    if (!selected) return;
    if (!confirm(m.sgdsDeleteConfirm({ name: selected.name }))) return;
    busy = true;
    try {
      await getSgdsClient().deleteDocument(selected.id);
      pushToast('success', m.sgdsDeleted(), selected.name);
      await clearSelection();
      await loadAll();
    } catch (errorValue) {
      report(errorValue, m.sgdsActionFailed());
    } finally {
      busy = false;
    }
  }

  async function deleteFolder(folder: FolderRow, event: MouseEvent): Promise<void> {
    event.stopPropagation();
    if (!confirm(m.sgdsDeleteFolderConfirm({ name: folder.name }))) return;
    busy = true;
    try {
      await getSgdsClient().deleteFolder(folder.id, true);
      pushToast('success', m.sgdsDeleted(), folder.name);
      if (currentFolderId === folder.id) currentFolderId = null;
      await clearSelection();
      await loadAll();
    } catch (errorValue) {
      report(errorValue, m.sgdsActionFailed());
    } finally {
      busy = false;
    }
  }

  async function acquireLock(doc: SgdsDocument): Promise<boolean> {
    if (lockHeader && lockDocId === doc.id) return true;
    if (lockHeader && lockDocId !== doc.id) await releaseEdit(true);
    busy = true;
    try {
      const result = await getSgdsClient().acquireLock(doc.id);
      lockHeader = result.lockHeader;
      lockDocId = doc.id;
      selected = doc;
      startHeartbeat();
      pushToast('success', m.sgdsLockAcquired(), doc.name);
      await loadAll();
      return true;
    } catch (errorValue) {
      report(errorValue, m.sgdsLockFailed());
      return false;
    } finally {
      busy = false;
    }
  }

  async function startEditing(): Promise<void> {
    if (!selected) return;
    if (!(await acquireLock(selected))) return;
    editing = true;
    editDirty = false;
    if (previewText !== null) editText = previewText;
    else if (isTextMime(selected.mime, selected.name)) {
      try {
        const content = await getSgdsClient().downloadContent(selected.id);
        editText = new TextDecoder().decode(content.bytes);
        previewText = editText;
      } catch (errorValue) {
        report(errorValue, m.sgdsActionFailed());
      }
    } else {
      editText = '';
    }
  }

  async function releaseEdit(force = false): Promise<void> {
    if (!editing && !lockHeader) return;
    if (!force && editDirty && !confirm(m.sgdsDiscardEdit())) return;
    stopHeartbeat();
    const docId = lockDocId;
    const header = lockHeader;
    lockHeader = null;
    lockDocId = null;
    editing = false;
    editDirty = false;
    editText = '';
    if (docId && header) {
      try {
        await getSgdsClient().releaseLock(docId, header);
        pushToast('info', m.sgdsLockReleased(), '');
      } catch (errorValue) {
        report(errorValue, m.sgdsActionFailed());
      }
    }
    await loadAll();
  }

  function startHeartbeat(): void {
    stopHeartbeat();
    heartbeat = setInterval(async () => {
      if (!lockHeader || !lockDocId) return;
      try {
        await getSgdsClient().heartbeatLock(lockDocId, lockHeader);
      } catch {
        lockHeader = null;
        lockDocId = null;
        editing = false;
        pushToast('error', m.sgdsLockLost(), '');
      }
    }, 60_000);
  }

  function stopHeartbeat(): void {
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = null;
  }

  async function saveText(): Promise<void> {
    if (!selected || !lockHeader) return;
    saving = true;
    try {
      const bytes = new TextEncoder().encode(editText);
      selected = await getSgdsClient().replaceContent(
        selected,
        bytes,
        selected.mime || 'text/plain',
        lockHeader,
      );
      previewText = editText;
      editDirty = false;
      pushToast('success', m.sgdsSaveContent(), selected.name);
      await loadVersions(selected);
      await loadAll();
    } catch (errorValue) {
      const message = errorValue instanceof Error ? errorValue.message : String(errorValue);
      report(
        message.includes('412') || message.toLowerCase().includes('changed')
          ? m.sgdsLockVersionChanged()
          : errorValue,
        m.sgdsActionFailed(),
      );
    } finally {
      saving = false;
    }
  }

  async function replaceFile(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || !selected || !lockHeader) return;
    saving = true;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      selected = await getSgdsClient().replaceContent(
        selected,
        bytes,
        file.type || selected.mime || 'application/octet-stream',
        lockHeader,
        file.name,
      );
      await loadVersions(selected);
      await loadPreview(selected);
      await loadAll();
      pushToast('success', m.sgdsUploaded(), file.name);
    } catch (errorValue) {
      const message = errorValue instanceof Error ? errorValue.message : String(errorValue);
      report(
        message.includes('412') || message.toLowerCase().includes('changed')
          ? m.sgdsLockVersionChanged()
          : errorValue,
        m.sgdsUploadFailed(),
      );
    } finally {
      saving = false;
    }
  }

  async function restoreVersion(version: number): Promise<void> {
    if (!selected) return;
    if (!confirm(m.sgdsRestoreConfirm())) return;
    if (!lockHeader) {
      if (!(await acquireLock(selected))) return;
    }
    if (!selected || !lockHeader) return;
    busy = true;
    try {
      selected = await getSgdsClient().restoreVersion(selected, version, lockHeader);
      await loadPreview(selected);
      await loadVersions(selected);
      await loadAll();
      pushToast('success', m.sgdsRestore(), m.sgdsVersionN({ n: version }));
    } catch (errorValue) {
      report(errorValue, m.sgdsActionFailed());
    } finally {
      busy = false;
    }
  }

  function lockLabel(doc: SgdsDocument): string | null {
    if (!doc.lock) return null;
    return m.sgdsLockedBy({ name: doc.lock.user?.display_name ?? '?' });
  }

  function onDestroyCleanup(): void {
    stopHeartbeat();
    if (lockHeader && lockDocId) {
      void getSgdsClient().releaseLock(lockDocId, lockHeader).catch(() => {});
    }
    revokePreview();
    if (searchTimer) clearTimeout(searchTimer);
  }

  onDestroy(onDestroyCleanup);
</script>

<div class="sgds-browser" data-testid="sgds-browser">
  <header class="sgds-toolbar">
    <label class="sgds-library-picker">
      <span>{m.sgdsLibrary()}</span>
      <select
        class="pix-select"
        data-testid="sgds-library-select"
        value={sgdsState.selectedLibraryId}
        onchange={selectLibrary}
        disabled={!sgdsState.libraries.length}
      >
        {#each sgdsState.libraries as library (library.id)}
          <option value={library.id}>{library.name}</option>
        {/each}
      </select>
    </label>

    <div class="sgds-search">
      <Search size={12} />
      <input
        data-testid="sgds-search"
        type="search"
        value={search}
        oninput={onSearchInput}
        placeholder={m.sgdsSearchFiles()}
      />
    </div>

    <span class="sgds-grow"></span>

    <button class="pix-btn tiny" data-testid="sgds-new-folder" onclick={() => openModal('new-folder')} disabled={!clientReady || busy}>
      <FolderPlus size={12} /> {m.sgdsNewFolder()}
    </button>
    <button class="pix-btn ok tiny" data-testid="sgds-upload" onclick={() => fileInput?.click()} disabled={!clientReady || busy}>
      <Upload size={12} /> {busy ? m.sgdsUploading() : m.sgdsUpload()}
    </button>
    <button class="pix-btn tiny" data-testid="sgds-refresh" onclick={() => void loadAll()} disabled={loading}>
      <RefreshCw size={12} class={loading ? 'spin' : ''} /> {m.sgdsRefresh()}
    </button>
    <input
      class="sgds-hidden-input"
      data-testid="sgds-file-input"
      type="file"
      multiple
      bind:this={fileInput}
      onchange={uploadFiles}
    />
  </header>

  {#if error}
    <div class="sgds-banner-error" data-testid="sgds-error">{error}</div>
  {/if}

  <div class="sgds-columns">
    <aside class="sgds-tree">
      <button class="sgds-tree-row" class:active={currentFolderId === null} data-testid="sgds-folder-root" onclick={() => openFolder(null)}>
        <ChevronRight size={11} />
        <FolderOpen size={12} />
        <span>{m.sgdsRoot()}</span>
      </button>
      {#each flatFolders as folder (folder.id)}
        <div class="sgds-tree-line" style="padding-left: {folder.depth * 12}px">
          <button
            class="sgds-tree-row"
            class:active={currentFolderId === folder.id}
            data-testid="sgds-folder-{folder.id}"
            onclick={() => openFolder(folder.id)}
            title={folder.name}
          >
            <span class="sgds-indent"></span>
            {#if currentFolderId === folder.id}
              <FolderOpen size={12} />
            {:else}
              <Folder size={12} />
            {/if}
            <span class="sgds-tree-name">{folder.name}</span>
            <span class="sgds-count">{folder.document_count ?? 0}</span>
          </button>
          <button class="sgds-tree-del" title={m.sgdsDelete()} onclick={(event) => deleteFolder(folder, event)}>
            <Trash2 size={10} />
          </button>
        </div>
      {/each}
    </aside>

    <section class="sgds-list">
      <div class="sgds-list-head">
        <span>{currentFolder ? currentFolder.name : m.sgdsRoot()}</span>
        <span class="sgds-dim">{documents.length}</span>
      </div>

      {#if !documents.length && !childFolders.length && !loading}
        <div class="sgds-empty">
          <FileText size={20} />
          <span>{search.trim() ? m.sgdsNoResults() : m.sgdsNoDocuments()}</span>
          {#if !search.trim()}<small>{m.sgdsEmptyFilesHint()}</small>{/if}
        </div>
      {:else}
        <div class="sgds-table-wrap">
          {#if !search.trim()}
            {#each childFolders as folder (folder.id)}
              <div
                class="sgds-folder-row"
                data-testid="sgds-folder-row-{folder.id}"
                role="button"
                tabindex="0"
                onclick={() => openFolder(folder.id)}
                onkeydown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openFolder(folder.id);
                  }
                }}
              >
                <span class="sgds-file-chip folder"><Folder size={13} /></span>
                <span class="sgds-file-name">{folder.name}</span>
                <span class="sgds-file-meta">{m.sgdsOpenFolder()}</span>
                <span></span>
                <span></span>
              </div>
            {/each}
          {/if}
          {#each documents as doc (doc.id)}
            <div
              class="sgds-doc-row"
              class:selected={selected?.id === doc.id}
              data-testid="sgds-doc-{doc.id}"
              role="button"
              tabindex="0"
              onclick={() => void selectDocument(doc)}
              onkeydown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  void selectDocument(doc);
                }
              }}
            >
              <span class="sgds-file-chip">
                {#if isImageMime(doc.mime, doc.name)}<ImageIcon size={13} />
                {:else} {fileExtension(doc.name)} {/if}
              </span>
              <span class="sgds-file-name" title={doc.name}>
                {doc.name}
                {#if doc.lock}
                  <span class="sgds-lock-chip"><Lock size={9} /> {lockLabel(doc)}</span>
                {/if}
              </span>
              <span class="sgds-file-meta">{formatBytes(doc.size)}</span>
              <span class="sgds-file-meta">{formatSgdsDate(doc.updated_at)}</span>
              <span class="sgds-row-actions">
                <button title={m.sgdsDownload()} onclick={(event) => { event.stopPropagation(); void download(doc); }}>
                  <Download size={11} />
                </button>
              </span>
            </div>
          {/each}
        </div>
      {/if}
    </section>

    <aside class="sgds-inspector" data-testid="sgds-preview">
      {#if !selected}
        <div class="sgds-empty inspector">
          <FileText size={20} />
          <span>{m.sgdsSelectFile()}</span>
        </div>
      {:else}
        <div class="sgds-inspector-head">
          <span class="sgds-inspector-name" title={selected.name}>{selected.name}</span>
          <button class="sgds-icon-btn" title={m.sgdsDownload()} onclick={() => selected && void download(selected)}>
            <Download size={12} />
          </button>
          <button class="sgds-icon-btn" title={m.sgdsRename()} onclick={() => openModal('rename')}>
            <Pencil size={12} />
          </button>
          <button class="sgds-icon-btn" title={m.sgdsMove()} onclick={() => openModal('move')}>
            <Move size={12} />
          </button>
          <button class="sgds-icon-btn danger" data-testid="sgds-delete" title={m.sgdsDelete()} onclick={deleteDocument}>
            <Trash2 size={12} />
          </button>
        </div>

        <div class="sgds-meta-grid">
          <span>{m.sgdsSize()}</span><b>{formatBytes(selected.size)}</b>
          <span>{m.sgdsVersionN({ n: selected.version })}</span><b>{formatSgdsDate(selected.updated_at)}</b>
          <span>{m.sgdsNote()}</span><b>{selected.updated_by_name || selected.created_by_name || '—'}</b>
        </div>

        {#if selected.lock}
          <div class="sgds-lock-banner">
            <Lock size={11} />
            <span>{lockLabel(selected)}</span>
          </div>
        {/if}

        <div class="sgds-inspector-actions">
          {#if editing}
            <button class="pix-btn tiny" data-testid="sgds-release-lock" onclick={() => void releaseEdit()} disabled={saving}>
              <X size={11} /> {m.sgdsReleaseLock()}
            </button>
          {:else}
            <button class="pix-btn ok tiny" data-testid="sgds-acquire-lock" onclick={startEditing} disabled={busy || !!selected.lock}>
              <LockOpen size={11} /> {m.sgdsAcquireLock()}
            </button>
          {/if}
          {#if editing}
            <span class="sgds-dim">{m.sgdsLockHint()}</span>
          {/if}
        </div>

        {#if previewLoading}
          <div class="sgds-dim sgds-preview-loading">{m.sgdsRefresh()}…</div>
        {:else if previewError}
          <div class="sgds-preview-error">{previewError}</div>
        {:else if editing && isTextMime(selected.mime, selected.name)}
          <textarea
            class="sgds-editor"
            data-testid="sgds-edit-text"
            bind:value={editText}
            oninput={() => (editDirty = true)}
            spellcheck="false"
          ></textarea>
          <button class="pix-btn ok tiny" data-testid="sgds-save-content" onclick={saveText} disabled={saving || !lockHeader}>
            {m.sgdsSaveContent()}
          </button>
        {:else if editing}
          <div class="sgds-replace">
            <span class="sgds-dim">{m.sgdsPreviewUnavailable()}</span>
            <button class="pix-btn tiny" data-testid="sgds-replace-button" onclick={() => replaceInput?.click()} disabled={saving || !lockHeader}>
              <Upload size={11} /> {m.sgdsReplaceFile()}
            </button>
            <input class="sgds-hidden-input" type="file" bind:this={replaceInput} onchange={replaceFile} data-testid="sgds-replace-input" />
          </div>
        {:else if previewUrl}
          <div class="sgds-image-preview">
            <img src={previewUrl} alt={selected.name} />
          </div>
        {:else if previewText !== null}
          <pre class="sgds-text-preview" data-testid="sgds-text-preview">{previewText}</pre>
        {:else if previewTooLarge}
          <div class="sgds-dim sgds-preview-note">{m.sgdsPreviewTooLarge()}</div>
        {:else}
          <div class="sgds-dim sgds-preview-note">{m.sgdsPreviewUnavailable()}</div>
        {/if}

        <label class="sgds-note-field">
          <span>{m.sgdsNote()}</span>
          <textarea rows="2" bind:value={noteBuf} data-testid="sgds-note"></textarea>
          <button class="pix-btn tiny" data-testid="sgds-note-save" onclick={saveNote} disabled={busy}>
            {m.sgdsSaveNote()}
          </button>
        </label>

        <div class="sgds-versions">
          <button class="sgds-versions-toggle" onclick={() => (versionsOpen = !versionsOpen)}>
            <ChevronRight size={11} class={versionsOpen ? 'open' : ''} /> {m.sgdsVersions()} ({versions.length})
          </button>
          {#if versionsOpen}
            {#if versions.length <= 1}
              <div class="sgds-dim sgds-version-empty">{m.sgdsVersionHistoryEmpty()}</div>
            {:else}
              <div class="sgds-version-list" data-testid="sgds-versions">
                {#each versions as version (version.id)}
                  <div class="sgds-version-row">
                    <span>{m.sgdsVersionN({ n: version.version })}</span>
                    <span class="sgds-dim">{formatSgdsDate(version.created_at)}</span>
                    <span class="sgds-dim">{formatBytes(version.size)}</span>
                    <button class="sgds-icon-btn" title={m.sgdsDownload()} onclick={() => selected && void download(selected, version.version)}>
                      <Download size={10} />
                    </button>
                    <button class="sgds-icon-btn" title={m.sgdsRestore()} onclick={() => void restoreVersion(version.version)}>
                      <RotateCcw size={10} />
                    </button>
                  </div>
                {/each}
              </div>
            {/if}
          {/if}
        </div>
      {/if}
    </aside>
  </div>

  {#if modal}
    <div class="sgds-modal-backdrop" role="presentation" onclick={() => (modal = null)}>
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="sgds-modal pix-panel" onclick={(event) => event.stopPropagation()}>
        <div class="sgds-modal-title">
          {#if modal === 'new-folder'}{m.sgdsNewFolder()}
          {:else if modal === 'rename'}{m.sgdsRename()}
          {:else}{m.sgdsMove()}{/if}
        </div>
        {#if modal === 'move'}
          <select class="pix-select" bind:value={moveTarget} data-testid="sgds-move-select">
            <option value="">{m.sgdsRoot()}</option>
            {#each flatFolders as folder (folder.id)}
              <option value={folder.id}>{'· '.repeat(folder.depth)}{folder.name}</option>
            {/each}
          </select>
        {:else}
          <input
            class="pix-input"
            bind:value={modalValue}
            data-testid="sgds-modal-input"
            placeholder={modal === 'new-folder' ? m.sgdsFolderName() : m.sgdsFileName()}
            onkeydown={(event) => { if (event.key === 'Enter') void submitModal(); }}
          />
        {/if}
        <div class="sgds-modal-actions">
          <button class="pix-btn tiny" onclick={() => (modal = null)}>{m.sgdsCancel()}</button>
          <button class="pix-btn ok tiny" data-testid="sgds-modal-confirm" onclick={() => void submitModal()} disabled={busy}>
            {modal === 'new-folder' ? m.sgdsCreate() : m.sgdsSave()}
          </button>
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
  .sgds-browser {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    font-family: var(--pix-font);
    background: var(--pix-bg);
  }
  .sgds-toolbar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 2px solid var(--pix-border);
    background: var(--pix-bg-2);
  }
  .sgds-library-picker {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 10px;
    color: var(--pix-fg-dim);
  }
  .sgds-library-picker select {
    min-width: 150px;
    max-width: 240px;
    padding: 3px 6px;
    font-size: 10px;
  }
  .sgds-search {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border: 1px solid var(--pix-border);
    background: var(--pix-bg-3);
    padding: 2px 7px;
    color: var(--pix-fg-dim);
  }
  .sgds-search input {
    background: transparent;
    border: 0;
    outline: 0;
    color: var(--pix-fg);
    font-family: var(--pix-font);
    font-size: 10px;
    width: 190px;
  }
  .sgds-grow { flex: 1; }
  .sgds-toolbar button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 9px !important;
    font-size: 10px !important;
  }
  .sgds-hidden-input {
    display: none;
  }
  .sgds-banner-error {
    flex: 0 0 auto;
    padding: 5px 12px;
    color: #ff8d85;
    background: rgba(229, 83, 75, 0.08);
    border-bottom: 1px solid rgba(229, 83, 75, 0.35);
    font-size: 10px;
    word-break: break-word;
  }
  .sgds-columns {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 210px minmax(0, 1fr) 350px;
  }
  .sgds-tree {
    min-height: 0;
    overflow-y: auto;
    border-right: 1px solid var(--pix-border);
    background: var(--pix-bg-2);
    padding: 6px 0;
  }
  .sgds-tree-line {
    display: flex;
    align-items: center;
  }
  .sgds-tree-row {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 4px 8px;
    border: 0;
    background: transparent;
    color: var(--pix-fg-dim);
    font-family: var(--pix-font);
    font-size: 10px;
    text-align: left;
    cursor: pointer;
  }
  .sgds-tree-row:hover { background: var(--pix-bg-3); color: var(--pix-fg); }
  .sgds-tree-row.active { color: var(--pix-cyan); background: rgba(76, 214, 255, 0.08); }
  .sgds-indent { width: 1px; }
  .sgds-tree-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sgds-count { color: var(--pix-fg-dim); font-size: 9px; }
  .sgds-tree-del {
    flex: 0 0 auto;
    opacity: 0;
    border: 0;
    background: transparent;
    color: var(--pix-fg-dim);
    cursor: pointer;
    padding: 2px 6px 2px 2px;
  }
  .sgds-tree-line:hover .sgds-tree-del { opacity: 1; }
  .sgds-tree-del:hover { color: #ff8d85; }
  .sgds-list {
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .sgds-list-head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 12px;
    border-bottom: 1px solid var(--pix-border);
    color: var(--pix-accent-2);
    font-size: 10px;
    font-weight: bold;
    text-transform: uppercase;
    letter-spacing: 1px;
  }
  .sgds-table-wrap {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .sgds-doc-row,
  .sgds-folder-row {
    display: grid;
    grid-template-columns: 34px minmax(0, 1fr) 72px 130px 30px;
    align-items: center;
    gap: 8px;
    padding: 5px 12px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.04);
    cursor: pointer;
    font-size: 10px;
    color: var(--pix-fg);
  }
  .sgds-doc-row:hover,
  .sgds-folder-row:hover { background: var(--pix-bg-2); }
  .sgds-doc-row.selected {
    background: rgba(76, 214, 255, 0.09);
    box-shadow: inset 2px 0 0 var(--pix-cyan);
  }
  .sgds-file-chip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 22px;
    border: 1px solid var(--pix-border);
    background: var(--pix-bg-3);
    color: var(--pix-cyan);
    font-size: 7px;
    font-weight: bold;
    letter-spacing: 0.5px;
  }
  .sgds-file-chip.folder { color: var(--pix-accent-2); }
  .sgds-file-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .sgds-lock-chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    color: var(--pix-accent-2);
    background: rgba(226, 180, 72, 0.1);
    border: 1px solid rgba(226, 180, 72, 0.35);
    padding: 0 4px;
    font-size: 8px;
    max-width: 190px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sgds-file-meta {
    color: var(--pix-fg-dim);
    font-size: 9px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sgds-row-actions { display: flex; justify-content: flex-end; }
  .sgds-row-actions button,
  .sgds-icon-btn {
    border: 0;
    background: transparent;
    color: var(--pix-fg-dim);
    padding: 2px;
    cursor: pointer;
  }
  .sgds-row-actions button:hover,
  .sgds-icon-btn:hover { color: var(--pix-cyan); }
  .sgds-icon-btn.danger:hover { color: #ff8d85; }
  .sgds-empty {
    flex: 1;
    min-height: 120px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 7px;
    color: var(--pix-fg-dim);
    font-size: 10px;
    text-align: center;
    padding: 20px;
  }
  .sgds-empty small { font-size: 9px; opacity: 0.8; }
  .sgds-empty.inspector { height: 100%; }
  .sgds-inspector {
    min-height: 0;
    overflow-y: auto;
    border-left: 1px solid var(--pix-border);
    background: var(--pix-bg-2);
    padding: 8px 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    box-sizing: border-box;
  }
  .sgds-inspector-head {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .sgds-inspector-name {
    flex: 1;
    min-width: 0;
    color: var(--pix-cyan);
    font-size: 11px;
    font-weight: bold;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sgds-meta-grid {
    display: grid;
    grid-template-columns: 70px minmax(0, 1fr);
    gap: 3px 8px;
    font-size: 9px;
    color: var(--pix-fg-dim);
    border: 1px dashed var(--pix-border);
    padding: 6px;
  }
  .sgds-meta-grid b { color: var(--pix-fg); font-weight: normal; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sgds-lock-banner {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 4px 6px;
    border: 1px solid rgba(226, 180, 72, 0.4);
    background: rgba(226, 180, 72, 0.08);
    color: var(--pix-accent-2);
    font-size: 9px;
  }
  .sgds-inspector-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 8px;
    line-height: 1.3;
  }
  .sgds-image-preview {
    border: 1px solid var(--pix-border);
    background: #0b0e14;
    padding: 4px;
    max-height: 260px;
    overflow: auto;
  }
  .sgds-image-preview img {
    display: block;
    max-width: 100%;
    max-height: 250px;
    margin: 0 auto;
    object-fit: contain;
  }
  .sgds-text-preview {
    margin: 0;
    max-height: 260px;
    overflow: auto;
    border: 1px solid var(--pix-border);
    background: #0b0e14;
    color: var(--pix-fg);
    padding: 6px;
    font-size: 9px;
    line-height: 1.45;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .sgds-editor {
    min-height: 220px;
    max-height: 420px;
    resize: vertical;
    border: 1px solid var(--pix-border);
    background: #0b0e14;
    color: var(--pix-fg);
    font-family: ui-monospace, monospace;
    font-size: 10px;
    line-height: 1.45;
    padding: 6px;
  }
  .sgds-preview-note,
  .sgds-preview-error,
  .sgds-preview-loading {
    border: 1px dashed var(--pix-border);
    padding: 10px;
    font-size: 9px;
    line-height: 1.45;
  }
  .sgds-preview-error { color: #ff8d85; border-color: rgba(229, 83, 75, 0.4); }
  .sgds-replace { display: flex; flex-direction: column; gap: 6px; }
  .sgds-note-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 9px;
    color: var(--pix-fg-dim);
  }
  .sgds-note-field textarea {
    width: 100%;
    box-sizing: border-box;
    resize: vertical;
    background: var(--pix-bg-3);
    border: 1px solid var(--pix-border);
    color: var(--pix-fg);
    font-family: var(--pix-font);
    font-size: 9px;
    padding: 4px;
  }
  .sgds-note-field button { align-self: flex-start; }
  .sgds-versions {
    border-top: 1px solid var(--pix-border);
    padding-top: 6px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .sgds-versions-toggle {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border: 0;
    background: transparent;
    color: var(--pix-fg-dim);
    font-family: var(--pix-font);
    font-size: 9px;
    cursor: pointer;
    padding: 0;
  }
  .sgds-versions-toggle :global(svg.open) { transform: rotate(90deg); }
  .sgds-version-list { display: flex; flex-direction: column; gap: 2px; }
  .sgds-version-row {
    display: grid;
    grid-template-columns: 62px minmax(0, 1fr) 52px 16px 16px;
    gap: 4px;
    align-items: center;
    font-size: 8px;
    color: var(--pix-fg);
  }
  .sgds-version-empty { font-size: 8px; }
  .sgds-dim { color: var(--pix-fg-dim); }
  .sgds-modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    z-index: 4000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }
  .sgds-modal {
    width: min(430px, 100%);
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    border-width: 2px;
  }
  .sgds-modal-title { color: var(--pix-accent-2); font-size: 11px; font-weight: bold; }
  .sgds-modal input,
  .sgds-modal select {
    width: 100%;
    box-sizing: border-box;
    padding: 5px 6px;
  }
  .sgds-modal-actions { display: flex; justify-content: flex-end; gap: 6px; }
  :global(.spin) { animation: sgds-spin 0.9s linear infinite; }
  @keyframes sgds-spin { to { transform: rotate(360deg); } }

  @media (max-width: 1180px) {
    .sgds-columns { grid-template-columns: 180px minmax(0, 1fr) 300px; }
    .sgds-doc-row, .sgds-folder-row { grid-template-columns: 34px minmax(0, 1fr) 70px 30px; }
    .sgds-doc-row > :nth-child(4) { display: none; }
  }
  @media (max-width: 900px) {
    .sgds-columns {
      display: flex;
      flex-direction: column;
      overflow-y: auto;
    }
    .sgds-tree {
      flex: 0 0 auto;
      max-height: 150px;
      border-right: 0;
      border-bottom: 1px solid var(--pix-border);
    }
    .sgds-list { min-height: 260px; }
    .sgds-inspector {
      flex: 0 0 auto;
      border-left: 0;
      border-top: 1px solid var(--pix-border);
      overflow: visible;
    }
    .sgds-toolbar { flex-wrap: wrap; }
    .sgds-search input { width: 130px; }
  }
</style>