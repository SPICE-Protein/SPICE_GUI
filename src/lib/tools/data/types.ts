// Data Studio payload. A project is a parsed table plus the view, chart and
// test settings needed to reproduce every number on screen. Cells stay raw
// strings so all statistics recompute from one source of truth.

export const DATA_FORMAT = 'SPICE_DATA';
export const DATA_VERSION = 3;
export const MAX_TABLE_ROWS = 250_000;
export const MAX_TABLE_COLUMNS = 512;
export const GRAPH_VERSION = 1;
export const MAX_GRAPH_NODES = 200;

export type DataMode = 'long' | 'wide' | 'paired';

export type DataChartKind =
  | 'bar'
  | 'groupedBar'
  | 'stackedBar'
  | 'box'
  | 'violin'
  | 'raincloud'
  | 'strip'
  | 'dot'
  | 'scatter'
  | 'bubble'
  | 'line'
  | 'area'
  | 'histogram'
  | 'ecdf'
  | 'heatmap'
  | 'correlation'
  | 'pie'
  | 'donut'
  | 'survival'
  | 'roc'
  | 'blandAltman'
  | 'doseResponse'
  | 'pcaBiplot'
  | 'pcaScree'
  | 'dendrogram'
  | 'qq';

export const DATA_CHART_KINDS: DataChartKind[] = [
  'bar',
  'groupedBar',
  'stackedBar',
  'box',
  'violin',
  'raincloud',
  'strip',
  'dot',
  'scatter',
  'bubble',
  'line',
  'area',
  'histogram',
  'ecdf',
  'heatmap',
  'correlation',
  'pie',
  'donut',
  'survival',
  'roc',
  'blandAltman',
  'doseResponse',
  'pcaBiplot',
  'pcaScree',
  'dendrogram',
  'qq'
];

export type DataErrorBar = 'sem' | 'sd' | 'ci95' | 'none';
export type DataLegendPosition = 'right' | 'top' | 'bottom' | 'none';
export type DataMarker = 'circle' | 'square' | 'triangle' | 'diamond' | 'none';

/** Per-series overrides keyed by series label; absent fields use the palette. */
export interface DataSeriesStyle {
  color?: string;
  marker?: DataMarker;
  width?: number;
}
export type DataCorrection = 'holm' | 'bonferroni' | 'sidak' | 'fdr' | 'none';
export type DataPosthoc =
  | 'tukey'
  | 'dunnett'
  | 'bonferroni'
  | 'holm'
  | 'sidak'
  | 'scheffe'
  | 'lsd'
  | 'gamesHowell'
  | 'dunn';
export type DataDelimiter = ',' | '\t' | ';';
export type DataDesign = 'none' | 'twoWay' | 'rm' | 'mixed' | 'nested' | 'lmm';
export type DataBracketMode = 'auto' | 'all' | 'none';
export type DataBracketStyle = 'stars' | 'p' | 'both';
export type DataRegressionMode = 'linear' | 'logistic';
export type DataCurveModel =
  | '4pl'
  | '3pl'
  | '5pl'
  | 'hill'
  | 'michaelisMenten'
  | 'exponential'
  | 'logistic'
  | 'gompertz'
  | 'polynomial2'
  | 'polynomial3';

export interface DataTable {
  headers: string[];
  rows: string[][];
}

/** Which column plays which role in the current analysis. -1 means unset. */
export interface DataView {
  mode: DataMode;
  /** Measured value (y) column. */
  valueColumn: number;
  /** Categorical grouping column for long format. */
  groupColumn: number;
  /** Numeric x column for scatter, line, dose-response and ROC. */
  xColumn: number;
  /** Wide format: every listed numeric column becomes one group. */
  selectedColumns: number[];
  pairedA: number;
  pairedB: number;
  /** Two-way ANOVA factor B (factor A is groupColumn). */
  factorBColumn: number;
  /** Repeated-measures / nested subject identifier. */
  subjectColumn: number;
  /** Repeated-measures time or condition column. */
  timeColumn: number;
  /** Survival: 0/1 event indicator column. */
  eventColumn: number;
  /** ROC / clustering class column. */
  classColumn: number;
  /** ROC truth column (0/1); falls back to classColumn. */
  truthColumn: number;
  /** Multiple / logistic regression predictors. */
  predictorColumns: number[];
  /** Explicit group exclusions keyed by trimmed label; absent means included. */
  includeGroups: Record<string, boolean>;
}

