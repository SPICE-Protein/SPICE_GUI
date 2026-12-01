import { describe, expect, it } from 'vitest';
import { analyzeProject, groupLabels, UNGROUPED, valueCount } from '$lib/tools/data/dataset';
import { defaultDataProject, type DataProject, type DataView } from '$lib/tools/data/types';

function project(
  table: DataProject['table'],
  view: Partial<DataView>,
  delimiter: DataProject['source']['delimiter'] = ','
): DataProject {
  const base = defaultDataProject();
  return {
    ...base,
    source: { ...base.source, name: 'test.csv', delimiter },
    table,
    view: { ...base.view, ...view }
  };
}

describe('groupLabels', () => {
  it('lists long-table groups in first-seen order and names the ungrouped rows', () => {
    const data = project(
      { headers: ['condition', 'value'], rows: [['b', '1'], ['', '2'], ['a', '3'], ['b', '4']] },
      { mode: 'long', valueColumn: 1, groupColumn: 0 }
    );
    expect(groupLabels(data)).toEqual(['b', UNGROUPED, 'a']);
  });

  it('uses headers for wide and paired mappings', () => {
    const wide = project(
      { headers: ['ctl', 'drug', 'x'], rows: [['1', '2', '3']] },
      { mode: 'wide', selectedColumns: [2, 0] }
    );
    expect(groupLabels(wide)).toEqual(['x', 'ctl']);

    const paired = project(
      { headers: ['before', 'after'], rows: [['1', '2']] },
      { mode: 'paired', pairedA: 0, pairedB: 1 }
    );
    expect(groupLabels(paired)).toEqual(['before', 'after']);
  });

  it('falls back to the value column name when there is no group column', () => {
    const data = project(
      { headers: ['value'], rows: [['1'], ['2']] },
      { mode: 'long', valueColumn: 0 }
    );
    expect(groupLabels(data)).toEqual(['value']);
  });
});

describe('analyzeProject', () => {
  it('splits a long table by group and counts dropped cells', () => {
    const data = project(
      {
        headers: ['condition', 'value'],
        rows: [
          ['a', '1'],
          ['b', '2'],
          ['a', '3'],
          ['b', 'NA'],
          ['a', '5']
        ]
      },
      { mode: 'long', valueColumn: 1, groupColumn: 0 }
    );
    const analysis = analyzeProject(data);
    expect(analysis.groups.map((group) => [group.name, group.values, group.excluded])).toEqual([
      ['a', [1, 3, 5], 0],
      ['b', [2], 1]
    ]);
    expect(valueCount(analysis)).toBe(4);
    expect(analysis.warnings).toContainEqual({ code: 'missing_dropped', count: 1 });
    expect(analysis.paired).toBeNull();
  });

  it('honours the per-group include toggles', () => {
    const data = project(
      { headers: ['g', 'v'], rows: [['a', '1'], ['b', '2'], ['b', '3']] },
      { mode: 'long', valueColumn: 1, groupColumn: 0, includeGroups: { b: false } }
    );
    const analysis = analyzeProject(data);
    expect(analysis.groups.map((group) => group.name)).toEqual(['a']);
    expect(valueCount(analysis)).toBe(1);
  });

  it('takes each selected wide column as its own group', () => {
    const data = project(
      {
        headers: ['ctl', 'skip', 'drug'],
        rows: [
          ['1', '9', '2'],
          ['', '8', '3'],
          ['3', '7', '']
        ]
      },
      { mode: 'wide', selectedColumns: [2, 0] }
    );
    const analysis = analyzeProject(data);
    expect(analysis.groups).toEqual([
      { name: 'drug', values: [2, 3], excluded: 1 },
      { name: 'ctl', values: [1, 3], excluded: 1 }
    ]);
    expect(analysis.warnings).toContainEqual({ code: 'missing_dropped', count: 2 });
  });

  it('pairs two columns by row and drops rows missing either side', () => {
    const data = project(
      {
        headers: ['before', 'after'],
        rows: [
          ['1', '2'],
          ['3', ''],
          ['5', '6']
        ]
      },
      { mode: 'paired', pairedA: 0, pairedB: 1 }
    );
    const analysis = analyzeProject(data);
    expect(analysis.paired?.a.values).toEqual([1, 5]);
    expect(analysis.paired?.b.values).toEqual([2, 6]);
    expect(analysis.groups.map((group) => group.excluded)).toEqual([1, 1]);
    expect(analysis.series).toEqual([{ name: 'after', points: [{ x: 1, y: 2 }, { x: 5, y: 6 }] }]);
    expect(analysis.warnings).toContainEqual({ code: 'missing_dropped', count: 1 });
  });

  it('warns when paired mode cannot build a pair', () => {
    const data = project(
      { headers: ['only'], rows: [['1']] },
      { mode: 'paired', pairedA: 0, pairedB: 0 }
    );
    const analysis = analyzeProject(data);
    expect(analysis.paired).toBeNull();
    expect(analysis.warnings.map((warning) => warning.code)).toContain('unpaired_columns');
  });

  it('builds one x/y series per group for scatter charts', () => {
    const data = project(
      {
        headers: ['condition', 'time', 'signal'],
        rows: [
          ['a', '0', '1'],
          ['b', '0', '2'],
          ['a', '1', '3'],
          ['b', '1', ''],
          ['a', '2', '5']
        ]
      },
      { mode: 'long', valueColumn: 2, groupColumn: 0, xColumn: 1 }
    );
    const analysis = analyzeProject(data);
    expect(analysis.series).toEqual([
      { name: 'a', points: [{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }] },
      { name: 'b', points: [{ x: 0, y: 2 }] }
    ]);
  });

  it('reports missing numbers instead of throwing', () => {
    const data = project(
      { headers: ['a', 'b'], rows: [['x', 'y']] },
      { mode: 'wide', selectedColumns: [0, 1] }
    );
    const analysis = analyzeProject(data);
    expect(analysis.groups.every((group) => group.values.length === 0)).toBe(true);
    const codes = analysis.warnings.map((warning) => warning.code);
    expect(codes).toContain('no_numeric_columns');
    expect(codes).toContain('no_values');
  });

  it('reads comma decimals when the delimiter is not a comma', () => {
    const data = project(
      { headers: ['g', 'v'], rows: [['a', '1,5'], ['a', '2,5']] },
      { mode: 'long', valueColumn: 1, groupColumn: 0 },
      ';'
    );
    expect(analyzeProject(data).groups[0].values).toEqual([1.5, 2.5]);
  });
});
