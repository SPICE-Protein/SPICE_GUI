// Data Studio payload. A project is a parsed table plus the view, chart and
// test settings needed to reproduce every number on screen. Cells stay raw
// strings so all statistics recompute from one source of truth.

export const DATA_FORMAT = 'SPICE_DATA';
export const DATA_VERSION = 2;
export const MAX_TABLE_ROWS = 250_000;
export const MAX_TABLE_COLUMNS = 512;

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

/**
 * Validate a stored or imported payload. Returns null only when the table
 * itself is unusable; every softer field falls back to its default so an old
 * or hand-edited file still opens. Version 1 payloads are upgraded in place.
 */
export function normalizeDataProject(raw: unknown): DataProject | null {
  const source = asRecord(raw);
  if (source.format !== DATA_FORMAT) return null;
  const version = readInteger(source.version, 0);
  if (version !== 1 && version !== DATA_VERSION) return null;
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

  const chart = asRecord(source.chart);
  const tests = asRecord(source.tests);
  const analysis = asRecord(source.analysis);
  const sourceMeta = asRecord(source.source);
  const alpha = typeof tests.alpha === 'number' && Number.isFinite(tests.alpha)
    ? Math.min(0.5, Math.max(0.001, tests.alpha))
    : 0.05;
  const bins = Math.min(200, Math.max(0, readInteger(chart.bins, 0)));
  const palette = readString(chart.palette, 'npg');
  const colorOverrides: Record<string, string> = {};
  const rawOverrides = asRecord(chart.colorOverrides);
  for (const [key, value] of Object.entries(rawOverrides)) {
    if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) colorOverrides[key] = value;
  }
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
    chart: {
      kind: readChartKind(chart.kind),
      error: readErrorBar(chart.error),
      showPoints: readBoolean(chart.showPoints, true),
      showFit: readBoolean(chart.showFit, true),
      showCiBand: readBoolean(chart.showCiBand, true),
      showLegend: readBoolean(chart.showLegend, true),
      showGrid: readBoolean(chart.showGrid, true),
      showValues: readBoolean(chart.showValues, false),
      bins,
      pointSize: Math.min(10, Math.max(1, readNumber(chart.pointSize, 3))),
      jitter: Math.min(2, Math.max(0, readNumber(chart.jitter, 1))),
      palette,
      colorOverrides,
      brackets: chart.brackets === 'all' || chart.brackets === 'none' ? chart.brackets : 'auto',
      bracketStyle:
        chart.bracketStyle === 'p' || chart.bracketStyle === 'both' ? chart.bracketStyle : 'stars',
      showNs: readBoolean(chart.showNs, false),
      title: readString(chart.title),
      xLabel: readString(chart.xLabel),
      yLabel: readString(chart.yLabel)
    },
    tests: {
      alpha,
      correction: readCorrection(tests.correction),
      posthoc: readPosthoc(tests.posthoc),
      exact: readBoolean(tests.exact, false),
      permutations: Math.min(200_000, Math.max(0, readInteger(tests.permutations, 0))),
      bayes: readBoolean(tests.bayes, false),
      controlGroup: readString(tests.controlGroup)
    },
    analysis: {
      design: readDesign(analysis.design),
      nonlinearModel: readCurveModel(analysis.nonlinearModel),
      unknowns: readString(analysis.unknowns),
      regressionMode: analysis.regressionMode === 'logistic' ? 'logistic' : 'linear',
      clusters: Math.min(20, Math.max(2, readInteger(analysis.clusters, 3))),
      covariateColumns,
      interaction: readBoolean(analysis.interaction, true)
    },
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
