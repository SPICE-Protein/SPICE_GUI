// Graph model helpers: node creation, structural validation and a stable
// topological order. The document schema lives in types.ts so a `.spicedata`
// file can be validated without importing the executor.

import { inferColumns } from './infer';
import {
  defaultChart,
  defaultChartMapping,
  defaultPanelConfig,
  defaultTests,
  graphCanFeed,
  graphMaxInputs,
  MAX_GRAPH_NODES,
  type DataChartSettings,
  type DataGraph,
  type DataGraphEdge,
  type DataGraphNode,
  type DataGraphNodeKind,
  type DataTable
} from './types';

export type GraphIssueCode =
  | 'cycle'
  | 'unknown-node'
  | 'self-loop'
  | 'duplicate-edge'
  | 'missing-input'
  | 'extra-input'
  | 'no-source'
  | 'node-limit';

export interface GraphIssue {
  code: GraphIssueCode;
  nodeId?: string;
  detail?: string;
}

/** Inputs a node reads. Panel accepts several charts; everything else one table. */
export function inputArity(kind: DataGraphNodeKind): { min: number; max: number } {
  return { min: kind === 'source' ? 0 : 1, max: graphMaxInputs(kind) };
}

/** True when the node produces a figure rather than a table. */
export function isFigureNode(kind: DataGraphNodeKind): boolean {
  return kind === 'chart' || kind === 'panel';
}

export function outgoingEdges(graph: DataGraph, nodeId: string): DataGraphEdge[] {
  return graph.edges.filter((edge) => edge.source === nodeId);
}

export function incomingEdges(graph: DataGraph, nodeId: string): DataGraphEdge[] {
  return graph.edges.filter((edge) => edge.target === nodeId);
}

function reachesNode(graph: DataGraph, from: string, to: string, visited = new Set<string>()): boolean {
  if (from === to) return true;
  if (visited.has(from)) return false;
  visited.add(from);
  return graph.edges.some((edge) => edge.source === from && reachesNode(graph, edge.target, to, visited));
}

/**
 * Resolve a dragged connection into a directed edge, or null when the two
 * nodes cannot be joined. Dragging from an input to an output is common, so a
 * compatible pair is accepted in either direction and stored producer first.
 */
export function normalizeConnection(
  graph: DataGraph,
  first: string,
  second: string
): { source: string; target: string } | null {
  if (first === second) return null;
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const a = byId.get(first);
  const b = byId.get(second);
  if (!a || !b) return null;
  let source = a;
  let target = b;
  if (!graphCanFeed(a.kind, b.kind)) {
    if (!graphCanFeed(b.kind, a.kind)) return null;
    source = b;
    target = a;
  }
  if (graph.edges.some((edge) => edge.source === source.id && edge.target === target.id)) return null;
  const incoming = graph.edges.filter((edge) => edge.target === target.id).length;
  if (incoming >= graphMaxInputs(target.kind)) return null;
  if (reachesNode(graph, target.id, source.id)) return null;
  return { source: source.id, target: target.id };
}

/** Structural validation. Execution stops only on the issues that block it. */
export function validateGraph(graph: DataGraph): GraphIssue[] {
  const issues: GraphIssue[] = [];
  if (graph.nodes.length > MAX_GRAPH_NODES) issues.push({ code: 'node-limit' });

  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const seenEdges = new Set<string>();
  for (const edge of graph.edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) {
      issues.push({ code: 'unknown-node', nodeId: edge.target });
      continue;
    }
    if (edge.source === edge.target) {
      issues.push({ code: 'self-loop', nodeId: edge.target });
      continue;
    }
    const key = `${edge.source}->${edge.target}`;
    if (seenEdges.has(key)) issues.push({ code: 'duplicate-edge', nodeId: edge.target });
    seenEdges.add(key);
  }

  for (const node of graph.nodes) {
    const { min, max } = inputArity(node.kind);
    // Edges from a missing node are already reported and do not count as input.
    const count = incomingEdges(graph, node.id).filter((edge) => byId.has(edge.source)).length;
    if (count < min) issues.push({ code: 'missing-input', nodeId: node.id });
    if (count > max) issues.push({ code: 'extra-input', nodeId: node.id });
  }

  if (!graph.nodes.some((node) => node.kind === 'source')) issues.push({ code: 'no-source' });

  const { remaining } = topologicalOrder(graph);
  for (const id of remaining) issues.push({ code: 'cycle', nodeId: id });
  return issues;
}

/**
 * Kahn's algorithm over insertion order, so an unchanged graph always runs in
 * the same sequence. Nodes left with a positive in-degree form a cycle.
 */
export function topologicalOrder(graph: DataGraph): { order: string[]; remaining: string[] } {
  const ids = graph.nodes.map((node) => node.id);
  const indegree = new Map<string, number>(ids.map((id) => [id, 0]));
  const children = new Map<string, string[]>(ids.map((id) => [id, []]));
  const known = new Set(ids);

  for (const edge of graph.edges) {
    if (!known.has(edge.source) || !known.has(edge.target) || edge.source === edge.target) continue;
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
    children.get(edge.source)?.push(edge.target);
  }

  const queue = ids.filter((id) => (indegree.get(id) ?? 0) === 0);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const child of children.get(id) ?? []) {
      const next = (indegree.get(child) ?? 0) - 1;
      indegree.set(child, next);
      if (next === 0) queue.push(child);
    }
  }
  const remaining = ids.filter((id) => !order.includes(id));
  return { order, remaining };
}

