import { describe, expect, it } from 'vitest';
import { sanitizeScriptTable, uniqueHeaders } from '$lib/tools/data/scriptTable';
import { MAX_TABLE_COLUMNS } from '$lib/tools/data/types';

describe('sanitizeScriptTable', () => {
  it('accepts a plain table and converts cells to text', () => {
    const { table, error } = sanitizeScriptTable(
      { headers: ['group', 'value'], rows: [['A', 1], ['B', 2.5], ['C', null]] },
      []
    );
    expect(error).toBe('');
    expect(table).toEqual({
      headers: ['group', 'value'],
      rows: [
        ['A', '1'],
        ['B', '2.5'],
        ['C', '']
      ]
    });
  });

  it('pads short rows and drops cells past the last header', () => {
    const { table } = sanitizeScriptTable({ headers: ['a', 'b'], rows: [['1'], ['1', '2', '3']] }, []);
    expect(table?.rows).toEqual([
      ['1', ''],
      ['1', '2']
    ]);
  });

  it('rejects a missing or empty header list', () => {
    expect(sanitizeScriptTable({ rows: [] }, []).error).toContain('headers');
    expect(sanitizeScriptTable({ headers: [], rows: [] }, []).error).toContain('empty');
    expect(sanitizeScriptTable('nope', []).error).toContain('return');
  });

  it('rejects a row that is not an array', () => {
    expect(sanitizeScriptTable({ headers: ['a'], rows: [1] }, []).error).toContain('row 1');
  });

  it('caps headers at the document limit', () => {
    const headers = Array.from({ length: MAX_TABLE_COLUMNS + 20 }, (_, index) => `c${index}`);
    const { table } = sanitizeScriptTable({ headers, rows: [] }, []);
    expect(table?.headers).toHaveLength(MAX_TABLE_COLUMNS);
  });
});

describe('uniqueHeaders', () => {
  it('makes duplicate header names addressable', () => {
    expect(uniqueHeaders(['value', 'value', 'value'])).toEqual(['value', 'value (2)', 'value (3)']);
    expect(uniqueHeaders(['', 'a'])).toEqual(['Column 1', 'a']);
  });
});