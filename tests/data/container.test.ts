import { describe, expect, it } from 'vitest';
import {
  DATA_FILE_EXTENSION,
  dataFileName,
  decodeDataFile,
  encodeDataFile,
  looksLikeDataContainer,
  readDataFile
} from '$lib/tools/data/container';
import {
  defaultDataProject,
  defaultGraph,
  GRAPH_VERSION,
  normalizeDataProject,
  type DataProject
} from '$lib/tools/data/types';

function project(rows: string[][]): DataProject {
  const base = defaultDataProject();
  return {
    ...base,
    title: 'Trial / one',
    table: { headers: ['group', 'value', 'note'], rows },
    graph: {
      version: GRAPH_VERSION,
      nodes: [
        {
          id: 'source-1',
          kind: 'source',
          title: '',
          x: 10,
          y: 20,
          config: { columns: [], offset: 0, limit: 0 }
        },
        {
          id: 'chart-1',
          kind: 'chart',
          title: 'Means',
          x: 300,
          y: 20,
          config: {
            chart: { ...base.chart, title: 'Means', legendPosition: 'top' },
            mapping: {
              mode: 'long',
              valueColumn: 'value',
              groupColumn: 'group',
              xColumn: '',
              selectedColumns: [],
              pairedA: '',
              pairedB: '',
              factorBColumn: '',
              subjectColumn: '',
              timeColumn: '',
              eventColumn: '',
              classColumn: '',
              truthColumn: '',
              predictorColumns: []
            },
            tests: base.tests,
            design: 'none',
            nonlinearModel: '4pl',
            unknowns: '',
            regressionMode: 'linear',
            clusters: 3,
            covariates: [],
            interaction: true
          }
        }
      ],
      edges: [{ id: 'edge-1', source: 'source-1', target: 'chart-1' }]
    }
  };
}

describe('SPDB container', () => {
  it('round-trips every cell verbatim, including tabs, quotes and newlines', async () => {
    const source = project([
      ['A', '1.50', 'tab\there'],
      ['B', '2', 'line\nbreak and "quotes"'],
      ['A', '', ''],
      ['B', '3.000', 'spaced  ']
    ]);
    const bytes = await encodeDataFile(source);
    expect(looksLikeDataContainer(bytes)).toBe(true);
    expect(bytes[4]).toBe(1);

    const restored = await readDataFile(bytes);
    expect(restored).not.toBeNull();
    expect(restored!.table).toEqual(source.table);
    expect(restored!.title).toBe('Trial / one');
    expect(restored!.graph.nodes).toHaveLength(2);
    expect(restored!.graph.nodes[1].config).toMatchObject({ chart: { legendPosition: 'top' } });
    expect(restored!.version).toBe(3);
  });

  it('shrinks a repetitive table and still decodes it', async () => {
    const rows = Array.from({ length: 4000 }, (_, index) => ['control', String(index % 7), 'repeat']);
    const bytes = await encodeDataFile(project(rows));
    const raw = await encodeDataFile({ ...project([['A', '1', 'x']]), title: '' });
    expect(bytes.length).toBeLessThan(rows.length * 12);
    expect(raw.length).toBeGreaterThan(16);
    const restored = await readDataFile(bytes);
    expect(restored!.table.rows).toHaveLength(4000);
    expect(restored!.table.rows[3999]).toEqual(['control', '2', 'repeat']);
  });

  it('accepts a legacy JSON export', async () => {
    const legacy = project([['A', '1', 'x']]);
    const bytes = new TextEncoder().encode(JSON.stringify(legacy));
    const restored = await readDataFile(bytes);
    expect(restored?.table.rows).toEqual([['A', '1', 'x']]);
  });

  it('reports a truncated file instead of inventing a table', async () => {
    const bytes = await encodeDataFile(project([['A', '1', 'x']]));
    const cut = bytes.slice(0, 24);
    expect(await readDataFile(cut)).toBeNull();
    await expect(decodeDataFile(cut)).rejects.toThrow();
  });

  it('builds a file name from the title', () => {
    const value = project([]);
    expect(dataFileName(value)).toBe('Trial one.spicedata');
    expect(DATA_FILE_EXTENSION).toBe('spicedata');
    expect(dataFileName({ ...value, title: '' })).toBe('dataset.spicedata');
  });

  it('keeps a v2 payload without a graph openable', () => {
    const legacy = JSON.parse(JSON.stringify(project([['A', '1', 'x']])));
    legacy.version = 2;
    delete legacy.graph;
    const normalized = normalizeDataProject(legacy);
    expect(normalized?.version).toBe(3);
    expect(normalized?.graph).toEqual(defaultGraph());
  });
});