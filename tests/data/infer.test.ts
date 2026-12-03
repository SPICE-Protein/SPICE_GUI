import { describe, expect, it } from 'vitest';
import { autoView, inferColumns, isMissingCell, numericColumns, parseNumberCell } from '$lib/tools/data/infer';
import type { DataTable } from '$lib/tools/data/types';

function table(headers: string[], rows: string[][]): DataTable {
  return { headers, rows };
}

describe('isMissingCell', () => {
  it('treats placeholders as missing, case-insensitively', () => {
    for (const value of ['', '  ', '-', '--', 'NA', 'n/a', 'NaN', 'None', 'NULL', 'n.d.']) {
      expect(isMissingCell(value)).toBe(true);
    }
    expect(isMissingCell('0')).toBe(false);
    expect(isMissingCell('none detected')).toBe(false);
  });
});

describe('parseNumberCell', () => {
  it('reads plain, signed and percent numbers', () => {
    expect(parseNumberCell('1.5', ',')).toBe(1.5);
    expect(parseNumberCell(' -2 ', ',')).toBe(-2);
    expect(parseNumberCell('4.2%', ',')).toBe(4.2);
    expect(parseNumberCell('', ',')).toBeNull();
    expect(parseNumberCell('abc', ',')).toBeNull();
  });

  it('accepts comma decimals only when the file is not comma-separated', () => {
    expect(parseNumberCell('1,5', ';')).toBe(1.5);
    expect(parseNumberCell('1,5', ',')).toBeNull();
    expect(parseNumberCell('1,234', ';')).toBe(1234);
    expect(parseNumberCell('1.234,5', ';')).toBeNull();
  });
});

describe('inferColumns', () => {
  const data = table(
    ['group', 'value', 'note', 'sparse'],
    [
      ['a', '1.0', 'x', ''],
      ['a', '2.0', 'y', ''],
      ['b', '3.0', '', '5'],
      ['b', 'n/a', '', ''],
      ['b', '4.0', '', '']
    ]
  );

  it('classifies each column and counts missing and invalid cells', () => {
    const [group, value, note, sparse] = inferColumns(data, ',');
    expect(group.type).toBe('text');
    expect(group.numeric).toBe(0);
    expect(group.invalid).toBe(5);

    expect(value.type).toBe('numeric');
    expect(value.numeric).toBe(4);
    expect(value.missing).toBe(1);
    expect(value.invalid).toBe(0);

    expect(note.type).toBe('text');
    expect(note.missing).toBe(3);

    expect(sparse.type).toBe('numeric');
    expect(sparse.numeric).toBe(1);
    expect(sparse.missing).toBe(4);
  });

  it('calls a column mixed when fewer than 80% of filled cells are numeric', () => {
    const mixed = table(['c'], [['1'], ['2'], ['3'], ['x'], ['y']]);
    expect(inferColumns(mixed, ',')[0].type).toBe('mixed');
    const mostlyNumeric = table(['c'], [['1'], ['2'], ['3'], ['4'], ['x']]);
    expect(inferColumns(mostlyNumeric, ',')[0].type).toBe('numeric');
    expect(inferColumns(table(['e'], [[''], ['NA']]), ',')[0].type).toBe('empty');
  });

  it('returns only columns with at least one readable number', () => {
    const columns = inferColumns(data, ',');
    expect(numericColumns(columns).map((column) => column.name)).toEqual(['value', 'sparse']);
  });
});

describe('autoView', () => {
  it('uses a group-named column as a long-table grouping', () => {
    const auto = autoView(inferColumns(table(['condition', 'fold_change'], [['a', '1'], ['b', '2']]), ','));
    expect(auto.view.mode).toBe('long');
    expect(auto.view.groupColumn).toBe(0);
    expect(auto.view.valueColumn).toBe(1);
    expect(auto.chartKind).toBe('bar');
  });

  it('skips a replicate counter when choosing the value column', () => {
    const auto = autoView(
      inferColumns(
        table(
          ['condition', 'replicate', 'fold_change'],
          [
            ['control', '1', '1.02'],
            ['drug', '2', '0.71']
          ]
        ),
        ','
      )
    );
    expect(auto.view.groupColumn).toBe(0);
    expect(auto.view.valueColumn).toBe(2);
    expect(auto.chartKind).toBe('bar');
  });

  it('treats an x-named column as a scatter x axis', () => {
    const auto = autoView(inferColumns(table(['time', 'absorbance'], [['0', '0.1'], ['1', '0.2']]), ','));
    expect(auto.view.mode).toBe('long');
    expect(auto.view.xColumn).toBe(0);
    expect(auto.view.valueColumn).toBe(1);
    expect(auto.chartKind).toBe('scatter');
  });

  it('falls back to wide mode with up to eight groups', () => {
    const headers = Array.from({ length: 10 }, (_, index) => `sample${index + 1}`);
    const rows = [headers.map((_, index) => String(index + 1))];
    const auto = autoView(inferColumns(table(headers, rows), ','));
    expect(auto.view.mode).toBe('wide');
    expect(auto.view.selectedColumns).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(auto.chartKind).toBe('bar');
  });

  it('draws a histogram when there is a single numeric column', () => {
    const auto = autoView(inferColumns(table(['value'], [['1'], ['2']]), ','));
    expect(auto.view.selectedColumns).toEqual([0]);
    expect(auto.chartKind).toBe('histogram');
  });

  it('returns the default view when nothing is numeric', () => {
    const auto = autoView(inferColumns(table(['a', 'b'], [['x', 'y']]), ','));
    expect(auto.view.mode).toBe('wide');
    expect(auto.view.selectedColumns).toEqual([]);
    expect(auto.chartKind).toBe('bar');
  });
});
