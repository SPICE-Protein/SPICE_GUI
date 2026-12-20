<script lang="ts">
  import { backend } from '$lib/backend/api';
  import type { EngineCommandOut } from '$lib/backend/types';
  import { Play, RotateCcw } from 'lucide-svelte';

  let {
    onResult = null as ((result: EngineCommandOut) => void) | null,
  } = $props<{ onResult?: ((result: EngineCommandOut) => void) | null }>();

  let line = $state('status');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let logs = $state<string[]>([]);
  let suggestions = $state<string[]>([]);
  let history = $state<string[]>([]);
  let historyIndex = $state(-1);
  let dockPoses = $state<NonNullable<EngineCommandOut['report']['dockPoses']>>([]);

  async function complete() {
    if (!line.trim()) {
      suggestions = [];
      return;
    }
    suggestions = (await backend.completeCommand(line)).slice(0, 8);
  }

  async function run() {
    const command = line.trim();
    if (!command || busy) return;
    busy = true;
    error = null;
    suggestions = [];
    history = [command, ...history.filter((item) => item !== command)].slice(0, 30);
    historyIndex = -1;
    try {
      const result = await backend.command(command);
      logs = [...logs, `> ${command}`, ...result.data.report.logs].slice(-80);
      dockPoses = result.data.report.dockPoses ?? [];
      if (result.error) error = result.error;
      onResult?.(result.data);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      logs = [...logs, `> ${command}`, `ERROR: ${error}`].slice(-80);
    } finally {
      busy = false;
    }
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter') {
      event.preventDefault();
      void run();
      return;
    }
    if (event.key === 'Tab' && suggestions.length) {
      event.preventDefault();
      line = suggestions[0];
      suggestions = [];
      return;
    }
    if (event.key === 'ArrowUp' && history.length) {
      event.preventDefault();
      historyIndex = Math.min(historyIndex + 1, history.length - 1);
      line = history[historyIndex];
    } else if (event.key === 'ArrowDown' && historyIndex >= 0) {
      event.preventDefault();
      historyIndex -= 1;
      line = historyIndex < 0 ? '' : history[historyIndex];
    }
  }

  function clearOutput() {
    logs = [];
    dockPoses = [];
    error = null;
  }
</script>

<section class="command-panel">
  <div class="command-head">
    <div>
      <div class="pix-title">SPICE Engine Command System</div>
      <div class="pix-dim command-hint">Enter engine commands directly · Tab completes · ↑/↓ history</div>
    </div>
    <button class="pix-btn-reset" type="button" onclick={clearOutput} title="Clear output">
      <RotateCcw size={12} />
    </button>
  </div>

  <div class="command-input-row">
    <span class="prompt">&gt;</span>
    <input
      class="pix-input command-input"
      bind:value={line}
      oninput={() => void complete()}
      onkeydown={onKeydown}
      placeholder="step 20 · measure rg · dock ligand.pdbqt pocket=1"
      aria-label="SPICE Engine command"
      disabled={busy}
    />
    <button class="pix-btn-reset command-run" type="button" onclick={run} disabled={busy || !line.trim()}>
      <Play size={12} />
    </button>
  </div>

  {#if suggestions.length}
    <div class="suggestions">
      {#each suggestions as suggestion}
        <button type="button" onclick={() => { line = suggestion; suggestions = []; }}>
          {suggestion}
        </button>
      {/each}
    </div>
  {/if}

  {#if error}<div class="command-error">{error}</div>{/if}

  {#if logs.length}
    <div class="command-output" aria-live="polite">
      {#each logs as entry}
        <div>{entry}</div>
      {/each}
    </div>
  {/if}

  {#if dockPoses.length}
    <div class="dock-results">
      <div class="pix-subtitle">Docking poses</div>
      <div class="dock-table">
        <div class="dock-row dock-header"><span>#</span><span>Affinity</span><span>Inter</span><span>Intra</span></div>
        {#each dockPoses as pose}
          <div class="dock-row">
            <span>{pose.rank}</span>
            <span>{pose.affinity.toFixed(2)}</span>
            <span>{pose.inter.toFixed(2)}</span>
            <span>{pose.intra.toFixed(2)}</span>
          </div>
        {/each}
      </div>
    </div>
  {/if}

  <div class="command-examples pix-dim">
    <span>step 20</span><span>measure rg temp</span><span>pockets top=3</span><span>dock ligand.pdbqt pocket=1</span>
  </div>
</section>

<style>
  .command-panel {
    margin-top: 8px;
    padding: 8px;
    border: 1px solid var(--pix-border);
    background: var(--pix-bg-2);
    font-size: 10px;
  }
  .command-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
  .command-hint { margin-top: 3px; line-height: 1.3; }
  .command-input-row { display: flex; align-items: center; gap: 4px; margin-top: 7px; }
  .prompt { color: var(--pix-accent-2); font-weight: 700; }
  .command-input { flex: 1; min-width: 0; font-family: var(--pix-font); font-size: 10px; height: 25px; }
  .command-run { flex: 0 0 26px; height: 25px; padding: 0; display: inline-flex; align-items: center; justify-content: center; }
  .suggestions { display: flex; flex-wrap: wrap; gap: 3px; padding: 4px 0; }
  .suggestions button { border: 1px solid var(--pix-border); background: var(--pix-bg-3); color: var(--pix-fg-dim); font: inherit; padding: 2px 5px; cursor: pointer; }
  .suggestions button:hover { color: var(--pix-fg); border-color: var(--pix-accent); }
  .command-error { margin-top: 5px; color: var(--pix-red); word-break: break-word; }
  .command-output { max-height: 120px; overflow: auto; margin-top: 6px; padding: 5px; border: 1px solid var(--pix-border); background: #090c12; color: var(--pix-fg-dim); font-family: var(--pix-font); line-height: 1.4; white-space: pre-wrap; }
  .dock-results { margin-top: 7px; }
  .dock-table { border: 1px solid var(--pix-border); margin-top: 4px; }
  .dock-row { display: grid; grid-template-columns: 28px repeat(3, 1fr); gap: 4px; padding: 3px 5px; border-top: 1px solid var(--pix-border); color: var(--pix-fg-dim); }
  .dock-row:first-child { border-top: 0; }
  .dock-header { color: var(--pix-accent-2); border-top: 0; }
  .command-examples { display: flex; flex-wrap: wrap; gap: 4px 8px; margin-top: 6px; line-height: 1.3; }
</style>