export interface DataChartSettings {
  kind: DataChartKind;
  error: DataErrorBar;
  showPoints: boolean;
  showFit: boolean;
  showCiBand: boolean;
  showLegend: boolean;
  showGrid: boolean;
  showValues: boolean;
  /** Histogram bins; 0 means automatic (Sturges, clamped to 5..50). */
  bins: number;
  pointSize: number;
  /** 0 disables jitter; 1 is the default spread. */
  jitter: number;
  palette: string;
  /** Per-group colour overrides keyed by group label. */
  colorOverrides: Record<string, string>;
  /** Per-series colour, marker and line-width overrides keyed by series label. */
  seriesStyles: Record<string, DataSeriesStyle>;
  legendPosition: DataLegendPosition;
  /** Significance brackets above bar/box/violin-family charts. */
  brackets: DataBracketMode;
  bracketStyle: DataBracketStyle;
  showNs: boolean;
  title: string;
  xLabel: string;
  yLabel: string;
}

export interface DataTests {
  alpha: number;
  correction: DataCorrection;
  posthoc: DataPosthoc;
  /** Exact Mann-Whitney / Wilcoxon p-values where computationally feasible. */
  exact: boolean;
  /** Permutation resamples for t-tests; 0 uses the normal approximation. */
  permutations: number;
  /** JZS Bayes factors alongside frequentist tests. */
  bayes: boolean;
  /** Control group for Dunnett; empty uses the first group. */
  controlGroup: string;
}

export type DataAnalysis = {
  design: DataDesign;
  nonlinearModel: DataCurveModel;
  /** Comma-separated response values of unknown samples, solved back to x on the curve. */
  unknowns: string;
  regressionMode: DataRegressionMode;
  clusters: number;
  /** Kaplan-Meier / Cox: extra numeric columns as covariates. */
  covariateColumns: number[];
  /** Two-way ANOVA interaction term. */
  interaction: boolean;
};

export interface DataAuditEntry {
  at: string;
  action: string;
  detail: string;
}

export interface DataRevision {
  id: string;
  at: string;
  note: string;
  /** Serialised snapshot of the table, mapping and settings. */
  snapshot: string;
}

// ------------------------------------------------------------ node graph
//
// A graph turns the stored table into one or more figures: source → table
// transforms → chart, with a panel node composing several charts. Every node
// is deterministic; the executor's cache is keyed by node config and inputs
// so an unchanged branch is never recomputed. Columns are referenced by header
// name, so a filter that reorders or drops columns cannot silently remap a
// downstream chart.

export type DataGraphNodeKind =
  | 'source'
  | 'filter'
  | 'compute'
  | 'transform'
  | 'aggregate'
  | 'contingency'
  | 'script'
  | 'chart'
  | 'panel';

export type FilterOperator =
  | 'eq'
  | 'ne'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'contains'
  | 'notContains'
  | 'empty'
  | 'notEmpty'
  | 'between'
  | 'in';

export type TransformOperation =
  | 'log10'
  | 'ln'
  | 'log2'
  | 'sqrt'
  | 'exp'
  | 'square'
  | 'abs'
  | 'reciprocal'
  | 'zscore'
  | 'minmax'
  | 'percent'
  | 'logit';

export type AggregateStatistic =
  | 'n'
  | 'mean'
  | 'sd'
  | 'sem'
  | 'median'
  | 'q1'
  | 'q3'
  | 'min'
  | 'max'
  | 'sum';

export interface FilterCondition {
  column: string;
  op: FilterOperator;
  value: string;
  value2: string;
}

interface GraphNodeBase {
  id: string;
  title: string;
  /** Canvas position in graph coordinates. */
  x: number;
  y: number;
}

export interface GraphSourceNode extends GraphNodeBase {
  kind: 'source';
  /** Column indices taken from the document table; empty keeps all. */
  config: { columns: number[]; offset: number; limit: number };
}

export interface GraphFilterNode extends GraphNodeBase {
  kind: 'filter';
  config: { mode: 'all' | 'any'; conditions: FilterCondition[] };
}

export interface GraphComputeNode extends GraphNodeBase {
  kind: 'compute';
  config: { name: string; expression: string; overwrite: boolean };
}

export interface GraphTransformNode extends GraphNodeBase {
  kind: 'transform';
  config: {
    column: string;
    op: TransformOperation;
    groupBy: string;
    output: 'replace' | 'new';
    name: string;
  };
}

