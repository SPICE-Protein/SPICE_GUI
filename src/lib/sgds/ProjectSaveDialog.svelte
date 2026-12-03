<script lang="ts">
  // Project saves only. Mounted once in the root layout so Save works the same
  // from the hub, an embedded workspace, or a bench tool.
  import { HardDrive, Server, X } from 'lucide-svelte';
  import {
    projectSaveState,
    resolveProjectSaveTarget,
    setProjectSaveServerEnabled,
  } from '$lib/project/saveTarget.svelte';
  import { projectStore } from '$lib/project/store.svelte';
  import SaveToSgdsDialog from './SaveToSgdsDialog.svelte';
  import { sgdsState } from './store.svelte';
  import type { SgdsDocument } from './types';
  import { m } from './i18n';

  let mode = $state<'choice' | 'server'>('choice');

  const pending = $derived(projectSaveState.pending);
  const name = $derived.by(() => {
    const base = pending?.name || 'project';
    return /\.spiceproj$/i.test(base) ? base : `${base}.spiceproj`;
  });

  $effect(() => {
    setProjectSaveServerEnabled(sgdsState.configured);
  });

  $effect(() => {
    if (pending) mode = 'choice';
  });

  function finish(target: 'local' | 'server' | 'cancel'): void {
    mode = 'choice';
    resolveProjectSaveTarget(target);
  }

  function handleSaved(document: SgdsDocument): void {
    projectStore.markSavedToServer(document);
    finish('server');
  }
</script>

{#if pending}
  {#if mode === 'server'}
    <SaveToSgdsDialog
      {name}
      mime="application/x-spice-project"
      bytes={pending.data}
      onsaved={handleSaved}
      onclose={() => (mode = 'choice')}
    />
  {:else}
    <div class="save-backdrop" role="presentation" onclick={() => finish('cancel')}>
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="save-dialog pix-panel"
        data-testid="project-save-target"
        onclick={(event) => event.stopPropagation()}
      >
        <div class="save-head">
          <span>{m.sgdsSaveTo()}</span>
          <button class="save-close" onclick={() => finish('cancel')} aria-label={m.sgdsCancel()}>
            <X size={14} />
          </button>
        </div>

        <p class="save-name" title={name}>{name}</p>

        <div class="save-targets">
          <button class="save-target" data-testid="project-save-local" onclick={() => finish('local')}>
            <HardDrive size={20} />
            <span>{m.sgdsSaveLocal()}</span>
          </button>
          <button class="save-target" data-testid="project-save-server" onclick={() => (mode = 'server')}>
            <Server size={20} />
            <span>{m.sgdsSaveToServer()}</span>
          </button>
        </div>
      </div>
    </div>
  {/if}
{/if}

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
    gap: 12px;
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
  .save-close {
    border: 0;
    background: transparent;
    color: var(--pix-fg-dim);
    cursor: pointer;
    padding: 2px;
  }
  .save-name {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--pix-fg-dim);
    font-size: 11px;
  }
  .save-targets {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
  .save-target {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 18px 10px;
    border: 2px solid var(--pix-border);
    background: var(--pix-bg-2);
    color: var(--pix-fg);
    font-family: var(--pix-font);
    font-size: 11px;
    cursor: pointer;
  }
  .save-target:hover {
    border-color: var(--pix-accent);
    color: var(--pix-accent);
  }
  @media (max-width: 520px) {
    .save-targets {
      grid-template-columns: 1fr;
    }
  }
</style>
