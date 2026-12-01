import { describe, expect, it } from 'vitest';
import {
  aggregateTable,
  applyCompute,
  applyFilter,
  applyTransform,
  contingencyPairs,
  contingencyTable,
  formatCell
} from '$lib/tools/data/ops';
import type { DataTable } from '$lib/tools/data/types';

const table: DataTable = {
  headers: ['group', 'value', 'batch'],
  rows: [
    ['A', '10', '1'],
    ['A', '20', '1'],
    ['B', '5', '2'],
    ['B', '', '2'],
    ['C', '40', '3']
  ]
};

describe('applyFilter', () => {
  it('keeps rows matching every condition', () => {
    const result = applyFilter(table, {
      id: 'f',
      kind: 'filter',
      title: '',
      x: 0,
      y: 0,
      config: {
        mode: 'all',
        conditions: [
          { column: 'group', op: 'ne', value: 'C', value2: '' },
          { column: 'value', op: 'gt', value: '4', value2: '' }
        ]
      }
    });
    expect(result.table.rows.map((row) => row[0])).toEqual(['A', 'A', 'B']);
    expect(result.dropped).toBe(2);
  });

  it('supports any-mode, in-lists, between and emptiness', () => {
    const any = applyFilter(table, {
      id: 'f',
      kind: 'filter',
      title: '',
      x: 0,
      y: 0,
      config: {
        mode: 'any',
        conditions: [
          { column: 'value', op: 'empty', value: '', value2: '' },
          { column: 'group', op: 'in', value: 'C', value2: '' }
        ]
      }
    });
    expect(any.table.rows.map((row) => row[0])).toEqual(['B', 'C']);

    const between = applyFilter(table, {
      id: 'f',
      kind: 'filter',
      title: '',
      x: 0,
      y: 0,
      config: {
        mode: 'all',
        conditions: [{ column: 'value', op: 'between', value: '10', value2: '20' }]
      }
    });
    expect(between.table.rows).toHaveLength(2);
  });

  it('reports an unknown column instead of treating it as a pass', () => {
    const result = applyFilter(table, {
      id: 'f',
      kind: 'filter',
      title: '',
      x: 0,
      y: 0,
      config: {
        mode: 'all',
        conditions: [{ column: 'nope', op: 'notEmpty', value: '', value2: '' }]
      }
    });
    expect(result.table.rows).toHaveLength(0);
    expect(result.warnings).toContain('unknown-column:nope');
  });
});

describe('applyCompute', () => {
  it('adds a computed column and counts blanks', () => {
    const result = applyCompute(table, {
      name: 'double',
      expression: 'value * 2',
      overwrite: false
    });
    expect(result.table.headers).toEqual(['group', 'value', 'batch', 'double']);
    expect(result.table.rows.map((row) => row[3])).toEqual(['20', '40', '10', '', '80']);
    expect(result.warnings).toContain('blank-results:1');
  });

  it('refuses to overwrite an existing column unless asked', () => {
    const conflict = applyCompute(table, { name: 'value', expression: '1', overwrite: false });
    expect(conflict.table).toBe(table);
    expect(conflict.warnings[0]).toBe('column-exists:value');
    const replaced = applyCompute(table, { name: 'value', expression: '3', overwrite: true });
    expect(replaced.table.rows[0][1]).toBe('3');
  });

  it('surfaces a broken expression as a warning', () => {
    const result = applyCompute(table, { name: 'x', expression: 'value +', overwrite: false });
    expect(result.table).toBe(table);
    expect(result.warnings[0].startsWith('expression:')).toBe(true);
  });
});