export interface GraphAggregateNode extends GraphNodeBase {
  kind: 'aggregate';
  config: {
    groupColumn: string;
    seriesColumn: string;
    valueColumn: string;
    stats: AggregateStatistic[];
  };
}

export interface GraphContingencyNode extends GraphNodeBase {
  kind: 'contingency';
  config: {
    rowColumn: string;
    columnColumn: string;
    correction: boolean;
    exact: boolean;
    paired: boolean;
  };
}

export interface GraphScriptNode extends GraphNodeBase {
  kind: 'script';
  config: { script: string };
}

/** Chart mapping uses header names relative to the incoming table. */
export interface GraphChartMapping {
  mode: DataMode;
  valueColumn: string;
  groupColumn: string;
  xColumn: string;
  selectedColumns: string[];
  pairedA: string;
  pairedB: string;
  factorBColumn: string;
  subjectColumn: string;
  timeColumn: string;
  eventColumn: string;
  classColumn: string;
  truthColumn: string;
  predictorColumns: string[];
}

export interface GraphChartNode extends GraphNodeBase {
  kind: 'chart';
  config: {
    chart: DataChartSettings;
    mapping: GraphChartMapping;
    tests: DataTests;
    design: DataDesign;
    nonlinearModel: DataCurveModel;
    unknowns: string;
    regressionMode: DataRegressionMode;
    clusters: number;
    covariates: string[];
    interaction: boolean;
  };
}

export interface GraphPanelNode extends GraphNodeBase {
  kind: 'panel';
  config: { columns: number; gap: number; titles: boolean };
}

export type DataGraphNode =
  | GraphSourceNode
  | GraphFilterNode
  | GraphComputeNode
  | GraphTransformNode
  | GraphAggregateNode
  | GraphContingencyNode
  | GraphScriptNode
  | GraphChartNode
  | GraphPanelNode;

export interface DataGraphEdge {
  id: string;
  source: string;
  target: string;
}

export interface DataGraph {
  version: typeof GRAPH_VERSION;
  nodes: DataGraphNode[];
  edges: DataGraphEdge[];
}

export function defaultChartMapping(): GraphChartMapping {
  return {
    mode: 'long',
    valueColumn: '',
    groupColumn: '',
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
  };
}

export function defaultPanelConfig(): GraphPanelNode['config'] {
  return { columns: 2, gap: 12, titles: true };
}

export function defaultGraph(): DataGraph {
  return { version: GRAPH_VERSION, nodes: [], edges: [] };
}

export interface DataProject {
  format: typeof DATA_FORMAT;
  version: typeof DATA_VERSION;
  title: string;
  caption: string;
  source: { name: string; delimiter: DataDelimiter; importedAt: string; sheet?: string };
  table: DataTable;
  view: DataView;
  chart: DataChartSettings;
  tests: DataTests;
  analysis: DataAnalysis;
  graph: DataGraph;
  audit: DataAuditEntry[];
  revisions: DataRevision[];
  savedAt: string;
}

export function emptyDataTable(): DataTable {
  return { headers: [], rows: [] };
}

export function defaultView(): DataView {
  return {
    mode: 'wide',
    valueColumn: -1,
    groupColumn: -1,
    xColumn: -1,
    selectedColumns: [],
    pairedA: -1,
    pairedB: -1,
    factorBColumn: -1,
    subjectColumn: -1,
    timeColumn: -1,
    eventColumn: -1,
    classColumn: -1,
    truthColumn: -1,
    predictorColumns: [],
    includeGroups: {}
  };
}

export function defaultChart(): DataChartSettings {
  return {
    kind: 'bar',
    error: 'sem',
    showPoints: true,
    showFit: true,
    showCiBand: true,
    showLegend: true,
    showGrid: true,
    showValues: false,
    bins: 0,
    pointSize: 3,
    jitter: 1,
    palette: 'npg',
    colorOverrides: {},
    seriesStyles: {},
    legendPosition: 'right',
    brackets: 'auto',
    bracketStyle: 'stars',
    showNs: false,
    title: '',
    xLabel: '',
    yLabel: ''
  };
}

export function defaultTests(): DataTests {
  return {
    alpha: 0.05,
    correction: 'holm',
    posthoc: 'tukey',
    exact: false,
    permutations: 0,
    bayes: false,
    controlGroup: ''
  };
}

