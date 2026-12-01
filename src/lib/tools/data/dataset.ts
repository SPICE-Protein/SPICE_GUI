// Turn a stored project into the groups and x/y series every statistic and
// chart consumes. Missing or unreadable cells are excluded and counted; the
// raw table is never rewritten.
import { inferColumns, parseNumberCell, type ColumnInfo } from './infer';
import type { DataDelimiter, DataProject } from './types';

export const UNGROUPED = '(ungrouped)';

export interface DataGroup {
  name: string;
  values: number[];
  /** Rows dropped from this group because the measured cell was unusable. */
  excluded: number;
}

export interface DataPoint {
  x: number;
  y: number;
}

export interface DataSeries {
  name: string;
  points: DataPoint[];
}

export type DataWarningCode =
  | 'missing_dropped'
  | 'no_values'
  | 'no_numeric_columns'
  | 'unpaired_columns';

export interface DataWarning {
  code: DataWarningCode;
  count?: number;
}

export interface DesignObservation {
  a: string;
  b: string;
  subject: string;
  time: string;
  value: number;
}

export interface SurvivalObservation {
  group: string;
  time: number;
  event: boolean;
  covariates: number[];
}

export interface RocObservation {
  group: string;
  score: number;
  truth: boolean;
}

export interface BlandObservation {
  a: number;
  b: number;
  label: string;
}

export interface MatrixData {
  names: string[];
  rows: number[][];
  labels: string[];
}

export interface RegressionData {
  yName: string;
  y: number[];
  names: string[];
  predictors: number[][];
}

export interface DataAnalysis {
  groups: DataGroup[];
  paired: { a: DataGroup; b: DataGroup } | null;
  series: DataSeries[] | null;
  columns: ColumnInfo[];
  warnings: DataWarning[];
  design: DesignObservation[] | null;
  survival: SurvivalObservation[] | null;
  roc: RocObservation[] | null;
  bland: BlandObservation[] | null;
  matrix: MatrixData | null;
  regression: RegressionData | null;
}

function readCell(row: string[], index: number, delimiter: DataDelimiter): number | null {
  if (index < 0) return null;
  return parseNumberCell(row[index] ?? '', delimiter);
}

function groupLabel(row: string[], index: number): string {
  const raw = index >= 0 ? (row[index] ?? '').trim() : '';
  return raw || UNGROUPED;
}

function labelFor(table: DataProject['table'], index: number): string {
  const header = table.headers[index]?.trim();
  return header || `Column ${index + 1}`;
}

/**
 * Every group label the current mapping can produce, in first-seen order.
 * Excluded groups stay listed so the sidebar can switch them back on.
 */
export function groupLabels(project: DataProject): string[] {
  const { view, table } = project;
  if (view.mode === 'paired') {
    return [view.pairedA, view.pairedB]
      .filter((index) => index >= 0 && index < table.headers.length)
      .map((index) => labelFor(table, index));
  }
  if (view.mode === 'wide') {
    return view.selectedColumns
      .filter((index) => index >= 0 && index < table.headers.length)
      .map((index) => labelFor(table, index));
  }
  if (view.groupColumn < 0) {
    return view.valueColumn >= 0 ? [labelFor(table, view.valueColumn)] : [];
  }
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const row of table.rows) {
    const label = groupLabel(row, view.groupColumn);
    if (seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
  }
  return labels;
}

