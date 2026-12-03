// Column typing and numeric coercion for Data Studio.
//
// Cells are classified into numeric / text / mixed / empty so the sidebar can
// suggest columns. Inference is advisory: the user can still pick a mixed
// column, and every unreadable cell is counted rather than silently dropped.
import type { DataChartKind, DataDelimiter, DataTable, DataView } from './types';
import { defaultView } from './types';

export type ColumnType = 'numeric' | 'text' | 'mixed' | 'empty';

export interface ColumnInfo {
  index: number;
  name: string;
  type: ColumnType;
  /** Cells that read as numbers. */
  numeric: number;
  /** Empty or placeholder cells ('' / NA / - ...). */
  missing: number;
  /** Filled cells that do not read as numbers. */
  invalid: number;
}

const MISSING_TOKENS = new Set([
  '',
  '-',
  '--',
  'na',
  'n/a',
  'nan',
  'none',
  'null',
  'nd',
  'n.d.',
  'not detected',
  'notdetected'
]);

export function isMissingCell(value: string): boolean {
  return MISSING_TOKENS.has(value.trim().toLowerCase());
}

/**
 * Read one cell as a number. Comma decimals are accepted only when the file
 * delimiter is not a comma, and thousands separators are stripped only when
 * the pattern is unambiguous.
 */
export function parseNumberCell(value: string, delimiter: DataDelimiter): number | null {
  let raw = value.trim();
  if (!raw) return null;
  if (raw.endsWith('%')) raw = raw.slice(0, -1).trim();
  if (!raw) return null;

  if (delimiter !== ',') {
    if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw)) {
      raw = raw.replace(/,/g, '');
    } else if (/^-?\d+,\d+$/.test(raw)) {
      raw = raw.replace(',', '.');
    }
  }

  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

const NUMERIC_THRESHOLD = 0.8;

export function inferColumns(table: DataTable, delimiter: DataDelimiter): ColumnInfo[] {
  return table.headers.map((name, index) => {
    let numeric = 0;
    let missing = 0;
    let invalid = 0;
    for (const row of table.rows) {
      const cell = row[index] ?? '';
      if (isMissingCell(cell)) {
        missing += 1;
      } else if (parseNumberCell(cell, delimiter) !== null) {
        numeric += 1;
      } else {
        invalid += 1;
      }
    }
    const filled = numeric + invalid;
    let type: ColumnType = 'empty';
    if (filled === 0) type = 'empty';
    else if (numeric === 0) type = 'text';
    else if (numeric / filled >= NUMERIC_THRESHOLD) type = 'numeric';
    else type = 'mixed';
    return { index, name, type, numeric, missing, invalid };
  });
}

export function numericColumns(columns: ColumnInfo[]): ColumnInfo[] {
  return columns.filter((column) => column.numeric > 0 && column.type !== 'text' && column.type !== 'empty');
}

function normalizeHeader(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

const GROUP_HEADERS = new Set([
  'group',
  'groups',
  'condition',
  'conditions',
  'treatment',
  'cohort',
  'genotype',
  'strain',
  'arm',
  'category',
  'class',
  'samplegroup'
]);

const SUBJECT_HEADERS = new Set(['subject', 'subjectid', 'id', 'animal', 'mouse', 'patient', 'sample', 'replicate']);

const TIME_HEADERS = new Set(['time', 'week', 'weeks', 'visit', 'condition', 'phase', 'day']);

const EVENT_HEADERS = new Set(['event', 'status', 'dead', 'death', 'failure', 'censor', 'censored']);

const TRUTH_HEADERS = new Set(['truth', 'label', 'class', 'diagnosis', 'disease', 'outcome', 'response', 'case']);

/** Counters and identifiers that sit beside a measurement, never the measurement itself. */
const INDEX_HEADERS = new Set(['replicate', 'rep', 'reps', 'id', 'index', 'rownumber', 'well']);

const X_HEADERS = new Set([
  'x',
  'time',
  'hour',
  'hours',
  'day',
  'days',
  'dose',
  'concentration',
  'conc',
  'dilution',
  'temperature',
  'wavelength',
  'nm'
]);

export interface AutoView {
  view: DataView;
  chartKind: DataChartKind;
}

/**
 * Pick a starting role for each column: a group-named text column makes a long
 * table, an x-named numeric column makes a scatter, and otherwise every
 * numeric column becomes its own group.
 */
export function autoView(columns: ColumnInfo[]): AutoView {
  const view = defaultView();
  const numeric = numericColumns(columns);
  if (!numeric.length) return { view, chartKind: 'bar' };

  const named = (headers: Set<string>) =>
    columns.find((column) => column.type !== 'empty' && headers.has(normalizeHeader(column.name)));

  const subject = named(SUBJECT_HEADERS);
  const time = named(TIME_HEADERS);
  const event = named(EVENT_HEADERS);
  const truth = named(TRUTH_HEADERS);
  if (subject) view.subjectColumn = subject.index;
  if (time) view.timeColumn = time.index;
  if (event) view.eventColumn = event.index;
  if (truth) {
    view.truthColumn = truth.index;
    view.classColumn = truth.index;
  }

  const groupColumn = named(GROUP_HEADERS);
  if (groupColumn) {
    const measured = (column: ColumnInfo) => !INDEX_HEADERS.has(normalizeHeader(column.name));
    const value =
      numeric.find((column) => column.index !== groupColumn.index && measured(column)) ??
      numeric.find((column) => column.index !== groupColumn.index) ??
      numeric[0];
    view.mode = 'long';
    view.groupColumn = groupColumn.index;
    view.valueColumn = value.index;
    if (event && value.index !== event.index) view.xColumn = value.index;
    return { view, chartKind: event ? 'survival' : 'bar' };
  }

  const xColumn = numeric.find((column) => X_HEADERS.has(normalizeHeader(column.name)));
  if (xColumn) {
    const value = numeric.find((column) => column.index !== xColumn.index);
    if (value) {
      view.mode = 'long';
      view.valueColumn = value.index;
      view.xColumn = xColumn.index;
      if (event) return { view, chartKind: 'survival' };
      return { view, chartKind: 'scatter' };
    }
  }

  if (truth) {
    const score = numeric.find((column) => column.index !== truth.index);
    if (score) {
      view.mode = 'long';
      view.valueColumn = score.index;
      return { view, chartKind: 'roc' };
    }
  }

  view.mode = 'wide';
  view.valueColumn = numeric[0].index;
  view.selectedColumns = numeric.slice(0, 8).map((column) => column.index);
  return { view, chartKind: numeric.length > 1 ? 'bar' : 'histogram' };
}