export function defaultAnalysis(): DataAnalysis {
  return {
    design: 'none',
    nonlinearModel: '4pl',
    unknowns: '',
    regressionMode: 'linear',
    clusters: 3,
    covariateColumns: [],
    interaction: true
  };
}

export function defaultDataProject(): DataProject {
  const now = new Date().toISOString();
  return {
    format: DATA_FORMAT,
    version: DATA_VERSION,
    title: '',
    caption: '',
    source: { name: '', delimiter: ',', importedAt: now },
    table: emptyDataTable(),
    view: defaultView(),
    chart: defaultChart(),
    tests: defaultTests(),
    analysis: defaultAnalysis(),
    graph: defaultGraph(),
    audit: [],
    revisions: [],
    savedAt: now
  };
}

// ------------------------------------------------------------------ parsing

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function readInteger(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
}

/** Clamp a stored column index into -1..width-1. */
function readColumn(value: unknown, width: number): number {
  const index = readInteger(value, -1);
  return index >= 0 && index < width ? index : -1;
}

function readMode(value: unknown): DataMode {
  return value === 'long' || value === 'wide' || value === 'paired' ? value : 'wide';
}

function readChartKind(value: unknown): DataChartKind {
  return typeof value === 'string' && (DATA_CHART_KINDS as string[]).includes(value)
    ? (value as DataChartKind)
    : 'bar';
}

function readErrorBar(value: unknown): DataErrorBar {
  return value === 'sem' || value === 'sd' || value === 'ci95' || value === 'none' ? value : 'sem';
}

function readCorrection(value: unknown): DataCorrection {
  return value === 'bonferroni' || value === 'sidak' || value === 'fdr' || value === 'none'
    ? value
    : 'holm';
}

function readPosthoc(value: unknown): DataPosthoc {
  const allowed: DataPosthoc[] = [
    'tukey',
    'dunnett',
    'bonferroni',
    'holm',
    'sidak',
    'scheffe',
    'lsd',
    'gamesHowell',
    'dunn'
  ];
  return typeof value === 'string' && (allowed as string[]).includes(value)
    ? (value as DataPosthoc)
    : 'tukey';
}

function readDelimiter(value: unknown): DataDelimiter {
  return value === '\t' || value === ';' ? value : ',';
}

function readDesign(value: unknown): DataDesign {
  const allowed: DataDesign[] = ['none', 'twoWay', 'rm', 'mixed', 'nested', 'lmm'];
  return typeof value === 'string' && (allowed as string[]).includes(value)
    ? (value as DataDesign)
    : 'none';
}

function readCurveModel(value: unknown): DataCurveModel {
  const allowed: DataCurveModel[] = [
    '4pl',
    '3pl',
    '5pl',
    'hill',
    'michaelisMenten',
    'exponential',
    'logistic',
    'gompertz',
    'polynomial2',
    'polynomial3'
  ];
  return typeof value === 'string' && (allowed as string[]).includes(value)
    ? (value as DataCurveModel)
    : '4pl';
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizeTable(raw: unknown): DataTable | null {
  const table = asRecord(raw);
  if (!Array.isArray(table.headers) || !Array.isArray(table.rows)) return null;

  const headers = table.headers
    .slice(0, MAX_TABLE_COLUMNS)
    .map((header, index) => readString(header).trim() || `Column ${index + 1}`);
  if (!headers.length) return null;

  const rows: string[][] = [];
  for (const rawRow of table.rows) {
    if (rows.length >= MAX_TABLE_ROWS) break;
    const cells = Array.isArray(rawRow) ? rawRow : [];
    const row: string[] = [];
    for (let i = 0; i < headers.length; i += 1) row.push(readString(cells[i]));
    rows.push(row);
  }
  return { headers, rows };
}

function readAudit(raw: unknown): DataAuditEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: DataAuditEntry[] = [];
  for (const item of raw.slice(-500)) {
    const record = asRecord(item);
    const at = readString(record.at);
    const action = readString(record.action);
    if (!at || !action) continue;
    entries.push({ at, action, detail: readString(record.detail) });
  }
  return entries;
}

function readRevisions(raw: unknown): DataRevision[] {
  if (!Array.isArray(raw)) return [];
  const entries: DataRevision[] = [];
  for (const item of raw.slice(-12)) {
    const record = asRecord(item);
    const id = readString(record.id);
    const at = readString(record.at);
    const snapshot = readString(record.snapshot);
    if (!id || !at || !snapshot) continue;
    // A snapshot that no longer parses would restore to nothing; drop it.
    try {
      const parsed = JSON.parse(snapshot) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && 'table' in parsed) {
        entries.push({
          id,
          at,
          note: readString(record.note),
          snapshot
        });
      }
    } catch {
      // ignore corrupt history entries
    }
  }
  return entries;
}

