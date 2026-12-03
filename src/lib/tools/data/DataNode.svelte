<script lang="ts">
  // One graph node card. Figures show a live thumbnail of the rendered chart;
  // tables show their shape. The node never computes anything itself.
  import { Handle, Position } from '@xyflow/svelte';
  import { m } from './i18n';
  import type { GraphOutput } from './graphRun';
  import type { DataGraphNodeKind } from './types';

  interface Props {
    data: {
      kind: DataGraphNodeKind;
      title: string;
      output?: GraphOutput;
      error?: string;
      selected?: boolean;
      warningCount?: number;
    };
  }

  let { data }: Props = $props();

  function kindLabel(kind: DataGraphNodeKind): string {
    switch (kind) {
      case 'source':
        return m.dataGraphNodeSource();
      case 'filter':
        return m.dataGraphNodeFilter();
      case 'compute':
        return m.dataGraphNodeCompute();
      case 'transform':
        return m.dataGraphNodeTransform();
      case 'aggregate':
        return m.dataGraphNodeAggregate();
      case 'contingency':
        return m.dataGraphNodeContingency();
      case 'script':
        return m.dataGraphNodeScript();
      case 'chart':
        return m.dataGraphNodeChart();
      case 'panel':
        return m.dataGraphNodePanel();
    }
  }

  function errorLabel(code: string): string {
    switch (code) {
      case 'input-failed':
        return m.dataGraphErrInput();
      case 'no-chart':
        return m.dataGraphErrNoChart();
      case 'cycle':
        return m.dataGraphErrCycle();
      default:
        return code;
    }
  }

  const shape = $derived.by(() => {
    const output = data.output;
    if (!output) return '';
    if (output.kind === 'table') {
      return m.dataGraphTableShape({
        rows: output.table.rows.length,
        columns: output.table.headers.length
      });
    }
    return output.summary;
  });
</script>

<div class="gnode" class:selected={data.selected} class:error={!!data.error}>
  {#if data.kind !== 'source'}
    <Handle type="target" position={Position.Left} />
  {/if}
  <div class="gnode-head">
    <span class="gnode-kind">{kindLabel(data.kind)}</span>
    {#if data.output}<span class="gnode-dot" title={m.dataGraphUpToDate()}></span>{/if}
  </div>
  <div class="gnode-title">{data.title || kindLabel(data.kind)}</div>
  {#if data.error}
    <div class="gnode-error" title={data.error}>{errorLabel(data.error)}</div>
  {:else if data.output?.kind === 'figure'}
    <div class="gnode-thumb">{@html data.output.svg}</div>
  {:else if shape}
    <div class="gnode-shape">{shape}</div>
  {/if}
  {#if data.warningCount}
    <div class="gnode-warn">{m.dataGraphWarnings({ count: data.warningCount })}</div>
  {/if}
  {#if data.kind !== 'panel'}
    <Handle type="source" position={Position.Right} />
  {/if}
</div>

<style>
  .gnode {
    width: 230px;
    border: 1px solid var(--pix-border, #2d3442);
    border-radius: 10px;
    background: var(--pix-panel, #171b23);
    color: var(--pix-text, #e6e9ef);
    padding: 8px 10px 10px;
    font-size: 11px;
    box-shadow: 0 8px 24px rgb(0 0 0 / 25%);
  }
  .gnode.selected {
    border-color: var(--pix-purple, #b48cff);
    box-shadow: 0 0 0 1px var(--pix-purple, #b48cff), 0 8px 24px rgb(0 0 0 / 30%);
  }
  .gnode.error {
    border-color: #e5534b;
  }
  .gnode-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .gnode-kind {
    font-size: 9.5px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--pix-muted, #8b94a7);
  }
  .gnode-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #3fb950;
  }
  .gnode-title {
    margin-top: 2px;
    font-weight: 600;
    font-size: 12.5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .gnode-shape {
    margin-top: 4px;
    color: var(--pix-muted, #8b94a7);
  }
  .gnode-thumb {
    margin-top: 6px;
    border-radius: 6px;
    overflow: hidden;
    background: #fff;
    max-height: 120px;
  }
  .gnode-thumb :global(svg) {
    display: block;
    width: 100%;
    height: auto;
  }
  .gnode-error {
    margin-top: 4px;
    color: #ff8d85;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .gnode-warn {
    margin-top: 4px;
    color: #e3b341;
  }
</style>