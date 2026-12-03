<script lang="ts">
  import { onDestroy } from 'svelte';
  import {
    Check,
    Lock,
    MessageSquare,
    Pin,
    Plus,
    RefreshCw,
    Search,
    X,
  } from 'lucide-svelte';
  import { pushToast } from '$lib/ui/toast.svelte.ts';
  import { getSgdsClient, sgdsState } from './store.svelte';
  import type {
    SgdsThread,
    SgdsThreadCategory,
    SgdsThreadDetail,
  } from './types';
  import { formatSgdsDate } from './format';
  import { m } from './i18n';

  let categories = $state<SgdsThreadCategory[]>([]);
  let threads = $state<SgdsThread[]>([]);
  let detail = $state<SgdsThreadDetail | null>(null);
  let selectedId = $state<string | null>(null);
  let search = $state('');
  let categoryId = $state('');
  let loading = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let reply = $state('');
  let composing = $state(false);
  let newTitle = $state('');
  let newBody = $state('');
  let newCategory = $state('');
  let activeLibraryId = '';
  let searchTimer: ReturnType<typeof setTimeout> | null = null;

  function report(errorValue: unknown, fallback: string): void {
    error = errorValue instanceof Error ? errorValue.message : String(errorValue);
    pushToast('error', fallback, error);
  }

  $effect(() => {
    const id = sgdsState.selectedLibraryId;
    if (!id || id === activeLibraryId) return;
    activeLibraryId = id;
    selectedId = null;
    detail = null;
    search = '';
    categoryId = '';
    void loadAll();
  });

  async function loadAll(): Promise<void> {
    if (!activeLibraryId) return;
    loading = true;
    error = null;
    try {
      const client = getSgdsClient();
      const [nextCategories, page] = await Promise.all([
        client.listCategories(activeLibraryId),
        client.listThreads(activeLibraryId, {
          categoryId: categoryId || undefined,
          query: search.trim() || undefined,
          limit: 200,
        }),
      ]);
      categories = nextCategories;
      threads = page.threads;
      if (selectedId && !threads.some((thread) => thread.id === selectedId)) {
        selectedId = null;
        detail = null;
      }
    } catch (errorValue) {
      report(errorValue, m.sgdsLoadFailed());
    } finally {
      loading = false;
    }
  }

  function onSearchInput(event: Event): void {
    search = (event.currentTarget as HTMLInputElement).value;
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void loadAll(), 250);
  }

  function onCategoryChange(event: Event): void {
    categoryId = (event.currentTarget as HTMLSelectElement).value;
    void loadAll();
  }

  async function openThread(thread: SgdsThread): Promise<void> {
    selectedId = thread.id;
    busy = true;
    error = null;
    try {
      const client = getSgdsClient();
      detail = await client.getThread(thread.id);
      reply = '';
      threads = threads.map((row) => (row.id === thread.id ? { ...row, unread: 0 } : row));
      void client.markRead(thread.id).catch(() => {});
    } catch (errorValue) {
      report(errorValue, m.sgdsLoadFailed());
    } finally {
      busy = false;
    }
  }

  async function createThread(): Promise<void> {
    if (!newTitle.trim() || !newBody.trim() || !activeLibraryId) return;
    busy = true;
    try {
      const created = await getSgdsClient().createThread(activeLibraryId, {
        title: newTitle.trim(),
        body_md: newBody.trim(),
        category_id: newCategory || null,
      });
      composing = false;
      newTitle = '';
      newBody = '';
      newCategory = '';
      pushToast('success', m.sgdsThreadCreated(), created.thread.title);
      await loadAll();
      const row = threads.find((thread) => thread.id === created.thread.id);
      if (row) await openThread(row);
    } catch (errorValue) {
      report(errorValue, m.sgdsPostFailed());
    } finally {
      busy = false;
    }
  }

  async function postReply(): Promise<void> {
    if (!detail || !reply.trim()) return;
    busy = true;
    try {
      await getSgdsClient().createPost(detail.thread.id, reply.trim());
      reply = '';
      detail = await getSgdsClient().getThread(detail.thread.id);
      await loadAll();
      const threadId = detail.thread.id;
      detail = await getSgdsClient().getThread(threadId);
    } catch (errorValue) {
      report(errorValue, m.sgdsPostFailed());
    } finally {
      busy = false;
    }
  }

  async function markSolved(): Promise<void> {
    if (!detail) return;
    busy = true;
    try {
      const updated = await getSgdsClient().updateThread(detail.thread.id, { solved: !detail.thread.solved });
      detail = { ...detail, thread: updated.thread };
      await loadAll();
    } catch (errorValue) {
      report(errorValue, m.sgdsActionFailed());
    } finally {
      busy = false;
    }
  }

  function openComposer(): void {
    composing = true;
    newTitle = '';
    newBody = '';
    newCategory = categories[0]?.id ?? '';
  }

  onDestroy(() => {
    if (searchTimer) clearTimeout(searchTimer);
  });