export function analyzeProject(project: DataProject): DataAnalysis {
  const { table, view, source } = project;
  const delimiter = source.delimiter;
  const columns = inferColumns(table, delimiter);
  const warnings: DataWarning[] = [];
  const groups: DataGroup[] = [];
  const byLabel = new Map<string, DataGroup>();
  let dropped = 0;

  const included = (label: string): boolean => view.includeGroups[label] !== false;
  const groupFor = (label: string): DataGroup => {
    const existing = byLabel.get(label);
    if (existing) return existing;
    const group: DataGroup = { name: label, values: [], excluded: 0 };
    byLabel.set(label, group);
    groups.push(group);
    return group;
  };

  let paired: DataAnalysis['paired'] = null;

  if (view.mode === 'paired' && view.pairedA >= 0 && view.pairedB >= 0 && view.pairedA !== view.pairedB) {
    const a: DataGroup = { name: labelFor(table, view.pairedA), values: [], excluded: 0 };
    const b: DataGroup = { name: labelFor(table, view.pairedB), values: [], excluded: 0 };
    if (included(a.name) && included(b.name)) {
      for (const row of table.rows) {
        const left = readCell(row, view.pairedA, delimiter);
        const right = readCell(row, view.pairedB, delimiter);
        if (left === null || right === null) {
          a.excluded += 1;
          b.excluded += 1;
          dropped += 1;
          continue;
        }
        a.values.push(left);
        b.values.push(right);
      }
      if (a.values.length) {
        groups.push(a, b);
        paired = { a, b };
      }
    }
  } else if (view.mode === 'wide') {
    const selected = view.selectedColumns.filter(
      (index) => index >= 0 && index < table.headers.length
    );
    for (const index of selected) {
      const label = labelFor(table, index);
      if (!included(label)) continue;
      const group = groupFor(label);
      for (const row of table.rows) {
        const value = readCell(row, index, delimiter);
        if (value === null) {
          group.excluded += 1;
          dropped += 1;
        } else {
          group.values.push(value);
        }
      }
    }
  } else if (view.valueColumn >= 0) {
    for (const row of table.rows) {
      const label = view.groupColumn >= 0 ? groupLabel(row, view.groupColumn) : labelFor(table, view.valueColumn);
      if (!included(label)) continue;
      const group = groupFor(label);
      const value = readCell(row, view.valueColumn, delimiter);
      if (value === null) {
        group.excluded += 1;
        dropped += 1;
      } else {
        group.values.push(value);
      }
    }
  }

  // x/y series for scatter and line charts.
  let series: DataSeries[] | null = null;
  if (paired) {
    const points: DataPoint[] = paired.a.values.map((value, index) => ({ x: value, y: paired!.b.values[index] }));
    series = points.length ? [{ name: paired.b.name, points }] : null;
  } else if (
    view.xColumn >= 0 &&
    view.valueColumn >= 0 &&
    view.xColumn !== view.valueColumn &&
    view.xColumn !== view.groupColumn
  ) {
    const bySeries = new Map<string, DataSeries>();
    for (const row of table.rows) {
      const x = readCell(row, view.xColumn, delimiter);
      const y = readCell(row, view.valueColumn, delimiter);
      if (x === null || y === null) continue;
      const label = view.groupColumn >= 0 ? groupLabel(row, view.groupColumn) : labelFor(table, view.valueColumn);
      if (!included(label)) continue;
      const entry = bySeries.get(label) ?? { name: label, points: [] };
      entry.points.push({ x, y });
      bySeries.set(label, entry);
    }
    const built = [...bySeries.values()].filter((entry) => entry.points.length);
    series = built.length ? built : null;
  }

  if (!columns.some((column) => column.numeric > 0)) warnings.push({ code: 'no_numeric_columns' });
  if (!groups.length || groups.every((group) => group.values.length === 0)) {
    warnings.push({ code: 'no_values' });
  }
  if (view.mode === 'paired' && !paired) {
    warnings.push({ code: 'unpaired_columns' });
  }
  if (dropped > 0) warnings.push({ code: 'missing_dropped', count: dropped });

  const design = buildDesign(project, delimiter);
  const survival = buildSurvival(project, delimiter);
  const roc = buildRoc(project, delimiter);
  const bland = buildBland(project, delimiter);
  const matrix = buildMatrix(project, delimiter);
  const regression = buildRegression(project, delimiter);

  return {
    groups,
    paired,
    series,
    columns,
    warnings,
    design,
    survival,
    roc,
    bland,
    matrix,
    regression
  };
}

// ------------------------------------------------------- analysis payloads

function cellText(row: string[], index: number): string {
  return index >= 0 ? (row[index] ?? '').trim() : '';
}

function truthOf(value: string): boolean | null {
  const text = value.trim().toLowerCase();
  if (!text) return null;
  if (['1', 'true', 'yes', 'y', 'positive', 'pos', 'case', 'event', 'dead'].includes(text)) return true;
  if (['0', 'false', 'no', 'n', 'negative', 'neg', 'control', 'censored', 'alive'].includes(text)) return false;
  const number = Number(text);
  return Number.isFinite(number) ? number !== 0 : null;
}

function buildDesign(project: DataProject, delimiter: DataDelimiter): DesignObservation[] | null {
  const { view, table } = project;
  const kind = project.analysis.design;
  if (kind === 'none' || view.valueColumn < 0) return null;
  const needsA = kind === 'twoWay' || kind === 'nested' || kind === 'lmm' || kind === 'mixed';
  const needsB = kind === 'twoWay' || kind === 'nested';
  if (needsA && view.groupColumn < 0) return null;
  if (needsB && view.factorBColumn < 0) return null;
  if ((kind === 'rm' || kind === 'mixed' || kind === 'lmm') && view.subjectColumn < 0) return null;
  if ((kind === 'rm' || kind === 'mixed') && view.timeColumn < 0) return null;

  const observations: DesignObservation[] = [];
  for (const row of table.rows) {
    const value = readCell(row, view.valueColumn, delimiter);
    if (value === null) continue;
    observations.push({
      a: needsA ? cellText(row, view.groupColumn) || UNGROUPED : '',
      b: needsB ? cellText(row, view.factorBColumn) || UNGROUPED : '',
      subject: cellText(row, view.subjectColumn),
      time: cellText(row, view.timeColumn),
      value
    });
  }
  return observations.length ? observations : null;
}

