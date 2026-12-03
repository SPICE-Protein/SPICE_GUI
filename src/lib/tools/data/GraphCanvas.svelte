<script lang="ts">
  // Node canvas. Svelte Flow owns dragging and selection; the document graph
  // stays the source of truth, so a structural edit is written back here and a
  // position drag updates only the node coordinates.
  import { SvelteFlow, Background, Controls, type Node, type Edge } from '@xyflow/svelte';
  import { untrack } from 'svelte';
  import '@xyflow/svelte/dist/style.css';
  import DataNode from './DataNode.svelte';
  import GraphEdge from './GraphEdge.svelte';
  import { normalizeConnection } from './graph';
  import type { GraphOutput } from './graphRun';
  import type { DataGraph, DataGraphNode } from './types';

  interface Props {
    graph: DataGraph;
    outputs: Map<string, GraphOutput>;
    errors: Map<string, string>;
    selected: string | null;
    running: boolean;
    onselect: (id: string | null) => void;
    ongraphchange: (graph: DataGraph) => void;
  }

  let { graph, outputs, errors, selected, running, onselect, ongraphchange }: Props = $props();

  const nodeTypes = { data: DataNode };
  const edgeTypes = { graph: GraphEdge };
  let nodes = $state<Node[]>([]);
  let edges = $state<Edge[]>([]);
  let structure = '';

  function signatureOf(value: DataGraph): string {
    return JSON.stringify({
      nodes: value.nodes.map((node) => [node.id, node.kind, node.title, node.config]),
      edges: value.edges.map((edge) => [edge.id, edge.source, edge.target])
    });
  }

  function dataFor(node: DataGraphNode, isSelected: boolean) {
    const output = outputs.get(node.id);
    return {
      kind: node.kind,
      title: node.title,
      output,
      error: errors.get(node.id),
      selected: isSelected,
      warningCount: output?.warnings.length ?? 0
    };
  }

  // Structure changes rebuild the canvas; positions already on screen win.
  $effect(() => {
    const next = signatureOf(graph);
    if (next === structure) return;
    structure = next;
    const previous = untrack(() => nodes);
    const positions = new Map(previous.map((node) => [node.id, node.position]));
    nodes = graph.nodes.map((node) => ({
      id: node.id,
      type: 'data',
      position: positions.get(node.id) ?? { x: node.x, y: node.y },
      data: dataFor(node, node.id === selected)
    }));
    edges = graph.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: 'graph',
      data: { ondelete: removeEdge }
    }));
  });

  // Outputs and errors refresh node cards without touching their positions.
  $effect(() => {
    const current = untrack(() => nodes);
    if (!current.length) return;
    let changed = false;
    const next = current.map((node) => {
      const source = graph.nodes.find((entry) => entry.id === node.id);
      if (!source) return node;
      const data = dataFor(source, node.id === selected);
      const same =
        node.data.output === data.output &&
        node.data.error === data.error &&
        node.data.title === data.title &&
        node.data.selected === data.selected &&
        node.data.warningCount === data.warningCount;
      if (same) return node;
      changed = true;
      return { ...node, data };
    });
    if (changed) nodes = next;
  });

  function handleConnect(connection: { source?: string | null; target?: string | null }): void {
    const { source, target } = connection;
    if (!source || !target) return;
    const edge = normalizeConnection(graph, source, target);
    if (!edge) return;
    ongraphchange({
      ...graph,
      edges: [...graph.edges, { id: `edge-${Date.now().toString(36)}`, ...edge }]
    });
  }

  function removeEdge(id: string): void {
    ongraphchange({ ...graph, edges: graph.edges.filter((edge) => edge.id !== id) });
  }

  function handleDelete(deleted: { nodes: Node[]; edges: Edge[] }): void {
    const nodeIds = new Set(deleted.nodes.map((node) => node.id));
    const edgeIds = new Set(deleted.edges.map((edge) => edge.id));
    ongraphchange({
      ...graph,
      nodes: graph.nodes.filter((node) => !nodeIds.has(node.id)),
      edges: graph.edges.filter(
        (edge) => !edgeIds.has(edge.id) && !nodeIds.has(edge.source) && !nodeIds.has(edge.target)
      )
    });
    if (selected && nodeIds.has(selected)) onselect(null);
  }

  function handleDragStop(dragged: { nodes: Node[] }): void {
    const positions = new Map(dragged.nodes.map((node) => [node.id, node.position]));
    ongraphchange({
      ...graph,
      nodes: graph.nodes.map((node) => {
        const position = positions.get(node.id);
        return position ? { ...node, x: position.x, y: position.y } : node;
      })
    });
  }
</script>

<div class="gcanvas" class:running>
  <SvelteFlow
    bind:nodes
    bind:edges
    {nodeTypes}
    {edgeTypes}
    fitView
    minZoom={0.2}
    maxZoom={1.8}
    deleteKey={['Backspace', 'Delete']}
    onconnect={handleConnect}
    ondelete={handleDelete}
    onnodedragstop={handleDragStop}
    onnodeclick={({ node }) => onselect(node.id)}
    onpaneclick={() => onselect(null)}
  >
    <Background gap={18} size={1} />
    <Controls />
  </SvelteFlow>
  {#if running}
    <div class="gcanvas-run">…</div>
  {/if}
</div>

<style>
  .gcanvas {
    position: relative;
    height: 100%;
    min-height: 460px;
    border: 1px solid var(--pix-border, #2d3442);
    border-radius: 12px;
    overflow: hidden;
    background: var(--pix-bg, #0e1117);
  }
  .gcanvas.running::after {
    content: '';
    position: absolute;
    inset: 0;
    pointer-events: none;
    box-shadow: inset 0 0 0 2px rgb(180 140 255 / 35%);
    border-radius: 12px;
  }
  .gcanvas-run {
    position: absolute;
    top: 8px;
    right: 12px;
    color: #b48cff;
    font-size: 12px;
  }
</style>