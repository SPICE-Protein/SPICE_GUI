import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { isWorkbookName, parseWorkbook } from '$lib/tools/data/parse';

function workbook(
  sheets: Array<{ name: string; rows: unknown[][] }>,
  bookType: 'xlsx' | 'biff8' | 'ods'
): ArrayBuffer {
  const book = XLSX.utils.book_new();
  for (const sheet of sheets) {
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(sheet.rows), sheet.name);
  }
  return XLSX.write(book, { type: 'array', bookType }) as ArrayBuffer;
}

describe('parseWorkbook', () => {
  it('reads every sheet of an XLSX workbook in order', async () => {
    const buffer = workbook(
      [
        { name: 'Plate 1', rows: [['group', 'value'], ['a', 1], ['b', 2]] },
        { name: 'Plate 2', rows: [['group', 'value'], ['a', 3], ['b', 4]] }
      ],
      'xlsx'
    );
    const sheets = await parseWorkbook(buffer);
    expect(sheets.map((sheet) => sheet.name)).toEqual(['Plate 1', 'Plate 2']);
    expect(sheets[0].parsed.headers).toEqual(['group', 'value']);
    expect(sheets[0].parsed.rows).toEqual([
      ['a', '1'],
      ['b', '2']
    ]);
    expect(sheets[1].parsed.rows[1]).toEqual(['b', '4']);
  });

  it('reads legacy XLS workbooks', async () => {
    const buffer = workbook(
      [{ name: 'Assay', rows: [['condition', 'value'], ['ctrl', 0.98], ['drug', 0.71]] }],
      'biff8'
    );
    const sheets = await parseWorkbook(buffer);
    expect(sheets).toHaveLength(1);
    expect(sheets[0].name).toBe('Assay');
    expect(sheets[0].parsed.rows).toEqual([
      ['ctrl', '0.98'],
      ['drug', '0.71']
    ]);
  });

  it('reads ODS workbooks', async () => {
    const buffer = workbook(
      [{ name: 'Calibration', rows: [['x', 'y'], [0, 1.1], [1, 2.2]] }],
      'ods'
    );
    const sheets = await parseWorkbook(buffer);
    expect(sheets[0].parsed.headers).toEqual(['x', 'y']);
    expect(sheets[0].parsed.rows[1]).toEqual(['1', '2.2']);
  });

  it('drops empty sheets and recognises every accepted extension', async () => {
    const buffer = workbook(
      [
        { name: 'Empty', rows: [['only a title']] },
        { name: 'Data', rows: [['group', 'value'], ['a', 1]] }
      ],
      'xlsx'
    );
    const sheets = await parseWorkbook(buffer);
    expect(sheets.map((sheet) => sheet.name)).toEqual(['Data']);

    for (const name of ['a.xlsx', 'b.xlsm', 'c.xls', 'd.ods', 'e.xlsb']) {
      expect(isWorkbookName(name)).toBe(true);
    }
    expect(isWorkbookName('table.csv')).toBe(false);
  });
});
