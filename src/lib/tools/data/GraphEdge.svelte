<script lang="ts">
  // Edge with a visible delete control at its midpoint. Svelte Flow's delete
  // key works on selected edges, but the edge stroke is thin and easy to miss,
  // so the button gives the connection its own target.
  import { BaseEdge, getSmoothStepPath, type EdgeProps } from '@xyflow/svelte';
  import { m } from './i18n';

  interface EdgeData {
    ondelete?: (id: string) => void;
  }

  type Props = Omit<EdgeProps, 'data'> & { data?: EdgeData };

  let {
    id,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    markerEnd,
    style,
    data
  }: Props = $props();

  const [path, labelX, labelY] = $derived(
    getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
  );

  function remove(event: MouseEvent): void {
    event.stopPropagation();
    data?.ondelete?.(id);
  }

  function removeWithKey(event: KeyboardEvent): void {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    data?.ondelete?.(id);
  }
</script>

<BaseEdge {id} {path} {markerEnd} {style} interactionWidth={24} />
<g
  class="gedge-delete"
  transform={`translate(${labelX} ${labelY})`}
  role="button"
  tabindex="0"
  aria-label={m.dataGraphDeleteEdge()}
  data-testid="data-graph-edge-delete"
  onclick={remove}
  onkeydown={removeWithKey}
>
  <title>{m.dataGraphDeleteEdge()}</title>
  <circle r="9" />
  <path d="M -3.2 -3.2 L 3.2 3.2 M 3.2 -3.2 L -3.2 3.2" />
</g>

<style>
  .gedge-delete {
    cursor: pointer;
    pointer-events: all;
    opacity: 0.55;
    transition: opacity 0.12s;
  }
  .gedge-delete:hover {
    opacity: 1;
  }
  .gedge-delete circle {
    fill: var(--pix-panel, #171b23);
    stroke: var(--pix-border-hi, #4a5a82);
    stroke-width: 1;
  }
  .gedge-delete:hover circle {
    stroke: #e5534b;
  }
  .gedge-delete path {
    stroke: var(--pix-muted, #8b94a7);
    stroke-width: 1.5;
    stroke-linecap: round;
  }
  .gedge-delete:hover path {
    stroke: #ff8d85;
  }
</style>