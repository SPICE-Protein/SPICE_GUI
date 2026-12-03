<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { Server, Folder, FolderKanban, MessageSquare, RefreshCw, ExternalLink, Settings } from 'lucide-svelte';
  import { aiState } from '$lib/ui/aiState.svelte.ts';
  import Toaster from '$lib/ui/Toaster.svelte';
  import { openUrl } from '@tauri-apps/plugin-opener';
  import { isTauri } from '$lib/backend/api';
  import { m } from '$lib/sgds/i18n';
  import { initSgds, refreshSgds, sgdsState } from '$lib/sgds/store.svelte';
  import DocumentBrowser from '$lib/sgds/DocumentBrowser.svelte';
  import ThreadsPanel from '$lib/sgds/ThreadsPanel.svelte';
  import BoardsPanel from '$lib/sgds/BoardsPanel.svelte';

  let tab = $state<'files' | 'threads' | 'boards'>('files');
  let retrying = $state(false);

  onMount(() => {
    aiState.currentWorkspace = 'general';
    void initSgds();
  });

  async function retry(): Promise<void> {
    retrying = true;
    await refreshSgds();
    retrying = false;
  }

  function openServerSite(): void {
    if (!sgdsState.baseUrl) return;
    if (isTauri()) void openUrl(sgdsState.baseUrl);
    else window.open(sgdsState.baseUrl, '_blank', 'noopener');
  }
</script>