</script>

<div class="sgds-threads" data-testid="sgds-threads">
  <aside class="thread-list">
    <div class="thread-tools">
      <div class="thread-search">
        <Search size={12} />
        <input
          data-testid="sgds-thread-search"
          type="search"
          value={search}
          oninput={onSearchInput}
          placeholder={m.sgdsSearchThreads()}
        />
      </div>
      <select class="pix-select" value={categoryId} onchange={onCategoryChange} data-testid="sgds-thread-filter">
        <option value="">{m.sgdsAllCategories()}</option>
        {#each categories as category (category.id)}
          <option value={category.id}>{category.name}</option>
        {/each}
      </select>
      <button class="pix-btn ok tiny" data-testid="sgds-new-thread" onclick={openComposer}>
        <Plus size={12} /> {m.sgdsNewThread()}
      </button>
      <button class="sgds-icon-btn" title={m.sgdsRefresh()} onclick={() => void loadAll()} disabled={loading}>
        <RefreshCw size={12} class={loading ? 'spin' : ''} />
      </button>
    </div>

    {#if error}
      <div class="thread-error">{error}</div>
    {/if}

    <div class="thread-rows">
      {#if !threads.length && !loading}
        <div class="thread-empty">
          <MessageSquare size={20} />
          <span>{m.sgdsNoThreads()}</span>
          <small>{m.sgdsEmptyThreadsHint()}</small>
        </div>
      {/if}
      {#each threads as thread (thread.id)}
        <button
          class="thread-row"
          class:active={selectedId === thread.id}
          data-testid="sgds-thread-row-{thread.id}"
          onclick={() => void openThread(thread)}
        >
          <span class="thread-row-top">
            {#if thread.pinned}<Pin size={10} class="pin" />{/if}
            <span class="thread-row-title">{thread.title}</span>
            {#if thread.unread > 0}<span class="thread-unread">{thread.unread}</span>{/if}
          </span>
          <span class="thread-row-meta">
            {thread.author.display_name}
            <span>·</span>
            {formatSgdsDate(thread.last_post_at || thread.created_at)}
            {#if thread.solved}<span class="thread-solved"><Check size={9} /> {m.sgdsSolved()}</span>{/if}
          </span>
        </button>
      {/each}
    </div>
  </aside>

  <section class="thread-detail" data-testid="sgds-thread-detail">
    {#if !detail}
      <div class="thread-empty detail">
        <MessageSquare size={22} />
        <span>{m.sgdsNoThreads()}</span>
      </div>
    {:else}
      <header class="thread-detail-head">
        <div class="thread-detail-title">
          {#if detail.thread.pinned}<Pin size={11} class="pin" />{/if}
          {#if detail.thread.locked}<Lock size={11} />{/if}
          <span>{detail.thread.title}</span>
          {#if detail.thread.solved}<span class="thread-solved"><Check size={10} /> {m.sgdsSolved()}</span>{/if}
        </div>
        <button
          class="pix-btn tiny"
          data-testid="sgds-thread-solved"
          onclick={markSolved}
          disabled={busy || detail.role === 'viewer'}
        >
          <Check size={11} /> {m.sgdsMarkSolved()}
        </button>
      </header>

      <div class="thread-posts">
        {#if !detail.posts.length}
          <div class="thread-empty"><span>{m.sgdsNoPosts()}</span></div>
        {/if}
        {#each detail.posts as post (post.id)}
          <article class="thread-post">
            <div class="thread-post-head">
              <b>{post.author.display_name}</b>
              <span>{formatSgdsDate(post.created_at)}</span>
              {#if post.id === detail.posts[0]?.id}<span class="thread-op">{m.sgdsCategory()}: {detail.thread.category_name || m.sgdsAllCategories()}</span>{/if}
            </div>
            <div class="thread-post-body">{post.body_md}</div>
            {#if post.attachments.length}
              <div class="thread-attachments">
                {#each post.attachments as attachment (attachment.id)}
                  <span class="thread-attachment">{attachment.name}</span>
                {/each}
              </div>
            {/if}
          </article>
        {/each}
      </div>

      {#if detail.thread.locked}
        <div class="thread-locked"><Lock size={11} /> {m.sgdsThreadLocked()}</div>
      {:else}
        <div class="thread-compose">
          <textarea
            data-testid="sgds-reply"
            rows="3"
            bind:value={reply}
            placeholder={m.sgdsReplyPh()}
          ></textarea>
          <button
            class="pix-btn ok tiny"
            data-testid="sgds-reply-submit"
            onclick={postReply}
            disabled={busy || !reply.trim()}
          >
            {m.sgdsPost()}
          </button>
        </div>
      {/if}
    {/if}
  </section>

  {#if composing}
    <div class="sgds-modal-backdrop" role="presentation" onclick={() => (composing = false)}>
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="sgds-modal pix-panel" onclick={(event) => event.stopPropagation()}>
        <div class="sgds-modal-head">
          <span>{m.sgdsNewThread()}</span>
          <button class="sgds-icon-btn" onclick={() => (composing = false)}><X size={13} /></button>
        </div>
        <input class="pix-input" data-testid="sgds-thread-title-input" bind:value={newTitle} placeholder={m.sgdsThreadTitle()} />
        <select class="pix-select" data-testid="sgds-thread-category" bind:value={newCategory}>
          <option value="">{m.sgdsAllCategories()}</option>
          {#each categories as category (category.id)}
            <option value={category.id}>{category.name}</option>
          {/each}
        </select>
        <textarea data-testid="sgds-thread-body-input" rows="7" bind:value={newBody} placeholder={m.sgdsThreadBody()}></textarea>
        <div class="sgds-modal-actions">
          <button class="pix-btn tiny" onclick={() => (composing = false)}>{m.sgdsCancel()}</button>
          <button class="pix-btn ok tiny" data-testid="sgds-thread-submit" onclick={createThread} disabled={busy || !newTitle.trim() || !newBody.trim()}>
            {m.sgdsPost()}
          </button>
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
  .sgds-threads {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 330px minmax(0, 1fr);
    font-family: var(--pix-font);
    background: var(--pix-bg);
  }
  .thread-list {
    min-height: 0;
    display: flex;
    flex-direction: column;
    border-right: 1px solid var(--pix-border);
    background: var(--pix-bg-2);
  }
  .thread-tools {
    flex: 0 0 auto;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    padding: 8px;
    border-bottom: 1px solid var(--pix-border);
  }
  .thread-search {
    flex: 1 1 130px;
    display: flex;
    align-items: center;
    gap: 5px;
    border: 1px solid var(--pix-border);
    background: var(--pix-bg-3);
    padding: 2px 6px;
    color: var(--pix-fg-dim);
  }
  .thread-search input {
    min-width: 0;
    width: 100%;
    background: transparent;
    border: 0;
    outline: 0;
    color: var(--pix-fg);
    font-family: var(--pix-font);
    font-size: 10px;
  }
  .thread-tools select {
    flex: 1 1 100px;
    min-width: 0;
    padding: 3px 4px;
    font-size: 9px;
  }
  .thread-tools button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px !important;
    font-size: 10px !important;
  }
  .thread-error {
    color: #ff8d85;
    font-size: 9px;
    padding: 5px 8px;
    word-break: break-word;
  }
  .thread-rows {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .thread-row {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 4px;
    text-align: left;
    border: 0;
    border-bottom: 1px solid rgba(255, 255, 255, 0.04);
    background: transparent;
    color: var(--pix-fg);
    padding: 7px 9px;
    cursor: pointer;
    font-family: var(--pix-font);
  }
  .thread-row:hover { background: var(--pix-bg-3); }
  .thread-row.active {
    background: rgba(76, 214, 255, 0.08);
    box-shadow: inset 2px 0 0 var(--pix-cyan);
  }
  .thread-row-top {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
  }
  .thread-row-title {
    flex: 1;
    min-width: 0;
    font-size: 10px;
    font-weight: bold;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .thread-row-meta {
    display: flex;
    align-items: center;
    gap: 4px;
    color: var(--pix-fg-dim);
    font-size: 8px;
  }
  .thread-unread {
    flex: 0 0 auto;
    min-width: 14px;
    text-align: center;
    background: var(--pix-accent);
    color: #100b09;
    font-size: 8px;
    font-weight: bold;
    padding: 0 3px;
    border-radius: 7px;
  }
  :global(.pin) { color: var(--pix-accent-2); }
  .thread-solved {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    color: var(--pix-green);
    font-size: 8px;
  }
  .thread-empty {
    height: 100%;
    min-height: 150px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    color: var(--pix-fg-dim);
    font-size: 10px;
    text-align: center;
    padding: 20px;
  }
  .thread-empty small { font-size: 9px; opacity: 0.8; }
  .thread-empty.detail { height: 100%; }
  .thread-detail {
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .thread-detail-head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--pix-border);
    background: var(--pix-bg-2);
  }
  .thread-detail-title {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 5px;
    color: var(--pix-accent-2);
    font-size: 11px;
    font-weight: bold;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .thread-detail-title span { overflow: hidden; text-overflow: ellipsis; }
  .thread-detail-head button { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px !important; font-size: 9px !important; }
  .thread-posts {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .thread-post {
    border: 1px solid var(--pix-border);
    background: var(--pix-bg-2);
    padding: 8px 10px;
  }
  .thread-post-head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-bottom: 5px;
    margin-bottom: 6px;
    border-bottom: 1px dashed var(--pix-border);
    font-size: 9px;
  }
  .thread-post-head b { color: var(--pix-cyan); font-size: 10px; }
  .thread-post-head span { color: var(--pix-fg-dim); }
  .thread-op { margin-left: auto; font-size: 8px !important; }
  .thread-post-body {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: 10px;
    line-height: 1.55;
    color: var(--pix-fg);
  }
  .thread-attachments { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
  .thread-attachment {
    border: 1px solid var(--pix-border);
    background: var(--pix-bg-3);
    color: var(--pix-fg-dim);
    padding: 1px 5px;
    font-size: 8px;
  }
  .thread-locked {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 8px 12px;
    border-top: 1px solid var(--pix-border);
    color: var(--pix-fg-dim);
    font-size: 9px;
  }
  .thread-compose {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 12px 10px;
    border-top: 1px solid var(--pix-border);
    background: var(--pix-bg-2);
  }
  .thread-compose textarea {
    width: 100%;
    box-sizing: border-box;
    resize: vertical;
    background: var(--pix-bg-3);
    border: 1px solid var(--pix-border);
    color: var(--pix-fg);
    font-family: var(--pix-font);
    font-size: 10px;
    padding: 5px 6px;
    line-height: 1.45;
  }
  .thread-compose button { align-self: flex-end; padding: 3px 12px !important; font-size: 9px !important; }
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
    width: min(560px, 100%);
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 9px;
    border-width: 2px;
  }
  .sgds-modal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    color: var(--pix-accent-2);
    font-size: 11px;
    font-weight: bold;
  }
  .sgds-modal input,
  .sgds-modal select {
    width: 100%;
    box-sizing: border-box;
    padding: 5px 6px;
  }
  .sgds-modal textarea {
    width: 100%;
    box-sizing: border-box;
    resize: vertical;
    background: var(--pix-bg-3);
    border: 1px solid var(--pix-border);
    color: var(--pix-fg);
    font-family: var(--pix-font);
    font-size: 10px;
    padding: 6px;
    line-height: 1.45;
  }
  .sgds-modal-actions { display: flex; justify-content: flex-end; gap: 6px; }
  .sgds-icon-btn {
    border: 0;
    background: transparent;
    color: var(--pix-fg-dim);
    cursor: pointer;
    padding: 2px;
  }
  .sgds-icon-btn:hover { color: var(--pix-cyan); }
  :global(.spin) { animation: sgds-spin 0.9s linear infinite; }
  @keyframes sgds-spin { to { transform: rotate(360deg); } }

  @media (max-width: 900px) {
    .sgds-threads { grid-template-columns: 1fr; grid-template-rows: minmax(180px, 0.8fr) minmax(260px, 1.2fr); }
    .thread-list { border-right: 0; border-bottom: 1px solid var(--pix-border); }
  }
</style>