function readLegendPosition(value: unknown): DataLegendPosition {
  return value === 'top' || value === 'bottom' || value === 'none' ? value : 'right';
}

function readMarker(value: unknown): DataMarker | undefined {
  return value === 'circle' || value === 'square' || value === 'triangle' || value === 'diamond' || value === 'none'
    ? value
    : undefined;
}

export function normalizeSeriesStyles(raw: unknown): Record<string, DataSeriesStyle> {
  const source = asRecord(raw);
  const styles: Record<string, DataSeriesStyle> = {};
  for (const [key, value] of Object.entries(source)) {
    if (!key || key.length > 200) continue;
    const record = asRecord(value);
    const style: DataSeriesStyle = {};
    if (typeof record.color === 'string' && /^#[0-9a-f]{6}$/i.test(record.color)) style.color = record.color;
    const marker = readMarker(record.marker);
    if (marker) style.marker = marker;
    if (typeof record.width === 'number' && Number.isFinite(record.width)) {
      style.width = Math.min(8, Math.max(0.5, record.width));
    }
    if (Object.keys(style).length) styles[key] = style;
  }
  return styles;
}

/** Normalise the chart block; shared by the main chart and graph chart nodes. */
export function normalizeChartSettings(raw: unknown): DataChartSettings {
  const chart = asRecord(raw);
  const colorOverrides: Record<string, string> = {};
  for (const [key, value] of Object.entries(asRecord(chart.colorOverrides))) {
    if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) colorOverrides[key] = value;
  }
  return {
    kind: readChartKind(chart.kind),
    error: readErrorBar(chart.error),
    showPoints: readBoolean(chart.showPoints, true),
    showFit: readBoolean(chart.showFit, true),
    showCiBand: readBoolean(chart.showCiBand, true),
    showLegend: readBoolean(chart.showLegend, true),
    showGrid: readBoolean(chart.showGrid, true),
    showValues: readBoolean(chart.showValues, false),
    bins: Math.min(200, Math.max(0, readInteger(chart.bins, 0))),
    pointSize: Math.min(10, Math.max(1, readNumber(chart.pointSize, 3))),
    jitter: Math.min(2, Math.max(0, readNumber(chart.jitter, 1))),
    palette: readString(chart.palette, 'npg'),
    colorOverrides,
    seriesStyles: normalizeSeriesStyles(chart.seriesStyles),
    legendPosition: readLegendPosition(chart.legendPosition),
    brackets: chart.brackets === 'all' || chart.brackets === 'none' ? chart.brackets : 'auto',
    bracketStyle:
      chart.bracketStyle === 'p' || chart.bracketStyle === 'both' ? chart.bracketStyle : 'stars',
    showNs: readBoolean(chart.showNs, false),
    title: readString(chart.title),
    xLabel: readString(chart.xLabel),
    yLabel: readString(chart.yLabel)
  };
}

export function normalizeTests(raw: unknown): DataTests {
  const tests = asRecord(raw);
  const alpha = typeof tests.alpha === 'number' && Number.isFinite(tests.alpha)
    ? Math.min(0.5, Math.max(0.001, tests.alpha))
    : 0.05;
  return {
    alpha,
    correction: readCorrection(tests.correction),
    posthoc: readPosthoc(tests.posthoc),
    exact: readBoolean(tests.exact, false),
    permutations: Math.min(200_000, Math.max(0, readInteger(tests.permutations, 0))),
    bayes: readBoolean(tests.bayes, false),
    controlGroup: readString(tests.controlGroup)
  };
}

// ------------------------------------------------------------- graph schema

/** Value a node exposes to its outgoing edges; null means it has no output. */
export function graphNodeOutput(kind: DataGraphNodeKind): 'table' | 'figure' | null {
  if (kind === 'panel') return null;
  return kind === 'chart' ? 'figure' : 'table';
}

/** Value a node accepts on its incoming edges; null means it has no input. */
export function graphNodeInput(kind: DataGraphNodeKind): 'table' | 'figure' | null {
  if (kind === 'source') return null;
  return kind === 'panel' ? 'figure' : 'table';
}

