import { describe, expect, it } from 'vitest';
import {
  createNode,
  hashTable,
  nextNodeId,
  normalizeConnection,
  starterGraph,
  topologicalOrder,
  validateGraph
} from '$lib/tools/data/graph';
import { createGraphCache, executeGraph, type GraphContext } from '$lib/tools/data/graphRun';
import type { DataAnalyzeResult } from '$lib/backend/types';
import {
  GRAPH_VERSION,
  normalizeGraph,
  type DataGraph,
  type DataGraphNode,
  type DataTable
} from '$lib/tools/data/types';

const table: DataTable = {
  headers: ['group', 'value'],
  rows: [
    ['A', '1'],
    ['A', '3'],
    ['B', '10'],
    ['B', '14']
  ]
};

function node(id: string, kind: DataGraphNode['kind'], config: unknown): DataGraphNode {
  return { id, kind, title: '', x: 0, y: 0, config } as DataGraphNode;
}

const source = node('source-1', 'source', { columns: [], offset: 0, limit: 0 });

const analyze: GraphContext['analyze'] = async (request) => {
  const groups = request.groups.map((group) => {
    const mean = group.values.length
      ? group.values.reduce((sum, value) => sum + value, 0) / group.values.length
      : 0;
    return {
      name: group.name,
      n: group.values.length,
      mean,
      sd: 0,
      sem: 0,
      ci: 0,
      median: mean,
      q1: mean,
      q3: mean,
      min: mean,
      max: mean,
      whiskerLow: mean,
      whiskerHigh: mean,
      outliers: []
    };
  });
  const data: DataAnalyzeResult = {
    groups,
    tests: [],
    pairwise: [],
    correlation: null,
    regression: null,
    band: [],
    histogram: null,
    violin: null,
    qq: null,
    matrixCorrelation: null,
    designMatrix: null,
    warnings: [],
    tables: [],
    annotations: [],
    survival: null,
    roc: null,
    bland: null,
    nonlinear: null,
    pca: null,
    clusters: null,
    regressionModels: null
  };
  return { data };
};

const context: GraphContext = {
  root: table,
  analyze,
  contingency: async () => ({
    data: {
      rowLabels: ['A', 'B'],
      columnLabels: ['x', 'y'],
      counts: [[2, 0], [1, 1]],
      rowTotals: [2, 2],
      columnTotals: [3, 1],
      total: 4,
      chiSquare: { statistic: 1.333, df: 1, p: 0.248, method: 'Pearson' },
      chiSquareYates: null,
      fisher: null,
      mcnemar: null,
      mcnemarExactP: null,
      cramersV: 0.577,
      phi: 0.577,
      expected: [],
      residuals: null,
      oddsRatio: null,
      riskRatio: null,
      warnings: []
    }
  }),
  runScript: async () => ({
    ok: true,
    table: { headers: ['group', 'value'], rows: [['A', '1.5']] },
    logs: []
  })
};

describe('graph structure', () => {
  it('creates a starter graph with a source and a guessed chart mapping', () => {
    const graph = starterGraph(table);
    expect(graph.nodes).toHaveLength(2);
    const chart = graph.nodes[1];
    expect(chart.kind).toBe('chart');
    if (chart.kind === 'chart') {
      expect(chart.config.mapping.valueColumn).toBe('value');
      expect(chart.config.mapping.groupColumn).toBe('group');
    }
    expect(validateGraph(graph)).toEqual([]);
  });

  it('reports cycles, dangling edges and missing inputs', () => {
    const graph: DataGraph = {
      version: GRAPH_VERSION,
      nodes: [
        source,
        node('filter-1', 'filter', { mode: 'all', conditions: [] }),
        node('chart-1', 'chart', createNode('chart', 'x', { x: 0, y: 0 }, table).config),
        node('chart-2', 'chart', createNode('chart', 'x', { x: 0, y: 0 }, table).config)
      ],
      edges: [
        { id: 'e1', source: 'filter-1', target: 'filter-1' },
        { id: 'e2', source: 'chart-1', target: 'filter-1' },
        { id: 'e3', source: 'filter-1', target: 'chart-1' },
        { id: 'e4', source: 'ghost', target: 'chart-2' }
      ]
    };
    const codes = validateGraph(graph).map((issue) => issue.code);
    expect(codes).toContain('self-loop');
    expect(codes).toContain('unknown-node');
    expect(codes).toContain('missing-input');
    expect(codes).toContain('cycle');
  });

  it('orders nodes deterministically', () => {
    const graph = starterGraph(table);
    expect(topologicalOrder(graph).order).toEqual(['source-1', 'chart-1']);
    expect(nextNodeId(graph, 'chart')).toBe('chart-2');
    expect(hashTable(table)).not.toBe(hashTable({ ...table, rows: table.rows.slice(0, 3) }));
  });

  it('normalises away unusable nodes and edges', () => {
    const normalized = normalizeGraph({
      nodes: [
        { id: 'a', kind: 'source', config: { columns: [0, 0, 'x'], offset: -5, limit: 'q' } },
        { id: 'a', kind: 'chart', config: {} },
        { id: 'b', kind: 'nope', config: {} },
        { id: 'c' }
      ],
      edges: [
        { id: 'e1', source: 'a', target: 'c' },
        { id: 'e2', source: 'missing', target: 'a' }
      ]
    });
    expect(normalized.nodes.map((entry) => entry.id)).toEqual(['a']);
    expect(normalized.edges).toEqual([]);
    const sourceNode = normalized.nodes[0];
    expect(sourceNode.kind).toBe('source');
    if (sourceNode.kind === 'source') {
      expect(sourceNode.config.columns).toEqual([0]);
      expect(sourceNode.config.offset).toBe(0);
    }
  });
});

