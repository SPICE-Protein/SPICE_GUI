<script lang="ts">
  import { onMount } from 'svelte';
  import { Server, Link2, Unplug, RefreshCw } from 'lucide-svelte';
  import { pushToast } from '$lib/ui/toast.svelte.ts';
  import { m } from './i18n';
  import { connectSgds, disconnectSgds, sgdsState } from './store.svelte';

  let baseUrl = $state(sgdsState.baseUrl);
  let token = $state(sgdsState.token);
  let busy = $state(false);
  let error = $state<string | null>(null);

  onMount(() => {
    baseUrl = sgdsState.baseUrl;
    token = sgdsState.token;
  });

  async function connect() {
    if (!baseUrl.trim() || !token.trim()) {
      error = m.sgdsServerRequired();
      return;
    }
    busy = true;
    error = null;
    const ok = await connectSgds(baseUrl, token);
    busy = false;
    if (ok) {
      baseUrl = sgdsState.baseUrl;
      token = sgdsState.token;
      pushToast('success', m.sgdsSettingsSaved(), sgdsState.server?.lab_name ?? '');
    } else {
      error = sgdsState.error ?? m.sgdsConnectFailed();
    }
  }

  function disconnect() {
    disconnectSgds();
    baseUrl = '';
    token = '';
    error = null;
  }
</script>

<div class="sgds-settings" data-testid="sgds-settings">
  <div class="sgds-settings-head">
    <div class="sgds-settings-title">
      <Server size={14} />
      <span>{m.sgdsSettingsTitle()}</span>
    </div>
    <span class="sgds-led" class:on={sgdsState.connected}></span>
    <span class="sgds-state" data-testid="sgds-settings-status">
      {#if sgdsState.connecting}
        {m.sgdsConnecting()}
      {:else if sgdsState.server}
        {sgdsState.server.lab_name} · {m.sgdsConnected()}
      {:else}
        {m.sgdsNotConnected()}
      {/if}
    </span>
  </div>
  <p class="sgds-settings-desc">{m.sgdsSettingsDesc()}</p>

  <label class="sgds-field">
    <span>{m.sgdsServerUrl()}</span>
    <input
      class="pix-input"
      data-testid="sgds-settings-url"
      type="url"
      bind:value={baseUrl}
      placeholder="http://100.81.107.106:8000"
      autocomplete="off"
    />
  </label>

  <label class="sgds-field">
    <span>{m.sgdsToken()}</span>
    <input
      class="pix-input"
      data-testid="sgds-settings-token"
      type="password"
      bind:value={token}
      placeholder="sgds_…"
      autocomplete="off"
      style="font-family: monospace;"
    />
    <small>{m.sgdsTokenHelp()}</small>
  </label>

  <div class="sgds-settings-actions">
    <button
      class="pix-btn ok"
      data-testid="sgds-settings-connect"
      disabled={busy || sgdsState.connecting}
      onclick={connect}
    >
      {#if busy || sgdsState.connecting}
        <RefreshCw size={12} class="spin" /> {m.sgdsConnecting()}
      {:else}
        <Link2 size={12} /> {m.sgdsConnect()}
      {/if}
    </button>
    {#if sgdsState.configured}
      <button class="pix-btn" data-testid="sgds-settings-disconnect" onclick={disconnect}>
        <Unplug size={12} /> {m.sgdsDisconnect()}
      </button>
    {/if}
  </div>

  {#if error}
    <div class="sgds-error" data-testid="sgds-settings-error">{error}</div>
  {/if}
</div>

<style>
  .sgds-settings {
    display: flex;
    flex-direction: column;
    gap: 10px;
    font-size: 11px;
  }
  .sgds-settings-head {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .sgds-settings-title {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    font-weight: bold;
    color: var(--pix-accent-2);
  }
  .sgds-led {
    width: 8px;
    height: 8px;
    margin-left: 2px;
    background: var(--pix-border-hi);
    box-shadow: 0 0 4px rgba(0, 0, 0, 0.5);
  }
  .sgds-led.on {
    background: var(--pix-green);
    box-shadow: 0 0 5px var(--pix-green);
  }
  .sgds-state {
    color: var(--pix-fg-dim);
    font-size: 10px;
  }
  .sgds-settings-desc {
    margin: 0;
    color: var(--pix-fg-dim);
    font-size: 10px;
    line-height: 1.5;
  }
  .sgds-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .sgds-field > span {
    color: var(--pix-fg-dim);
  }
  .sgds-field small {
    color: var(--pix-fg-dim);
    font-size: 9px;
    line-height: 1.4;
  }
  .sgds-field input {
    width: 100%;
    padding: 4px 6px;
    box-sizing: border-box;
  }
  .sgds-settings-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }
  .sgds-settings-actions button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 12px;
    font-size: 10px;
  }
  .sgds-error {
    color: #ff8d85;
    font-size: 9px;
    word-break: break-word;
    line-height: 1.4;
  }
  :global(.spin) {
    animation: sgds-spin 0.9s linear infinite;
  }
  @keyframes sgds-spin {
    to { transform: rotate(360deg); }
  }
</style>