function buildSurvival(project: DataProject, delimiter: DataDelimiter): SurvivalObservation[] | null {
  const { view, table } = project;
  if (view.eventColumn < 0) return null;
  const timeColumn = view.xColumn >= 0 ? view.xColumn : view.valueColumn;
  if (timeColumn < 0) return null;
  const observations: SurvivalObservation[] = [];
  for (const row of table.rows) {
    const time = readCell(row, timeColumn, delimiter);
    if (time === null || time < 0) continue;
    const event = truthOf(cellText(row, view.eventColumn));
    if (event === null) continue;
    const covariates: number[] = [];
    for (const index of project.analysis.covariateColumns) {
      const value = readCell(row, index, delimiter);
      covariates.push(value === null ? Number.NaN : value);
    }
    observations.push({
      group: view.groupColumn >= 0 ? cellText(row, view.groupColumn) || UNGROUPED : UNGROUPED,
      time,
      event,
      covariates
    });
  }
  return observations.length ? observations : null;
}

function buildRoc(project: DataProject, delimiter: DataDelimiter): RocObservation[] | null {
  const { view, table } = project;
  const truthColumn = view.truthColumn >= 0 ? view.truthColumn : view.classColumn;
  if (truthColumn < 0 || view.valueColumn < 0) return null;
  const observations: RocObservation[] = [];
  for (const row of table.rows) {
    const score = readCell(row, view.valueColumn, delimiter);
    const truth = truthOf(cellText(row, truthColumn));
    if (score === null || truth === null) continue;
    observations.push({
      group: view.groupColumn >= 0 ? cellText(row, view.groupColumn) || UNGROUPED : UNGROUPED,
      score,
      truth
    });
  }
  return observations.length ? observations : null;
}

function buildBland(project: DataProject, delimiter: DataDelimiter): BlandObservation[] | null {
  const { view, table } = project;
  const aColumn = view.mode === 'paired' ? view.pairedA : view.xColumn;
  const bColumn = view.mode === 'paired' ? view.pairedB : view.valueColumn;
  if (aColumn < 0 || bColumn < 0 || aColumn === bColumn) return null;
  const observations: BlandObservation[] = [];
  for (const row of table.rows) {
    const a = readCell(row, aColumn, delimiter);
    const b = readCell(row, bColumn, delimiter);
    if (a === null || b === null) continue;
    observations.push({
      a,
      b,
      label: view.groupColumn >= 0 ? cellText(row, view.groupColumn) || UNGROUPED : ''
    });
  }
  return observations.length ? observations : null;
}

const MATRIX_ROW_CAP = 20_000;

function buildMatrix(project: DataProject, delimiter: DataDelimiter): MatrixData | null {
  const { view, table } = project;
  const chosen = (
    view.selectedColumns.length >= 2
      ? view.selectedColumns
      : table.headers.map((_, index) => index)
  ).filter((index) => index >= 0 && index < table.headers.length);
  if (chosen.length < 2) return null;
  const names = chosen.map((index) => table.headers[index]?.trim() || `Column ${index + 1}`);
  const rows: number[][] = [];
  const labels: string[] = [];
  for (const row of table.rows) {
    if (rows.length >= MATRIX_ROW_CAP) break;
    const values = chosen.map((index) => readCell(row, index, delimiter));
    if (values.some((value) => value === null)) continue;
    rows.push(values as number[]);
    labels.push(view.groupColumn >= 0 ? cellText(row, view.groupColumn) : String(rows.length));
  }
  return rows.length >= 2 ? { names, rows, labels } : null;
}

function buildRegression(project: DataProject, delimiter: DataDelimiter): RegressionData | null {
  const { view, table } = project;
  if (view.valueColumn < 0 || !view.predictorColumns.length) return null;
  const y: number[] = [];
  const predictors: number[][] = [];
  for (const row of table.rows) {
    const response = readCell(row, view.valueColumn, delimiter);
    const values = view.predictorColumns.map((index) => readCell(row, index, delimiter));
    if (response === null || values.some((value) => value === null)) continue;
    y.push(response);
    predictors.push(values as number[]);
  }
  if (y.length < 2) return null;
  return {
    yName: table.headers[view.valueColumn]?.trim() || 'y',
    y,
    names: view.predictorColumns.map((index) => table.headers[index]?.trim() || `x${index + 1}`),
    predictors
  };
}

/** Total number of values that survived the missing-cell filter. */
export function valueCount(analysis: DataAnalysis): number {
  return analysis.groups.reduce((sum, group) => sum + group.values.length, 0);
}