export function graphMaxInputs(kind: DataGraphNodeKind): number {
  if (kind === 'source') return 0;
  return kind === 'panel' ? 8 : 1;
}

export function graphCanFeed(source: DataGraphNodeKind, target: DataGraphNodeKind): boolean {
  const output = graphNodeOutput(source);
  return output !== null && graphNodeInput(target) === output;
}

const NODE_KINDS: DataGraphNodeKind[] = [
  'source',
  'filter',
  'compute',
  'transform',
  'aggregate',
  'contingency',
  'script',
  'chart',
  'panel'
];

const FILTER_OPS: FilterOperator[] = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'contains',
  'notContains',
  'empty',
  'notEmpty',
  'between',
  'in'
];

const TRANSFORM_OPS: TransformOperation[] = [
  'log10',
  'ln',
  'log2',
  'sqrt',
  'exp',
  'square',
  'abs',
  'reciprocal',
  'zscore',
  'minmax',
  'percent',
  'logit'
];

const AGGREGATE_STATS: AggregateStatistic[] = [
  'n',
  'mean',
  'sd',
  'sem',
  'median',
  'q1',
  'q3',
  'min',
  'max',
  'sum'
];

function readColumnName(value: unknown): string {
  return readString(value).trim().slice(0, 200);
}

function readColumnNames(raw: unknown, cap = 64): string[] {
  if (!Array.isArray(raw)) return [];
  const names: string[] = [];
  for (const value of raw) {
    const name = readColumnName(value);
    if (name && !names.includes(name)) names.push(name);
    if (names.length >= cap) break;
  }
  return names;
}

function readNodeConfig(kind: DataGraphNodeKind, raw: unknown): DataGraphNode['config'] {
  const config = asRecord(raw);
  switch (kind) {
    case 'source': {
      const columns: number[] = [];
      if (Array.isArray(config.columns)) {
        for (const value of config.columns) {
          const index = readInteger(value, -1);
          if (index >= 0 && !columns.includes(index)) columns.push(index);
        }
      }
      return {
        columns: columns.slice(0, MAX_TABLE_COLUMNS),
        offset: Math.min(MAX_TABLE_ROWS, Math.max(0, readInteger(config.offset, 0))),
        limit: Math.min(MAX_TABLE_ROWS, Math.max(0, readInteger(config.limit, 0)))
      };
    }
    case 'filter': {
      const conditions: FilterCondition[] = [];
      if (Array.isArray(config.conditions)) {
        for (const item of config.conditions.slice(0, 32)) {
          const record = asRecord(item);
          conditions.push({
            column: readColumnName(record.column),
            op: FILTER_OPS.includes(record.op as FilterOperator) ? (record.op as FilterOperator) : 'eq',
            value: readString(record.value).slice(0, 500),
            value2: readString(record.value2).slice(0, 500)
          });
        }
      }
      return { mode: config.mode === 'any' ? 'any' : 'all', conditions };
    }
    case 'compute':
      return {
        name: readColumnName(config.name) || 'computed',
        expression: readString(config.expression).slice(0, 4000),
        overwrite: readBoolean(config.overwrite, false)
      };
    case 'transform':
      return {
        column: readColumnName(config.column),
        op: TRANSFORM_OPS.includes(config.op as TransformOperation)
          ? (config.op as TransformOperation)
          : 'log10',
        groupBy: readColumnName(config.groupBy),
        output: config.output === 'new' ? 'new' : 'replace',
        name: readColumnName(config.name)
      };
    case 'aggregate': {
      const stats: AggregateStatistic[] = [];
      if (Array.isArray(config.stats)) {
        for (const value of config.stats) {
          if (AGGREGATE_STATS.includes(value as AggregateStatistic) && !stats.includes(value as AggregateStatistic)) {
            stats.push(value as AggregateStatistic);
          }
        }
      }
      return {
        groupColumn: readColumnName(config.groupColumn),
        seriesColumn: readColumnName(config.seriesColumn),
        valueColumn: readColumnName(config.valueColumn),
        stats: stats.length ? stats : ['n', 'mean', 'sd', 'sem']
      };
    }
    case 'contingency':
      return {
        rowColumn: readColumnName(config.rowColumn),
        columnColumn: readColumnName(config.columnColumn),
        correction: readBoolean(config.correction, true),
        exact: readBoolean(config.exact, true),
        paired: readBoolean(config.paired, false)
      };
    case 'script':
      return { script: readString(config.script).slice(0, 200_000) };
    case 'chart': {
      const mapping = asRecord(config.mapping);
      return {
        chart: normalizeChartSettings(config.chart),
        mapping: {
          mode: readMode(mapping.mode),
          valueColumn: readColumnName(mapping.valueColumn),
          groupColumn: readColumnName(mapping.groupColumn),
          xColumn: readColumnName(mapping.xColumn),
          selectedColumns: readColumnNames(mapping.selectedColumns),
          pairedA: readColumnName(mapping.pairedA),
          pairedB: readColumnName(mapping.pairedB),
          factorBColumn: readColumnName(mapping.factorBColumn),
          subjectColumn: readColumnName(mapping.subjectColumn),
          timeColumn: readColumnName(mapping.timeColumn),
          eventColumn: readColumnName(mapping.eventColumn),
          classColumn: readColumnName(mapping.classColumn),
          truthColumn: readColumnName(mapping.truthColumn),
          predictorColumns: readColumnNames(mapping.predictorColumns)
        },
        tests: normalizeTests(config.tests),
        design: readDesign(config.design),
        nonlinearModel: readCurveModel(config.nonlinearModel),
        unknowns: readString(config.unknowns).slice(0, 4000),
        regressionMode: config.regressionMode === 'logistic' ? 'logistic' : 'linear',
        clusters: Math.min(20, Math.max(2, readInteger(config.clusters, 3))),
        covariates: readColumnNames(config.covariates),
        interaction: readBoolean(config.interaction, true)
      };
    }
    case 'panel':
      return {
        columns: Math.min(4, Math.max(1, readInteger(config.columns, 2))),
        gap: Math.min(64, Math.max(0, readInteger(config.gap, 12))),
        titles: readBoolean(config.titles, true)
      };
  }
}