describe('graph connections', () => {
  const chart = createNode('chart', 'chart-1', { x: 0, y: 0 }, table);
  const panel = node('panel-1', 'panel', { columns: 2, gap: 12, titles: true });
  const filter = createNode('filter', 'filter-1', { x: 0, y: 0 });
  const graph: DataGraph = {
    version: GRAPH_VERSION,
    nodes: [source, filter, chart, panel],
    edges: []
  };

  it('keeps a producer first even when dragged from a panel input', () => {
    expect(normalizeConnection(graph, 'panel-1', 'chart-1')).toEqual({
      source: 'chart-1',
      target: 'panel-1'
    });
    expect(normalizeConnection(graph, 'chart-1', 'filter-1')).toEqual({
      source: 'filter-1',
      target: 'chart-1'
    });
  });

  it('rejects a table into a panel and a second input into a one-input node', () => {
    expect(normalizeConnection(graph, 'filter-1', 'panel-1')).toBeNull();
    const occupied: DataGraph = {
      ...graph,
      edges: [{ id: 'e1', source: 'source-1', target: 'chart-1' }]
    };
    expect(normalizeConnection(occupied, 'filter-1', 'chart-1')).toBeNull();
  });

  it('repairs reversed and type-wrong edges when a document is loaded', () => {
    const stored = normalizeGraph({
      version: GRAPH_VERSION,
      nodes: [source, filter, chart, panel],
      edges: [
        { id: 'a', source: 'panel-1', target: 'chart-1' },
        { id: 'b', source: 'filter-1', target: 'panel-1' },
        { id: 'c', source: 'source-1', target: 'filter-1' }
      ]
    });
    expect(stored.edges).toEqual([
      { id: 'a', source: 'chart-1', target: 'panel-1' },
      { id: 'c', source: 'source-1', target: 'filter-1' }
    ]);
  });
});

