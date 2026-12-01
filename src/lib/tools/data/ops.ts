// Table transforms used by graph nodes. Every function returns a new table and
// never edits the incoming one: the executor hashes inputs for its cache, and
// an in-place edit would make two branches share mutable state.
import { compileExpression } from './expression';
import { isMissingCell, parseNumberCell } from './infer';
import type {
  AggregateStatistic,
  DataTable,
  FilterCondition,
  FilterOperator,
  GraphAggregateNode,
  GraphFilterNode,
  GraphTransformNode,
  TransformOperation
} from './types';

export const BLANK_GROUP = '(blank)';

export interface TableResult {
  table: DataTable;
  /** Rows removed or cells blanked, for the node's status line. */
  dropped: number;
  warnings: string[];
}

function cloneRows(table: DataTable): string[][] {
  return table.rows.map((row) => {
    const copy: string[] = [];
    for (let index = 0; index < table.headers.length; index += 1) copy.push(row[index] ?? '');
    return copy;
  });
}

function columnIndex(table: DataTable, name: string): number {
  if (!name) return -1;
  const exact = table.headers.findIndex((header) => (header ?? '').trim() === name.trim());
  return exact;
}

/** Format a computed number without exponent noise for ordinary magnitudes. */
export function formatCell(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '';
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
  const text = value.toPrecision(12);
  return text.includes('e') ? value.toExponential(6) : Number(text).toString();
}

function compareText(a: string, b: string): number {
  const na = Number(a.trim());
  const nb = Number(b.trim());
  if (a.trim() && b.trim() && Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return a.trim().toLowerCase() < b.trim().toLowerCase()
    ? -1
    : a.trim().toLowerCase() > b.trim().toLowerCase()
      ? 1
      : 0;
}

function conditionHolds(cell: string, condition: FilterCondition): boolean {
  const op: FilterOperator = condition.op;
  const text = cell.trim();
  const target = condition.value.trim();
  switch (op) {
    case 'empty':
      return isMissingCell(cell);
    case 'notEmpty':
      return !isMissingCell(cell);
    case 'eq':
      return compareText(text, target) === 0;
    case 'ne':
      return compareText(text, target) !== 0;
    case 'gt':
      return compareText(text, target) > 0;
    case 'gte':
      return compareText(text, target) >= 0;
    case 'lt':
      return compareText(text, target) < 0;
    case 'lte':
      return compareText(text, target) <= 0;
    case 'contains':
      return text.toLowerCase().includes(target.toLowerCase());
    case 'notContains':
      return !text.toLowerCase().includes(target.toLowerCase());
    case 'between': {
      const low = compareText(text, target);
      const high = compareText(text, condition.value2.trim());
      return low >= 0 && high <= 0;
    }
    case 'in': {
      const list = target
        .split(/[,;|]/)
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean);
      return list.includes(text.toLowerCase());
    }
    default:
      return true;
  }
}

export function applyFilter(table: DataTable, node: GraphFilterNode): TableResult {
  const conditions = node.config.conditions.filter((condition) => condition.column);
  if (!conditions.length) return { table, dropped: 0, warnings: ['no-conditions'] };
  const indexes = conditions.map((condition) => columnIndex(table, condition.column));
  const warnings: string[] = [];
  conditions.forEach((condition, position) => {
    if (indexes[position] < 0) warnings.push(`unknown-column:${condition.column}`);
  });
  const keep = node.config.mode === 'any' ? 'any' : 'all';
  const rows: string[][] = [];
  for (const row of table.rows) {
    const outcomes = conditions.map((condition, position) => {
      const index = indexes[position];
      if (index < 0) return false;
      return conditionHolds(row[index] ?? '', condition);
    });
    const passed = keep === 'all' ? outcomes.every(Boolean) : outcomes.some(Boolean);
    if (passed) rows.push(row.slice());
  }
  return { table: { headers: [...table.headers], rows }, dropped: table.rows.length - rows.length, warnings };
}

export function applyCompute(
  table: DataTable,
  config: { name: string; expression: string; overwrite: boolean }
): TableResult {
  const compiled = compileExpression(config.expression);
  if (compiled.error) {
    return { table, dropped: 0, warnings: [`expression:${compiled.error}`] };
  }
  const name = config.name.trim() || 'computed';
  const headers = [...table.headers];
  let target = columnIndex(table, name);
  if (target >= 0 && !config.overwrite) {
    return { table, dropped: 0, warnings: [`column-exists:${name}`] };
  }
  if (target < 0) {
    headers.push(name);
    target = headers.length - 1;
  }
  const rows = cloneRows(table);
  const lookupFor = (row: string[]) => (column: string) => {
    const index = columnIndex(table, column);
    return index >= 0 ? (row[index] ?? '') : '';
  };
  let blanks = 0;
  for (const row of rows) {
    const value = compiled.evaluate(lookupFor(row));
    if (value === null) blanks += 1;
    while (row.length < headers.length) row.push('');
    row[target] = formatCell(value);
  }
  const warnings: string[] = [];
  if (blanks) warnings.push(`blank-results:${blanks}`);
  for (const reference of compiled.references) {
    if (columnIndex(table, reference) < 0) warnings.push(`unknown-column:${reference}`);
  }
  return { table: { headers, rows }, dropped: 0, warnings };
}