/** Validate a stored graph; unknown kinds, dangling edges and duplicates are dropped. */
export function normalizeGraph(raw: unknown): DataGraph {
  const source = asRecord(raw);
  const nodes: DataGraphNode[] = [];
  const seen = new Set<string>();
  const rawNodes = Array.isArray(source.nodes) ? source.nodes : [];
  for (const [index, item] of rawNodes.entries()) {
    if (nodes.length >= MAX_GRAPH_NODES) break;
    const record = asRecord(item);
    const kind = NODE_KINDS.includes(record.kind as DataGraphNodeKind)
      ? (record.kind as DataGraphNodeKind)
      : null;
    if (!kind) continue;
    const id = readString(record.id).trim().slice(0, 64) || `node-${index + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    nodes.push({
      id,
      kind,
      title: readString(record.title).slice(0, 200),
      x: Math.min(100_000, Math.max(-100_000, readNumber(record.x, 0))),
      y: Math.min(100_000, Math.max(-100_000, readNumber(record.y, 0))),
      config: readNodeConfig(kind, record.config)
    } as DataGraphNode);
  }
  const kindById = new Map(nodes.map((node) => [node.id, node.kind]));
  const edges: DataGraphEdge[] = [];
  const edgeIds = new Set<string>();
  const inputCounts = new Map<string, number>();
  const reaches = (from: string, to: string, visited = new Set<string>()): boolean => {
    if (from === to) return true;
    if (visited.has(from)) return false;
    visited.add(from);
    return edges.some((edge) => edge.source === from && reaches(edge.target, to, visited));
  };
  if (Array.isArray(source.edges)) {
    for (const [index, item] of source.edges.entries()) {
      const record = asRecord(item);
      const from = readString(record.source).trim();
      const to = readString(record.target).trim();
      if (!seen.has(from) || !seen.has(to) || from === to) continue;
      const fromKind = kindById.get(from);
      const toKind = kindById.get(to);
      if (!fromKind || !toKind) continue;
      // Accept either drag direction, then keep only edges that carry the
      // producer's value into an input that expects it.
      let sourceId = from;
      let targetId = to;
      if (!graphCanFeed(fromKind, toKind)) {
        if (!graphCanFeed(toKind, fromKind)) continue;
        sourceId = to;
        targetId = from;
      }
      const cap = graphMaxInputs(kindById.get(targetId) ?? 'source');
      const count = inputCounts.get(targetId) ?? 0;
      if (count >= cap) continue;
      if (reaches(targetId, sourceId)) continue;
      let id = readString(record.id).trim().slice(0, 64) || `edge-${index + 1}`;
      if (edgeIds.has(id)) id = `edge-${index + 1}-${edgeIds.size}`;
      if (edgeIds.has(id)) continue;
      edgeIds.add(id);
      inputCounts.set(targetId, count + 1);
      edges.push({ id, source: sourceId, target: targetId });
    }
  }
  return { version: GRAPH_VERSION, nodes, edges };
}

/**
 * Validate a stored or imported payload. Returns null only when the table
 * itself is unusable; every softer field falls back to its default so an old
 * or hand-edited file still opens. Version 1 and 2 payloads are upgraded.
 */
export function normalizeDataProject(raw: unknown): DataProject | null {
  const source = asRecord(raw);
  if (source.format !== DATA_FORMAT) return null;
  const version = readInteger(source.version, 0);
  if (version < 1 || version > DATA_VERSION) return null;
  const table = normalizeTable(source.table);
  if (!table) return null;

  const width = table.headers.length;
  const view = asRecord(source.view);
  const selected: number[] = [];
  if (Array.isArray(view.selectedColumns)) {
    for (const value of view.selectedColumns) {
      const index = readColumn(value, width);
      if (index >= 0 && !selected.includes(index)) selected.push(index);
    }
  }
  const includeGroups: Record<string, boolean> = {};
  const rawGroups = asRecord(view.includeGroups);
  for (const [key, value] of Object.entries(rawGroups)) {
    if (typeof value === 'boolean') includeGroups[key] = value;
  }
  const predictors: number[] = [];
  if (Array.isArray(view.predictorColumns)) {
    for (const value of view.predictorColumns) {
      const index = readColumn(value, width);
      if (index >= 0 && !predictors.includes(index)) predictors.push(index);
    }
  }

  const analysis = asRecord(source.analysis);
  const sourceMeta = asRecord(source.source);
  const covariateColumns: number[] = [];
  if (Array.isArray(analysis.covariateColumns)) {
    for (const value of analysis.covariateColumns) {
      const index = readColumn(value, width);
      if (index >= 0 && !covariateColumns.includes(index)) covariateColumns.push(index);
    }
  }

  return {
    format: DATA_FORMAT,
    version: DATA_VERSION,
    title: readString(source.title),
    caption: readString(source.caption),
    source: {
      name: readString(sourceMeta.name),
      delimiter: readDelimiter(sourceMeta.delimiter),
      importedAt: readString(sourceMeta.importedAt, new Date().toISOString()),
      ...(readString(sourceMeta.sheet) ? { sheet: readString(sourceMeta.sheet) } : {})
    },
    table,
    view: {
      mode: readMode(view.mode),
      valueColumn: readColumn(view.valueColumn, width),
      groupColumn: readColumn(view.groupColumn, width),
      xColumn: readColumn(view.xColumn, width),
      selectedColumns: selected,
      pairedA: readColumn(view.pairedA, width),
      pairedB: readColumn(view.pairedB, width),
      factorBColumn: readColumn(view.factorBColumn, width),
      subjectColumn: readColumn(view.subjectColumn, width),
      timeColumn: readColumn(view.timeColumn, width),
      eventColumn: readColumn(view.eventColumn, width),
      classColumn: readColumn(view.classColumn, width),
      truthColumn: readColumn(view.truthColumn, width),
      predictorColumns: predictors,
      includeGroups
    },
    chart: normalizeChartSettings(source.chart),
    tests: normalizeTests(source.tests),
    analysis: {
      design: readDesign(analysis.design),
      nonlinearModel: readCurveModel(analysis.nonlinearModel),
      unknowns: readString(analysis.unknowns),
      regressionMode: analysis.regressionMode === 'logistic' ? 'logistic' : 'linear',
      clusters: Math.min(20, Math.max(2, readInteger(analysis.clusters, 3))),
      covariateColumns,
      interaction: readBoolean(analysis.interaction, true)
    },
    graph: normalizeGraph(source.graph),
    audit: readAudit(source.audit),
    revisions: readRevisions(source.revisions),
    savedAt: readString(source.savedAt, new Date().toISOString())
  };
}

/** True when the project holds a table with at least one data row. */
export function hasTableData(project: DataProject): boolean {
  return project.table.headers.length > 0 && project.table.rows.length > 0;
}

/** Append one audit line, keeping the payload bounded. */
export function pushAudit(project: DataProject, action: string, detail = ''): void {
  project.audit.push({ at: new Date().toISOString(), action, detail });
  if (project.audit.length > 500) project.audit.splice(0, project.audit.length - 500);
}