describe('executeGraph', () => {
  const graph: DataGraph = {
    version: GRAPH_VERSION,
    nodes: [
      source,
      node('filter-1', 'filter', {
        mode: 'all',
        conditions: [{ column: 'group', op: 'eq', value: 'A', value2: '' }]
      }),
      {
        ...createNode('chart', 'chart-1', { x: 0, y: 0 }, table)
      }
    ],
    edges: [
      { id: 'e1', source: 'source-1', target: 'filter-1' },
      { id: 'e2', source: 'filter-1', target: 'chart-1' }
    ]
  };

  it('runs tables through transforms into a figure', async () => {
    const result = await executeGraph(graph, context, createGraphCache());
    expect(result.errors.size).toBe(0);
    const tableOutput = result.outputs.get('filter-1');
    expect(tableOutput?.kind).toBe('table');
    if (tableOutput?.kind === 'table') {
      expect(tableOutput.table.rows).toEqual([
        ['A', '1'],
        ['A', '3']
      ]);
    }
    const figure = result.outputs.get('chart-1');
    expect(figure?.kind).toBe('figure');
    if (figure?.kind === 'figure') {
      expect(figure.svg).toContain('<svg');
      expect(figure.width).toBe(900);
      expect(figure.title).toBe('Chart');
    }
  });

  it('serves unchanged branches from the cache and recomputes only the tail', async () => {
    const cache = createGraphCache();
    const first = await executeGraph(graph, context, cache);
    expect(first.cached.size).toBe(0);

    const second = await executeGraph(graph, context, cache);
    expect(second.cached).toEqual(new Set(['source-1', 'filter-1', 'chart-1']));

    const changed: DataGraph = {
      ...graph,
      nodes: graph.nodes.map((entry) =>
        entry.id === 'filter-1'
          ? {
              ...entry,
              config: { mode: 'all', conditions: [{ column: 'group', op: 'eq', value: 'B', value2: '' }] }
            } as DataGraphNode
          : entry
      )
    };
    const third = await executeGraph(changed, context, cache);
    expect(third.cached).toEqual(new Set(['source-1']));
    const filtered = third.outputs.get('filter-1');
    if (filtered?.kind === 'table') expect(filtered.table.rows).toHaveLength(2);
  });

  it('propagates a node failure instead of producing a silent empty result', async () => {
    const failing: GraphContext = {
      ...context,
      runScript: async () => ({ ok: false, logs: ['boom'], error: 'boom' })
    };
    const scripted: DataGraph = {
      version: GRAPH_VERSION,
      nodes: [source, node('script-1', 'script', { script: 'error("boom")' }), node('chart-1', 'chart', createNode('chart', 'x', { x: 0, y: 0 }, table).config)],
      edges: [
        { id: 'e1', source: 'source-1', target: 'script-1' },
        { id: 'e2', source: 'script-1', target: 'chart-1' }
      ]
    };
    const result = await executeGraph(scripted, failing);
    expect(result.errors.get('script-1')).toBe('boom');
    expect(result.errors.get('chart-1')).toBe('input-failed');
  });

  it('composes a panel from chart nodes in graph order', async () => {
    const left = { ...createNode('chart', 'chart-1', { x: 0, y: 0 }, table), title: 'Left' };
    const right = { ...createNode('chart', 'chart-2', { x: 0, y: 0 }, table), title: 'Right' };
    const paneled: DataGraph = {
      version: GRAPH_VERSION,
      nodes: [
        source,
        left,
        right,
        node('panel-1', 'panel', { columns: 2, gap: 10, titles: true })
      ],
      edges: [
        { id: 'e1', source: 'source-1', target: 'chart-1' },
        { id: 'e2', source: 'source-1', target: 'chart-2' },
        { id: 'e3', source: 'chart-1', target: 'panel-1' },
        { id: 'e4', source: 'chart-2', target: 'panel-1' }
      ]
    };
    const result = await executeGraph(paneled, context);
    const panel = result.outputs.get('panel-1');
    expect(panel?.kind).toBe('figure');
    if (panel?.kind === 'figure') {
      expect(panel.svg).toContain('Left');
      expect(panel.svg).toContain('Right');
      expect(panel.width).toBe(2 * 900 + 10);
    }
  });

  it('composes the charts that arrived when one panel input is a table', async () => {
    const filtered = createNode('filter', 'filter-1', { x: 0, y: 0 });
    const chart = { ...createNode('chart', 'chart-1', { x: 0, y: 0 }, table), title: 'Left' };
    const paneled: DataGraph = {
      version: GRAPH_VERSION,
      nodes: [source, filtered, chart, node('panel-1', 'panel', { columns: 1, gap: 8, titles: true })],
      edges: [
        { id: 'e1', source: 'source-1', target: 'filter-1' },
        { id: 'e2', source: 'source-1', target: 'chart-1' },
        { id: 'e3', source: 'filter-1', target: 'panel-1' },
        { id: 'e4', source: 'chart-1', target: 'panel-1' }
      ]
    };
    const result = await executeGraph(paneled, context);
    const panel = result.outputs.get('panel-1');
    expect(result.errors.get('panel-1')).toBeUndefined();
    expect(panel?.kind).toBe('figure');
  });

  it('feeds a contingency node from two label columns', async () => {
    const contingenced: DataGraph = {
      version: GRAPH_VERSION,
      nodes: [
        source,
        node('cont-1', 'contingency', {
          rowColumn: 'group',
          columnColumn: 'value',
          correction: true,
          exact: true,
          paired: false
        })
      ],
      edges: [{ id: 'e1', source: 'source-1', target: 'cont-1' }]
    };
    const result = await executeGraph(contingenced, context);
    const output = result.outputs.get('cont-1');
    expect(output?.kind).toBe('table');
    if (output?.kind === 'table') {
      expect(output.contingency?.total).toBe(4);
      expect(output.table.headers).toEqual(['group', 'series', 'count', 'percent']);
    }
  });
});