interface GroupStats {
  mean: number;
  sd: number;
  min: number;
  max: number;
}

function statsFor(values: number[]): GroupStats | null {
  if (!values.length) return null;
  let sum = 0;
  for (const value of values) sum += value;
  const mean = sum / values.length;
  let squares = 0;
  for (const value of values) squares += (value - mean) ** 2;
  const sd = values.length > 1 ? Math.sqrt(squares / (values.length - 1)) : 0;
  return {
    mean,
    sd,
    min: Math.min(...values),
    max: Math.max(...values)
  };
}

function transformValue(value: number, op: TransformOperation, stats: GroupStats | null): number | null {
  switch (op) {
    case 'log10':
      return value > 0 ? Math.log10(value) : null;
    case 'ln':
      return value > 0 ? Math.log(value) : null;
    case 'log2':
      return value > 0 ? Math.log2(value) : null;
    case 'sqrt':
      return value >= 0 ? Math.sqrt(value) : null;
    case 'exp':
      return Math.exp(value);
    case 'square':
      return value * value;
    case 'abs':
      return Math.abs(value);
    case 'reciprocal':
      return value === 0 ? null : 1 / value;
    case 'logit': {
      const ratio = value > 1 && value <= 100 ? value / 100 : value;
      return ratio > 0 && ratio < 1 ? Math.log(ratio / (1 - ratio)) : null;
    }
    case 'zscore':
      return stats && stats.sd > 0 ? (value - stats.mean) / stats.sd : null;
    case 'minmax':
      return stats && stats.max > stats.min ? (value - stats.min) / (stats.max - stats.min) : null;
    case 'percent':
      return stats && stats.mean !== 0 ? (value / stats.mean) * 100 : null;
    default:
      return null;
  }
}

export function applyTransform(table: DataTable, config: GraphTransformNode['config']): TableResult {
  const sourceIndex = columnIndex(table, config.column);
  if (sourceIndex < 0) {
    return { table, dropped: 0, warnings: [`unknown-column:${config.column}`] };
  }
  const headers = [...table.headers];
  const rows = cloneRows(table);
  const groupIndex = config.groupBy ? columnIndex(table, config.groupBy) : -1;
  const warnings: string[] = [];
  if (config.groupBy && groupIndex < 0) warnings.push(`unknown-column:${config.groupBy}`);

  // Group statistics first so z-score / percent / min-max use the whole group.
  const needsGroupStats = ['zscore', 'minmax', 'percent'].includes(config.op);
  const groupValues = new Map<string, number[]>();
  if (needsGroupStats) {
    for (const row of rows) {
      const value = parseNumberCell(row[sourceIndex] ?? '', ',');
      if (value === null) continue;
      const key = groupIndex >= 0 ? (row[groupIndex] ?? '').trim() || BLANK_GROUP : '';
      const list = groupValues.get(key) ?? [];
      list.push(value);
      groupValues.set(key, list);
    }
  }

  let target = sourceIndex;
  if (config.output === 'new') {
    const name = (config.name.trim() || `${config.column} ${config.op}`).slice(0, 200);
    let candidate = name;
    for (let suffix = 2; columnIndex({ headers, rows: [] }, candidate) >= 0; suffix += 1) {
      candidate = `${name} (${suffix})`;
    }
    headers.push(candidate);
    target = headers.length - 1;
    for (const row of rows) row.push('');
  }

  let blanks = 0;
  for (const row of rows) {
    const value = parseNumberCell(row[sourceIndex] ?? '', ',');
    if (value === null) {
      if (config.output === 'replace') row[target] = '';
      blanks += 1;
      continue;
    }
    const key = groupIndex >= 0 ? (row[groupIndex] ?? '').trim() || BLANK_GROUP : '';
    const stats = needsGroupStats ? statsFor(groupValues.get(key) ?? []) : null;
    const result = transformValue(value, config.op, stats);
    row[target] = result === null ? '' : formatCell(result);
    if (result === null) blanks += 1;
  }
  if (blanks) warnings.push(`blank-results:${blanks}`);
  return { table: { headers, rows }, dropped: 0, warnings };
}