<div class="docs-page" data-testid="documents-page">
  <header class="docs-header pix-panel">
    <div class="docs-heading">
      <span class="docs-icon"><Server size={20} /></span>
      <div>
        <h1>{m.sgdsTitle()}</h1>
        <p>
          {#if sgdsState.server}
            {sgdsState.server.lab_name} · {sgdsState.server.server_name}
          {:else if sgdsState.configured}
            {sgdsState.baseUrl}
          {:else}
            {m.sgdsSubtitle()}
          {/if}
        </p>
      </div>
      <span class="docs-led" class:on={sgdsState.connected}></span>
    </div>

    <div class="docs-actions">
      {#if sgdsState.server}
        <button class="pix-btn tiny" data-testid="sgds-open-server" onclick={openServerSite}>
          <ExternalLink size={11} /> {m.sgdsOpenServer()}
        </button>
      {/if}
      <button class="pix-btn tiny" onclick={retry} disabled={retrying || sgdsState.connecting}>
        <RefreshCw size={11} class={retrying ? 'spin' : ''} /> {m.sgdsRefresh()}
      </button>
      <button class="pix-btn tiny" onclick={() => goto('/settings')}>
        <Settings size={11} /> {m.sgdsGoSettings()}
      </button>
    </div>
  </header>

  {#if !sgdsState.configured}
    <div class="docs-gate pix-panel" data-testid="sgds-not-configured">
      <Server size={30} />
      <h2>{m.sgdsNoServer()}</h2>
      <p>{m.sgdsSettingsDesc()}</p>
      <button class="pix-btn ok" data-testid="sgds-gate-settings" onclick={() => goto('/settings')}>
        {m.sgdsGoSettings()}
      </button>
    </div>
  {:else if sgdsState.connecting && !sgdsState.connected}
    <div class="docs-gate pix-panel">
      <RefreshCw size={26} class="spin" />
      <p>{m.sgdsConnecting()}</p>
    </div>
  {:else if !sgdsState.connected}
    <div class="docs-gate pix-panel" data-testid="sgds-connect-error">
      <Server size={30} />
      <h2>{m.sgdsConnectFailed()}</h2>
      <p>{sgdsState.error ?? sgdsState.baseUrl}</p>
      <div class="docs-gate-actions">
        <button class="pix-btn ok" onclick={retry} disabled={retrying}>{m.sgdsRetry()}</button>
        <button class="pix-btn" onclick={() => goto('/settings')}>{m.sgdsGoSettings()}</button>
      </div>
    </div>
  {:else if !sgdsState.libraries.length}
    <div class="docs-gate pix-panel" data-testid="sgds-no-libraries">
      <Server size={30} />
      <h2>{m.sgdsNoLibraries()}</h2>
      <button class="pix-btn ok" onclick={openServerSite}>{m.sgdsOpenServer()}</button>
    </div>
  {:else}
    <div class="docs-tabs" role="tablist">
      <button
        class="docs-tab"
        class:active={tab === 'files'}
        data-testid="sgds-tab-files"
        role="tab"
        aria-selected={tab === 'files'}
        onclick={() => (tab = 'files')}
      >
        <Folder size={13} /> {m.sgdsFiles()}
      </button>
      <button
        class="docs-tab"
        class:active={tab === 'threads'}
        data-testid="sgds-tab-threads"
        role="tab"
        aria-selected={tab === 'threads'}
        onclick={() => (tab = 'threads')}
      >
        <MessageSquare size={13} /> {m.sgdsThreads()}
      </button>
      <button
        class="docs-tab"
        class:active={tab === 'boards'}
        data-testid="sgds-tab-boards"
        role="tab"
        aria-selected={tab === 'boards'}
        onclick={() => (tab = 'boards')}
      >
        <FolderKanban size={13} /> {m.sgdsBoards()}
      </button>
      <span class="docs-tab-fill"></span>
      <span class="docs-error" data-testid="sgds-page-error">{sgdsState.error ?? ''}</span>
    </div>

    <div class="docs-body">
      {#if tab === 'files'}
        <DocumentBrowser />
      {:else if tab === 'threads'}
        <ThreadsPanel />
      {:else}
        <BoardsPanel />
      {/if}
    </div>
  {/if}

  <Toaster />
</div>

<style>
  .docs-page {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: 14px 16px 0;
    gap: 10px;
    overflow: hidden;
    font-family: var(--pix-font);
    background: var(--pix-bg);
    box-sizing: border-box;
  }
  .docs-header {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    border-width: 2px;
  }
  .docs-heading {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .docs-icon {
    width: 38px;
    height: 38px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 2px solid var(--pix-accent-2);
    background: rgba(226, 180, 72, 0.08);
    color: var(--pix-accent-2);
  }
  .docs-heading h1 {
    margin: 0;
    font-size: 16px;
    letter-spacing: 2px;
    font-weight: 900;
    color: var(--pix-accent-2);
    text-shadow: 2px 2px 0 #000;
  }
  .docs-heading p {
    margin: 3px 0 0;
    font-size: 10px;
    color: var(--pix-fg-dim);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .docs-led {
    width: 8px;
    height: 8px;
    flex: 0 0 8px;
    background: var(--pix-border-hi);
  }
  .docs-led.on { background: var(--pix-green); box-shadow: 0 0 5px var(--pix-green); }
  .docs-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }
  .docs-actions button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px !important;
    font-size: 9px !important;
  }
  .docs-tabs {
    flex: 0 0 auto;
    display: flex;
    align-items: stretch;
    gap: 4px;
  }
  .docs-tab {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 5px 14px;
    border: 1px solid var(--pix-border);
    border-bottom: 0;
    background: var(--pix-bg-2);
    color: var(--pix-fg-dim);
    font-family: var(--pix-font);
    font-size: 10px;
    font-weight: bold;
    cursor: pointer;
  }
  .docs-tab.active {
    color: var(--pix-cyan);
    border-color: var(--pix-cyan);
    background: var(--pix-bg-3);
    box-shadow: 0 -2px 0 var(--pix-cyan) inset;
  }
  .docs-tab-fill { flex: 1; border-bottom: 1px solid var(--pix-border); }
  .docs-error {
    color: #ff8d85;
    font-size: 9px;
    align-self: center;
    max-width: 45%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .docs-body {
    flex: 1;
    min-height: 0;
    display: flex;
    border: 1px solid var(--pix-border);
    border-top: 0;
    overflow: hidden;
  }
  .docs-gate {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    border-width: 2px;
    color: var(--pix-fg-dim);
    text-align: center;
    padding: 30px;
  }
  .docs-gate h2 {
    margin: 0;
    color: var(--pix-accent-2);
    font-size: 14px;
    letter-spacing: 1px;
  }
  .docs-gate p {
    margin: 0;
    max-width: 520px;
    font-size: 10px;
    line-height: 1.55;
    overflow-wrap: anywhere;
  }
  .docs-gate-actions { display: flex; gap: 8px; }
  .docs-gate button { padding: 4px 14px; }
  :global(.spin) { animation: docs-spin 0.9s linear infinite; }
  @keyframes docs-spin { to { transform: rotate(360deg); } }

  @media (max-width: 900px) {
    .docs-page { padding: 10px 10px 0; }
    .docs-header { flex-wrap: wrap; }
    .docs-actions { width: 100%; }
    .docs-error { display: none; }
  }
</style>