// Deterministic graph executor. Nodes run in topological order; every output
// carries a key derived from the node config and its inputs, so an unchanged
// branch is served from the cache and never re-analysed. Statistics and
// contingency tests are the same Rust commands the workbench uses.
import type { DataAnalyzeRequest, DataAnalyzeResult, DataContingencyRequest, DataContingencyResult } from '$lib/backend/types';
import { buildAnalyzeRequest, buildChartInput, projectForTable } from './analysis';
import { chartSummaryText, renderDataChart } from './charts';
import { analyzeProject } from './dataset';
import { hashTable, hashText, topologicalOrder } from './graph';
import {
  aggregateTable,
  applyCompute,
  applyFilter,
  applyTransform,
  contingencyPairs,
  contingencyTable
} from './ops';
import { renderPanel, type PanelChart } from './panel';
import type { ScriptOutcome } from './tableScript';
import type { DataGraph, DataGraphNode, DataTable } from './types';

export interface GraphTableOutput {
  kind: 'table';
  key: string;
  table: DataTable;
  contingency?: DataContingencyResult;
  warnings: string[];
  log?: string[];
}

export interface GraphFigureOutput {
  kind: 'figure';
  key: string;
  title: string;
  svg: string;
  width: number;
  height: number;
  summary: string;
  warnings: string[];
}

export type GraphOutput = GraphTableOutput | GraphFigureOutput;

export interface GraphContext {
  /** The document table every source node reads. */
  root: DataTable;
  analyze: (request: DataAnalyzeRequest) => Promise<{ data: DataAnalyzeResult | null; error?: string }>;
  contingency: (
    request: DataContingencyRequest
  ) => Promise<{ data: DataContingencyResult | null; error?: string }>;
  runScript: (script: string, table: DataTable) => Promise<ScriptOutcome>;
}

export interface GraphCache {
  entries: Map<string, GraphOutput>;
}

export interface GraphRunResult {
  outputs: Map<string, GraphOutput>;
  errors: Map<string, string>;
  order: string[];
  /** Nodes served from the cache this run. */
  cached: Set<string>;
}

export function createGraphCache(): GraphCache {
  return { entries: new Map() };
}

function outputKey(node: DataGraphNode, inputKeys: string[]): string {
  return hashText(`${node.kind}|${JSON.stringify(node.config)}|${inputKeys.join(',')}`);
}

/** Source nodes hash the document table too, so an edited cell invalidates them. */
function nodeKey(node: DataGraphNode, inputKeys: string[], rootKey: string): string {
  return node.kind === 'source'
    ? hashText(`source|${JSON.stringify(node.config)}|${rootKey}`)
    : outputKey(node, inputKeys);
}

function sourceTable(root: DataTable, node: Extract<DataGraphNode, { kind: 'source' }>): DataTable {
  const columns = node.config.columns
    .filter((index) => index >= 0 && index < root.headers.length)
    .filter((index, position, list) => list.indexOf(index) === position);
  const width = columns.length ? columns : root.headers.map((_, index) => index);
  const headers = width.map((index) => root.headers[index] ?? `Column ${index + 1}`);
  const offset = Math.max(0, node.config.offset);
  const limit = node.config.limit > 0 ? node.config.limit : root.rows.length;
  const rows: string[][] = [];
  for (let index = offset; index < root.rows.length && rows.length < limit; index += 1) {
    const row = root.rows[index] ?? [];
    rows.push(width.map((column) => row[column] ?? ''));
  }
  return { headers, rows };
}

/**
 * Execute every node that can run. Structural problems become per-node errors
 * (or a cycle error) instead of throwing, so the canvas can show which node
 * needs attention.
 */
export async function executeGraph(
  graph: DataGraph,
  context: GraphContext,
  cache: GraphCache = createGraphCache(),
  onNode?: (id: string, output: GraphOutput) => void
): Promise<GraphRunResult> {
  const outputs = new Map<string, GraphOutput>();
  const errors = new Map<string, string>();
  const cached = new Set<string>();
  const { order, remaining } = topologicalOrder(graph);
  for (const id of remaining) errors.set(id, 'cycle');
  const rootKey = hashTable(context.root);

  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const inputsOf = (id: string): string[] =>
    graph.edges.filter((edge) => edge.target === id).map((edge) => edge.source);

  for (const id of order) {
    const node = byId.get(id);
    if (!node) continue;
    const inputIds = inputsOf(id);
    const inputOutputs: GraphOutput[] = [];
    let missing = 0;
    for (const inputId of inputIds) {
      const output = outputs.get(inputId);
      if (!output) missing += 1;
      else inputOutputs.push(output);
    }
    // A panel composes whatever figures arrived; a failed table branch beside
    // it must not blank the whole figure. Every other node needs all inputs.
    if (missing && node.kind !== 'panel') {
      errors.set(id, 'input-failed');
      continue;
    }
    if (node.kind === 'panel' && !inputOutputs.some((output) => output.kind === 'figure')) {
      errors.set(id, missing ? 'input-failed' : 'no-chart');
      continue;
    }
    const inputKeys = inputOutputs.map((output) => output.key);
    const key = nodeKey(node, inputKeys, rootKey);
    const hit = cache.entries.get(id);
    if (hit && hit.key === key) {
      outputs.set(id, hit);
      cached.add(id);
      onNode?.(id, hit);
      continue;
    }

    try {
      const output = await runNode(node, inputOutputs, context, key);
      if (!output) {
        errors.set(id, 'input-failed');
        continue;
      }
      cache.entries.set(id, output);
      outputs.set(id, output);
      onNode?.(id, output);
    } catch (error) {
      errors.set(id, error instanceof Error ? error.message : String(error));
    }
  }

  // Drop cache entries for nodes that no longer exist.
  for (const id of [...cache.entries.keys()]) {
    if (!byId.has(id)) cache.entries.delete(id);
  }
  return { outputs, errors, order, cached };
}