function quantile(sorted: number[], p: number): number {
  if (!sorted.length) return Number.NaN;
  if (sorted.length === 1) return sorted[0];
  const position = (sorted.length - 1) * p;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

function statisticValue(values: number[], statistic: AggregateStatistic): number {
  switch (statistic) {
    case 'n':
      return values.length;
    case 'sum':
      return values.reduce((total, value) => total + value, 0);
    case 'mean':
      return values.reduce((total, value) => total + value, 0) / values.length;
    case 'sd':
      return statsFor(values)?.sd ?? 0;
    case 'sem': {
      const stats = statsFor(values);
      return stats ? stats.sd / Math.sqrt(values.length) : 0;
    }
    case 'median':
      return quantile([...values].sort((a, b) => a - b), 0.5);
    case 'q1':
      return quantile([...values].sort((a, b) => a - b), 0.25);
    case 'q3':
      return quantile([...values].sort((a, b) => a - b), 0.75);
    case 'min':
      return Math.min(...values);
    case 'max':
      return Math.max(...values);
    default:
      return Number.NaN;
  }
}

export function aggregateTable(table: DataTable, config: GraphAggregateNode['config']): TableResult {
  const valueIndex = columnIndex(table, config.valueColumn);
  if (valueIndex < 0) {
    return { table, dropped: 0, warnings: [`unknown-column:${config.valueColumn}`] };
  }
  const groupIndex = config.groupColumn ? columnIndex(table, config.groupColumn) : -1;
  const seriesIndex = config.seriesColumn ? columnIndex(table, config.seriesColumn) : -1;
  const warnings: string[] = [];
  if (config.groupColumn && groupIndex < 0) warnings.push(`unknown-column:${config.groupColumn}`);
  if (config.seriesColumn && seriesIndex < 0) warnings.push(`unknown-column:${config.seriesColumn}`);

  const stats = config.stats.length ? config.stats : (['n', 'mean', 'sd'] as AggregateStatistic[]);
  const groups = new Map<string, { group: string; series: string; values: number[] }>();
  for (const row of table.rows) {
    const value = parseNumberCell(row[valueIndex] ?? '', ',');
    if (value === null) continue;
    const group = groupIndex >= 0 ? (row[groupIndex] ?? '').trim() || BLANK_GROUP : 'All';
    const series = seriesIndex >= 0 ? (row[seriesIndex] ?? '').trim() || BLANK_GROUP : '';
    const key = `${group}\u0000${series}`;
    const entry = groups.get(key) ?? { group, series, values: [] };
    entry.values.push(value);
    groups.set(key, entry);
  }

  const headers = ['group', ...(seriesIndex >= 0 ? ['series'] : []), ...stats];
  const rows: string[][] = [];
  for (const entry of groups.values()) {
    rows.push([
      entry.group,
      ...(seriesIndex >= 0 ? [entry.series] : []),
      ...stats.map((statistic) => formatCell(statisticValue(entry.values, statistic)))
    ]);
  }
  return { table: { headers, rows }, dropped: 0, warnings };
}

export interface ContingencyPairs {
  rows: string[];
  columns: string[];
  /** Pairs dropped because one side was blank. */
  dropped: number;
  warnings: string[];
}

/** Parallel label arrays for the Rust cross-tab; blanks are dropped here. */
export function contingencyPairs(
  table: DataTable,
  config: { rowColumn: string; columnColumn: string }
): ContingencyPairs {
  const rowIndex = columnIndex(table, config.rowColumn);
  const columnIndexValue = columnIndex(table, config.columnColumn);
  const warnings: string[] = [];
  if (rowIndex < 0) warnings.push(`unknown-column:${config.rowColumn}`);
  if (columnIndexValue < 0) warnings.push(`unknown-column:${config.columnColumn}`);
  if (rowIndex < 0 || columnIndexValue < 0) {
    return { rows: [], columns: [], dropped: table.rows.length, warnings };
  }
  const rows: string[] = [];
  const columns: string[] = [];
  let dropped = 0;
  for (const row of table.rows) {
    const left = (row[rowIndex] ?? '').trim();
    const right = (row[columnIndexValue] ?? '').trim();
    if (!left || !right) {
      dropped += 1;
      continue;
    }
    rows.push(left);
    columns.push(right);
  }
  return { rows, columns, dropped, warnings };
}

/** Long-format counts (group, series, count, percent) for downstream charts. */
export function contingencyTable(
  rowLabels: string[],
  columnLabels: string[],
  counts: number[][]
): DataTable {
  let total = 0;
  for (const row of counts) for (const value of row) total += value;
  const rows: string[][] = [];
  rowLabels.forEach((label, rowIndex) => {
    columnLabels.forEach((column, columnIndex) => {
      const count = counts[rowIndex]?.[columnIndex] ?? 0;
      rows.push([label, column, String(count), formatCell(total ? (count / total) * 100 : 0)]);
    });
  });
  return { headers: ['group', 'series', 'count', 'percent'], rows };
}

/** Header index of a name, for the chart mapping adapter. */
export function indexOfColumn(headers: string[], name: string): number {
  if (!name) return -1;
  return headers.findIndex((header) => (header ?? '').trim() === name.trim());
}