describe('applyTransform', () => {
  it('replaces a column with its log and blanks impossible values', () => {
    const result = applyTransform(table, {
      column: 'value',
      op: 'log10',
      groupBy: '',
      output: 'replace',
      name: ''
    });
    expect(result.table.rows[0][1]).toBe('1');
    expect(result.table.rows[4][1]).toBe(formatCell(Math.log10(40)));
    expect(result.table.rows[3][1]).toBe('');
    expect(result.warnings).toContain('blank-results:1');
  });

  it('adds a normalized column per group', () => {
    const result = applyTransform(table, {
      column: 'value',
      op: 'percent',
      groupBy: 'group',
      output: 'new',
      name: 'pct'
    });
    expect(result.table.headers[3]).toBe('pct');
    // Group A: 10 and 20 average 15 → 66.67 and 133.33
    expect(Number(result.table.rows[0][3])).toBeCloseTo(66.6667, 3);
    expect(Number(result.table.rows[1][3])).toBeCloseTo(133.3333, 3);
    // Group B has one reading, so it is 100 % of its own mean.
    expect(Number(result.table.rows[2][3])).toBeCloseTo(100, 6);
  });

  it('z-scores within a group and refuses zero variance', () => {
    const result = applyTransform(
      {
        headers: ['g', 'v'],
        rows: [
          ['x', '1'],
          ['x', '3'],
          ['y', '5']
        ]
      },
      { column: 'v', op: 'zscore', groupBy: 'g', output: 'replace', name: '' }
    );
    expect(Number(result.table.rows[0][1])).toBeCloseTo(-0.70710678, 6);
    expect(Number(result.table.rows[1][1])).toBeCloseTo(0.70710678, 6);
    expect(result.table.rows[2][1]).toBe('');
  });

  it('maps proportions through the logit', () => {
    const result = applyTransform(
      { headers: ['p'], rows: [['0.5'], ['50'], ['0'], ['1']] },
      { column: 'p', op: 'logit', groupBy: '', output: 'replace', name: '' }
    );
    expect(Number(result.table.rows[0][0])).toBeCloseTo(0, 9);
    expect(Number(result.table.rows[1][0])).toBeCloseTo(0, 9);
    expect(result.table.rows[2][0]).toBe('');
    expect(result.table.rows[3][0]).toBe('');
  });
});

describe('aggregateTable', () => {
  it('summarises each group with exact statistics', () => {
    const result = aggregateTable(
      {
        headers: ['g', 'v'],
        rows: [
          ['A', '1'],
          ['A', '2'],
          ['A', '3'],
          ['B', '10']
        ]
      },
      { groupColumn: 'g', seriesColumn: '', valueColumn: 'v', stats: ['n', 'mean', 'sd', 'median', 'q1', 'q3'] }
    );
    expect(result.table.headers).toEqual(['group', 'n', 'mean', 'sd', 'median', 'q1', 'q3']);
    expect(result.table.rows[0]).toEqual(['A', '3', '2', '1', '2', '1.5', '2.5']);
    expect(result.table.rows[1]).toEqual(['B', '1', '10', '0', '10', '10', '10']);
  });

  it('keeps a second factor as a series column', () => {
    const result = aggregateTable(
      {
        headers: ['g', 's', 'v'],
        rows: [
          ['A', 'x', '1'],
          ['A', 'y', '3']
        ]
      },
      { groupColumn: 'g', seriesColumn: 's', valueColumn: 'v', stats: ['mean'] }
    );
    expect(result.table.headers).toEqual(['group', 'series', 'mean']);
    expect(result.table.rows).toHaveLength(2);
  });
});

describe('contingency helpers', () => {
  it('drops blank pairs and counts both sides', () => {
    const pairs = contingencyPairs(
      {
        headers: ['trt', 'out'],
        rows: [
          ['drug', 'yes'],
          ['drug', 'no'],
          ['', 'yes'],
          ['placebo', 'no']
        ]
      },
      { rowColumn: 'trt', columnColumn: 'out' }
    );
    expect(pairs.rows).toEqual(['drug', 'drug', 'placebo']);
    expect(pairs.columns).toEqual(['yes', 'no', 'no']);
    expect(pairs.dropped).toBe(1);
  });

  it('builds the long-format table with percentages', () => {
    const table = contingencyTable(
      ['a', 'b'],
      ['x', 'y'],
      [
        [3, 1],
        [1, 3]
      ]
    );
    expect(table.headers).toEqual(['group', 'series', 'count', 'percent']);
    expect(table.rows[0]).toEqual(['a', 'x', '3', '37.5']);
  });
});