async function runNode(
  node: DataGraphNode,
  inputs: GraphOutput[],
  context: GraphContext,
  key: string
): Promise<GraphOutput | null> {
  const tableInput = inputs[0]?.kind === 'table' ? inputs[0] : null;

  switch (node.kind) {
    case 'source': {
      const table = sourceTable(context.root, node);
      return { kind: 'table', key, table, warnings: [] };
    }
    case 'filter': {
      if (!tableInput) return null;
      const result = applyFilter(tableInput.table, node);
      return { kind: 'table', key, table: result.table, warnings: result.warnings };
    }
    case 'compute': {
      if (!tableInput) return null;
      const result = applyCompute(tableInput.table, node.config);
      return { kind: 'table', key, table: result.table, warnings: result.warnings };
    }
    case 'transform': {
      if (!tableInput) return null;
      const result = applyTransform(tableInput.table, node.config);
      return { kind: 'table', key, table: result.table, warnings: result.warnings };
    }
    case 'aggregate': {
      if (!tableInput) return null;
      const result = aggregateTable(tableInput.table, node.config);
      return { kind: 'table', key, table: result.table, warnings: result.warnings };
    }
    case 'contingency': {
      if (!tableInput) return null;
      const pairs = contingencyPairs(tableInput.table, node.config);
      if (!pairs.rows.length) {
        return { kind: 'table', key, table: { headers: ['group', 'series', 'count', 'percent'], rows: [] }, warnings: pairs.warnings };
      }
      const response = await context.contingency({
        rows: pairs.rows,
        columns: pairs.columns,
        correction: node.config.correction,
        exact: node.config.exact,
        paired: node.config.paired
      });
      if (!response.data) {
        throw new Error(response.error ?? 'contingency failed');
      }
      const table = contingencyTable(response.data.rowLabels, response.data.columnLabels, response.data.counts);
      const warnings = [...pairs.warnings, ...response.data.warnings];
      if (pairs.dropped) warnings.push(`blank-pairs:${pairs.dropped}`);
      return { kind: 'table', key, table, contingency: response.data, warnings };
    }
    case 'script': {
      if (!tableInput) return null;
      const outcome = await context.runScript(node.config.script, tableInput.table);
      if (!outcome.ok || !outcome.table) {
        throw new Error(outcome.error ?? 'script failed');
      }
      return { kind: 'table', key, table: outcome.table, warnings: [], log: outcome.logs };
    }
    case 'chart': {
      if (!tableInput) return null;
      const project = projectForTable(tableInput.table, node);
      const data = analyzeProject(project);
      const request = buildAnalyzeRequest(project, data, node.config.chart.kind);
      const response = await context.analyze(request);
      const warnings: string[] = [...data.warnings.map((warning) => warning.code)];
      if (!response.data) warnings.push(response.error ? `analysis:${response.error}` : 'analysis-unavailable');
      const input = buildChartInput(project, data, response.data, node.config.chart.kind);
      const doc = renderDataChart(input);
      return {
        kind: 'figure',
        key,
        title: node.title || node.config.chart.title || 'Chart',
        svg: doc.svg,
        width: doc.width,
        height: doc.height,
        summary: chartSummaryText(input),
        warnings
      };
    }
    case 'panel': {
      const charts: PanelChart[] = [];
      for (const input of inputs) {
        if (input.kind !== 'figure') continue;
        charts.push({
          title: input.title,
          svg: input.svg,
          width: input.width,
          height: input.height
        });
      }
      if (!charts.length) return null;
      const doc = renderPanel(charts, node.config.columns, node.config.gap, node.config.titles);
      return {
        kind: 'figure',
        key,
        title: node.title || `Panel (${charts.length})`,
        svg: doc.svg,
        width: doc.width,
        height: doc.height,
        summary: `${charts.length} charts in ${node.config.columns} columns`,
        warnings: []
      };
    }
  }
}
