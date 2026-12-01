import { describe, expect, it } from 'vitest';
import { isUsableTable, parseDataText } from '$lib/tools/data/parse';
import { MAX_TABLE_COLUMNS, MAX_TABLE_ROWS } from '$lib/tools/data/types';

describe('parseDataText', () => {
  it('strips the BOM, detects tabs and unquotes fields', () => {
    const table = parseDataText('﻿label\tvalue\n"A, one"\t1.5\n"quote ""x"""\t2\n');
    expect(table.delimiter).toBe('\t');
    expect(table.headers).toEqual(['label', 'value']);
    expect(table.rows).toEqual([
      ['A, one', '1.5'],
      ['quote "x"', '2']
    ]);
    expect(table.totalRows).toBe(2);
    expect(table.truncatedRows).toBe(0);
  });

  it('handles CRLF and lone CR line endings', () => {
    const table = parseDataText('a,b\r\n1,2\r3,4');
    expect(table.rows).toEqual([
      ['1', '2'],
      ['3', '4']
    ]);
  });

  it('keeps newlines inside quoted cells', () => {
    const table = parseDataText('note,value\n"line 1\nline 2",7\n');
    expect(table.rows[0][0]).toBe('line 1\nline 2');
  });

  it('detects semicolons and keeps comma decimals intact', () => {
    const table = parseDataText('group;value\nA;1,5\nB;2,25\n');
    expect(table.delimiter).toBe(';');
    expect(table.rows).toEqual([
      ['A', '1,5'],
      ['B', '2,25']
    ]);
  });

  it('pads short rows and ignores empty lines', () => {
    const table = parseDataText('a,b,c\n1,2\n\n3,4,5,6\n');
    expect(table.rows).toEqual([
      ['1', '2', ''],
      ['3', '4', '5']
    ]);
  });

  it('reports row and column caps instead of dropping them silently', () => {
    const header = Array.from({ length: MAX_TABLE_COLUMNS + 2 }, (_, i) => `c${i}`).join(',');
    const line = Array.from({ length: MAX_TABLE_COLUMNS + 2 }, () => '1').join(',');
    const body = Array.from({ length: MAX_TABLE_ROWS + 3 }, () => line).join('\n');
    const table = parseDataText(`${header}\n${body}\n`);
    expect(table.headers).toHaveLength(MAX_TABLE_COLUMNS);
    expect(table.rows).toHaveLength(MAX_TABLE_ROWS);
    expect(table.truncatedColumns).toBe(2);
    expect(table.truncatedRows).toBe(3);
    expect(table.totalRows).toBe(MAX_TABLE_ROWS + 3);
    expect(table.rows[0]).toHaveLength(MAX_TABLE_COLUMNS);
  }, 30_000);

  it('returns an empty table for blank input', () => {
    const table = parseDataText('  \n\n');
    expect(table.headers).toEqual([]);
    expect(isUsableTable(table)).toBe(false);
  });
});