/** First free id with the given prefix. */
export function nextNodeId(graph: DataGraph, prefix: string): string {
  const used = new Set(graph.nodes.map((node) => node.id));
  for (let index = 1; index <= MAX_GRAPH_NODES + 1; index += 1) {
    const id = `${prefix}-${index}`;
    if (!used.has(id)) return id;
  }
  return `${prefix}-${Date.now()}`;
}

/** Pick a sensible starting mapping for a chart node over `table`. */
function guessMapping(table: DataTable): ReturnType<typeof defaultChartMapping> {
  const mapping = defaultChartMapping();
  const columns = inferColumns(table, ',');
  const numeric = columns.filter((column) => column.numeric > 0);
  const text = columns.filter((column) => column.invalid > 0);
  const header = (index: number) => table.headers[index]?.trim() || `Column ${index + 1}`;
  if (numeric.length) {
    mapping.valueColumn = header(numeric[0].index);
    mapping.mode = 'long';
    if (text.length && text[0].index !== numeric[0].index) {
      mapping.groupColumn = header(text[0].index);
    }
  }
  return mapping;
}

/**
 * Create a node with defaults. `position` is the canvas location in graph
 * coordinates; `table` (the upstream table when known) seeds chart mappings.
 */
export function createNode(
  kind: DataGraphNodeKind,
  id: string,
  position: { x: number; y: number },
  table?: DataTable | null
): DataGraphNode {
  const base = { id, title: '', x: position.x, y: position.y };
  switch (kind) {
    case 'source':
      return { ...base, kind, config: { columns: [], offset: 0, limit: 0 } };
    case 'filter':
      return {
        ...base,
        kind,
        config: { mode: 'all', conditions: [{ column: table?.headers[0] ?? '', op: 'notEmpty', value: '', value2: '' }] }
      };
    case 'compute':
      return {
        ...base,
        kind,
        config: {
          name: table?.headers[0] ? `${table.headers[0]} computed` : 'computed',
          expression: '',
          overwrite: false
        }
      };
    case 'transform':
      return {
        ...base,
        kind,
        config: { column: table?.headers[0] ?? '', op: 'log10', groupBy: '', output: 'replace', name: '' }
      };
    case 'aggregate': {
      const columns = table ? inferColumns(table, ',') : [];
      const numeric = columns.find((column) => column.numeric > 0);
      const text = columns.find((column) => column.invalid > 0);
      return {
        ...base,
        kind,
        config: {
          groupColumn: text ? table!.headers[text.index] ?? '' : '',
          seriesColumn: '',
          valueColumn: numeric ? table!.headers[numeric.index] ?? '' : '',
          stats: ['n', 'mean', 'sd', 'sem']
        }
      };
    }
    case 'contingency': {
      const text = table ? inferColumns(table, ',').filter((column) => column.invalid > 0) : [];
      return {
        ...base,
        kind,
        config: {
          rowColumn: text[0] ? table!.headers[text[0].index] ?? '' : '',
          columnColumn: text[1] ? table!.headers[text[1].index] ?? '' : '',
          correction: true,
          exact: true,
          paired: false
        }
      };
    }
    case 'script':
      return {
        ...base,
        kind,
        config: {
          script:
            '-- headers and rows are 1-based Lua tables of the incoming table.\n' +
            '-- Return the table the next node should receive.\n' +
            'return { headers = headers, rows = rows }\n'
        }
      };
    case 'chart': {
      const chart: DataChartSettings = defaultChart();
      return {
        ...base,
        kind,
        config: {
          chart,
          mapping: table ? guessMapping(table) : defaultChartMapping(),
          tests: defaultTests(),
          design: 'none',
          nonlinearModel: '4pl',
          unknowns: '',
          regressionMode: 'linear',
          clusters: 3,
          covariates: [],
          interaction: true
        }
      };
    }
    case 'panel':
      return { ...base, kind, config: defaultPanelConfig() };
  }
}

/** A graph that reproduces the current single-table view. */
export function starterGraph(table: DataTable): DataGraph {
  const source = createNode('source', 'source-1', { x: 60, y: 120 });
  const chart = createNode('chart', 'chart-1', { x: 380, y: 120 }, table);
  return {
    version: 1,
    nodes: [source, chart],
    edges: [{ id: 'edge-1', source: source.id, target: chart.id }]
  };
}

/**
 * FNV-1a 64-bit over every header and cell, as 16 hex digits. Iterating the
 * table directly avoids building a multi-megabyte JSON string just to hash it.
 */
export function hashTable(table: DataTable): string {
  let hash = 0xcbf29ce484222325n;
  const primes = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  const feed = (text: string) => {
    hash ^= BigInt(text.length & 0xffff);
    hash = (hash * primes) & mask;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= BigInt(text.charCodeAt(index));
      hash = (hash * primes) & mask;
    }
  };
  feed(`r${table.rows.length}c${table.headers.length}`);
  for (const header of table.headers) feed(header);
  for (const row of table.rows) {
    for (let index = 0; index < table.headers.length; index += 1) feed(row[index] ?? '');
  }
  return hash.toString(16).padStart(16, '0');
}

/** FNV-1a 64-bit over a string, as 16 hex digits; cache keys compare text. */
export function hashText(text: string): string {
  let hash = 0xcbf29ce484222325n;
  const primes = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * primes) & mask;
  }
  return hash.toString(16).padStart(16, '0');
}