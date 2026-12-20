// Shared types between the Svelte UI and the Tauri (Rust) backend.
// Field names are camelCase — the Rust side uses `#[serde(rename_all = "camelCase")]`.

import * as m from '$lib/paraglide/messages.js';

export interface Result<T> {
  data: T;
  demo?: boolean;
  error?: string;
}

/** Where a risk catalog came from; never conflate the bundled sample with a sync. */
export type RiskCatalogOrigin = 'network' | 'cache' | 'bundled' | 'builtin';

export interface RiskCatalogEnvelope<T> {
  source: string;
  origin: RiskCatalogOrigin;
  version: string;
  fetchedAt: number;
  licence: string;
  endpoint: string | null;
  error: string | null;
  records: T[];
}

export interface AmrFinderRow {
  gene: string;
  /** The catalogue's own class: AMR, VIRULENCE or STRESS. */
  kind: string;
  allele: string;
  description: string;
  class: string;
  subclass: string;
  accession: string;
  pattern: string;
}

export interface CommecStatus {
  installed: boolean;
  version: string;
  path: string | null;
  models: number;
  mustFlagModels: number;
  fetchedAt: number;
  licence: string;
  sourceUrl: string;
  sha256: string;
  error: string | null;
}

export interface BiosecEnvelope {
  amr: RiskCatalogEnvelope<AmrFinderRow>;
  commec: CommecStatus;
}

/** One profile-HMM match from the Commec biorisk database. */
export interface BioriskHit {
  model: string;
  description: string;
  mustFlag: boolean;
  category: string;
  evalue: number;
  score: number;
  coverage: number;
  frame: number;
  strand: string;
  start: number;
  end: number;
}

export interface Env {
  ph: number;
  tempK: number;
  pressureBar: number;
  ionicStrengthM: number;
}

export interface FoldOutput {
  length: number;
  /** Head A — Cα trace [L,3] Å */
  coords: number[];
  /** Head B' — mutant Cα trace [L,3] Å (randomly pre-trained, differs from the reference structure) */
  coordsMut: number[];
  /** distogram — expected pairwise Cα distance matrix [L,L] Å */
  distExp: number[];
  /** contact probability (Cα–Cα < 8 Å) [L,L] */
  pContact: number[];
  /** Head B — per-position mutation probabilities [L,20] */
  mutation: number[];
  /** Head C — env offset [ΔpH, ΔT] */
  envOffset: number[];
  /** Head D — two-path confidence [pathA, pathB] ∈ [0,1] */
  conf: number[];
  trainedHeads: string[];
  modelPath: string;
  runMs: number;
}

export interface NativePocket {
  id: number;
  center: [number, number, number];
  volume: number;
  druggability: number;
  surfaceResidues: number[];
  voxels: [number, number, number][];
}

export interface AdvancedPocketFeatures {
  id: number;
  center: [number, number, number];
  volume: number;
  druggability: number;
  netChargeAtPh: number;
  hydrophobicRatio: number;
  hydrophobicCentroids: [number, number, number][];
  hbondAcceptors: [[number, number, number], [number, number, number]][];
  hbondDonors: [[number, number, number], [number, number, number]][];
  surfaceResidues: number[];
}

export interface PocketDelta {
  volumeDelta: number;
  jaccardOverlap: number;
}

export interface PocketMetricsOut {
  qPocket: number;
  chargeMismatch: number;
  isCollapsed: boolean;
  detectedPockets: NativePocket[];
  primaryPocketFeatures: AdvancedPocketFeatures | null;
}

export interface MetricsOut {
  m1: number;
  m2: number;
  m3: number;
  m4: number;
  m5: number;
  uTKcal: number;
  rg: number;
  nSsRef: number;
  nSsKept: number;
  nSurfaceCharged: number;
  pocket: PocketMetricsOut | null;
}

export interface BuildOut {
  length: number;
  seq: string;
  /** Cα [L,3] Å after build (minimized) */
  coords: number[];
  stepCount: number;
  env: Env;
  buildMs: number;
  note: string;
}

export interface StepOut {
  uHist: number[];
  coords: number[];
  stepCount: number;
  crashed: boolean;
  timePs: number;
  tKin: number;
  clamped: number;
  maxClampedMag: number;
  metrics: MetricsOut | null;
  pseudoLabelN: number;
  stepMsPer: number;
}

export interface ScanPoint {
  t: number;
  ph: number;
  stable: boolean;
  crashed: boolean;
  buildFailed: boolean;
  reason: string | null;
  metrics: MetricsOut | null;
}

export interface ScanProgress {
  total: number;
  done: number;
  t: number;
  ph: number;
  stable: boolean | null;
  error: string | null;
}

export interface ModelStatus {
  ok: boolean;
  modelPath?: string;
  sizeBytes?: number | null;
  trainedHeads?: string[];
  rlHeads?: string[];
  note?: string;
  error?: string;
}

export interface DownloadProgress {
  done: number;
  total: number | null;
  stage: string;
}

export interface EngineCommandReport {
  logs: string[];
  metrics?: Record<string, unknown> | null;
  plotMetrics?: string[];
  watchMetrics?: string[];
  plotWindow?: number;
  stepsExecuted?: number;
  dockPoses?: {
    rank: number;
    affinity: number;
    inter: number;
    intra: number;
    cnnScore?: number | null;
    cnnAffinity?: number | null;
  }[] | null;
}

export interface EngineCommandOut {
  report: EngineCommandReport;
  coords: number[] | null;
  seq: string | null;
  engineReady: boolean;
}

export const METRIC_THRESHOLDS = {
  m1: 1e5,
  m2: 0.15,
  m3: 0.55,
  m4: 0.05,
  m5: 1.0,
} as const;

/** Localized metric labels, resolved through the active locale on each access. */
export const METRIC_LABELS: Record<'m1' | 'm2' | 'm3' | 'm4' | 'm5', string> = {
  get m1() {
    return m.metricM1();
  },
  get m2() {
    return m.metricM2();
  },
  get m3() {
    return m.metricM3();
  },
  get m4() {
    return m.metricM4();
  },
  get m5() {
    return m.metricM5();
  },
};

export const ONE_TO_THREE: Record<string, string> = {
  A: 'ALA', C: 'CYS', D: 'ASP', E: 'GLU', F: 'PHE', G: 'GLY', H: 'HIS',
  I: 'ILE', K: 'LYS', L: 'LEU', M: 'MET', N: 'ASN', P: 'PRO', Q: 'GLN',
  R: 'ARG', S: 'SER', T: 'THR', V: 'VAL', W: 'TRP', Y: 'TYR', U: 'SEC',
};

// ═══════════════════════════════════════════════════════════════════════════
// Svelte 5 / Tauri Bridge New Biophysical Interfaces
// ═══════════════════════════════════════════════════════════════════════════

export interface CodesignMutation {
  id: string;
  label: string;
  aaPositions: number[];
  targetAas: string[];
  proteinEnergyDelta: number;
}

export interface CodesignRequest {
  dnaSequence: string;
  cdsStart: number;
  cdsEnd: number;
  host: string;
  mutations: CodesignMutation[];
}

export interface CodesignVariant {
  id: string;
  mutations: string;
  proteinEnergyDelta: number;
  cai: number;
  mrnaDeltaG: number;
  isParetoOptimal: boolean;
  updatedDna: string;
}

export interface PhaseBifurcationOutput {
  optimalTempK: number;
  optimalPh: number;
  isSaddle: boolean;
  coefficients: number[];
  meanT: number;
  stdT: number;
  meanPh: number;
  stdPh: number;
  boundaryCurve: [number, number][];
  deepestWellT: number;
  deepestWellPh: number;
  bifurcationT: number;
  bifurcationPh: number;
}

export interface GoldenGateAssemblyFragment {
  index: number;
  originalLen: number;
  leftOverhang: string;
  rightOverhang: string;
  insertSeq: string;
  orientationForward: boolean;
}

export interface GoldenGateResponse {
  success: boolean;
  productSeq: string;
  fragments: GoldenGateAssemblyFragment[];
  sortedIndices: number[];
  overhangs: string[];
  errors: string[];
  warnings: string[];
}

// ---- Data Studio statistics (Rust: ndarray-stats + statrs) ----

export interface DataGroupInput {
  name: string;
  values: number[];
}

export interface DataPairedInput {
  aName: string;
  a: number[];
  bName: string;
  b: number[];
}

export interface DataPointInput {
  x: number;
  y: number;
}

export interface DataSeriesInput {
  name: string;
  points: DataPointInput[];
}

export interface DataDesignObservation {
  a: string;
  b: string;
  subject: string;
  time: string;
  value: number;
}

export interface DataDesignInput {
  kind: 'twoWay' | 'rm' | 'mixed' | 'nested' | 'lmm';
  observations: DataDesignObservation[];
  interaction: boolean;
}

export interface DataSurvivalObservation {
  group: string;
  time: number;
  event: boolean;
  covariates: number[];
}

export interface DataSurvivalInput {
  observations: DataSurvivalObservation[];
  covariateNames: string[];
}

export interface DataRocObservation {
  group: string;
  score: number;
  truth: boolean;
}

export interface DataBlandObservation {
  a: number;
  b: number;
  label: string;
}

export interface DataCurveInput {
  model: string;
  series: DataSeriesInput[];
  /** Response values of unknown samples; each is solved back to an x on the fit. */
  unknowns?: number[];
}

export interface DataRegressionInput {
  mode: 'linear' | 'logistic';
  yName: string;
  y: number[];
  names: string[];
  predictors: number[][];
}

export interface DataMatrixInput {
  names: string[];
  rows: number[][];
  labels: string[];
  clusters: number;
}

export interface DataTestSettings {
  exact: boolean;
  permutations: number;
  bayes: boolean;
  posthoc: string;
  control: string;
}

export interface DataAnalyzeRequest {
  groups: DataGroupInput[];
  /** Density estimates for violin plots. */
  wantViolin?: boolean;
  /** Normal quantiles for a Q–Q plot of the first group. */
  wantQq?: boolean;
  paired?: DataPairedInput | null;
  series?: DataSeriesInput[];
  alpha?: number;
  correction?: string;
  histogramBins?: number;
  wantHistogram?: boolean;
  design?: DataDesignInput | null;
  survival?: DataSurvivalInput | null;
  roc?: DataRocObservation[] | null;
  bland?: DataBlandObservation[] | null;
  curve?: DataCurveInput | null;
  regression?: DataRegressionInput | null;
  matrix?: DataMatrixInput | null;
  settings?: DataTestSettings | null;
}

export interface DataTableOut {
  id: string;
  title: string;
  columns: string[];
  rows: string[][];
  note: string;
}

export interface DataAnnotation {
  a: number;
  b: number;
  aLabel: string;
  bLabel: string;
  p: number;
  stars: string;
  method: string;
}

export interface DataSurvivalStep {
  time: number;
  survival: number;
  low: number;
  high: number;
}

export interface DataSurvivalGroup {
  name: string;
  n: number;
  events: number;
  median: number | null;
  steps: DataSurvivalStep[];
  censored: number[];
}

export interface DataSurvivalTest {
  kind: string;
  statistic: number;
  df: number;
  p: number;
}

export interface DataCoxRow {
  covariate: string;
  coef: number;
  se: number;
  hr: number;
  ciLow: number;
  ciHigh: number;
  p: number;
}

export interface DataSurvivalResult {
  groups: DataSurvivalGroup[];
  tests: DataSurvivalTest[];
  cox: DataCoxRow[];
}

export interface DataRocPoint {
  fpr: number;
  tpr: number;
}

export interface DataRocCutoff {
  threshold: number;
  sensitivity: number;
  specificity: number;
  youden: number;
  tp: number;
  fp: number;
  tn: number;
  fn: number;
}

export interface DataRocCurve {
  name: string;
  n: number;
  positives: number;
  auc: number;
  se: number;
  ciLow: number;
  ciHigh: number;
  points: DataRocPoint[];
  cutoffs: DataRocCutoff[];
}

export interface DataBlandResult {
  n: number;
  bias: number;
  sd: number;
  lower: number;
  upper: number;
  ciBiasLow: number;
  ciBiasHigh: number;
  slope: number | null;
  slopeP: number | null;
  points: DataBlandPoint[];
}

export interface DataBlandPoint {
  mean: number;
  diff: number;
  label: string;
}

export interface DataCurveParam {
  name: string;
  estimate: number;
  se: number | null;
  ciLow: number | null;
  ciHigh: number | null;
}

export interface DataCurvePoint {
  x: number;
  y: number;
}

export interface DataCurveBandPoint extends DataCurvePoint {
  low: number;
  high: number;
}

export interface DataCurveFit {
  name: string;
  model: string;
  formula: string;
  n: number;
  params: DataCurveParam[];
  r2: number;
  rmse: number;
  aic: number;
  ed50: number | null;
  curve: DataCurvePoint[];
  band: DataCurveBandPoint[];
  residuals: DataCurvePoint[];
  /** Unknown-sample solutions: y is the entered response, x the interpolated abscissa. */
  inverse: DataCurvePoint[];
}

export interface DataNonlinearResult {
  model: string;
  fits: DataCurveFit[];
}

export interface DataPcaResult {
  names: string[];
  n: number;
  means: number[];
  sds: number[];
  explained: number[];
  cumulative: number[];
  loadings: number[][];
  scores: number[][];
  labels: string[];
}

export interface DataClusterRow {
  a: number;
  b: number;
  distance: number;
  size: number;
}

export interface DataClusterResult {
  k: number;
  names: string[];
  centroids: number[][];
  assignments: number[];
  labels: string[];
  silhouette: number | null;
  within: number;
  dendrogram: DataClusterRow[];
}

export interface DataCoefficient {
  name: string;
  estimate: number;
  se: number;
  statistic: number;
  p: number;
  ciLow: number;
  ciHigh: number;
  oddsRatio: number | null;
}

export interface DataRegressionResult {
  mode: string;
  n: number;
  r2: number | null;
  adjR2: number | null;
  f: number | null;
  fP: number | null;
  aic: number | null;
  auc: number | null;
  accuracy: number | null;
  coefficients: DataCoefficient[];
  note: string;
}

export interface DataGroupSummary {
  name: string;
  n: number;
  mean: number;
  sd: number | null;
  sem: number | null;
  ci: number | null;
  median: number;
  q1: number;
  q3: number;
  min: number;
  max: number;
  whiskerLow: number;
  whiskerHigh: number;
  outliers: number[];
}

export interface DataTestRow {
  kind: string;
  statistic: number | null;
  df: number | null;
  p: number | null;
  n: number;
  effect: number | null;
  /** JZS Bayes factor (BF10) when requested. */
  bf10?: number | null;
  /** Procedure note, e.g. "exact" or "normal approximation". */
  method?: string;
}

export interface DataPairwiseRow {
  a: string;
  b: string;
  nA: number;
  nB: number;
  welchP: number | null;
  welchPAdj: number | null;
  mannP: number | null;
  mannPAdj: number | null;
  /** Difference in means and its confidence interval. */
  diff?: number | null;
  ciLow?: number | null;
  ciHigh?: number | null;
  /** p-value from the selected post-hoc procedure. */
  posthocP?: number | null;
  posthocPAdj?: number | null;
  effect?: number | null;
}

export interface DataCorrelationRow {
  n: number;
  pearson: number | null;
  pearsonP: number | null;
  spearman: number | null;
  spearmanP: number | null;
}

export interface DataRegressionRow {
  n: number;
  slope: number;
  intercept: number;
  r2: number;
  slopeSe: number | null;
  slopeP: number | null;
  slopeCiLow: number | null;
  slopeCiHigh: number | null;
  xMin: number;
  xMax: number;
}

export interface DataBandPoint {
  x: number;
  y: number;
  low: number;
  high: number;
}

export interface DataHistogramSeries {
  name: string;
  counts: number[];
}

export interface DataHistogram {
  edges: number[];
  series: DataHistogramSeries[];
}

export interface DataViolinSeries {
  name: string;
  points: DataCurvePoint[];
}

export interface DataDesignMatrix {
  factorA: string[];
  factorB: string[];
  means: (number | null)[][];
}

export interface DataContingencyRequest {
  /** Row label per observation. */
  rows: string[];
  /** Column label per observation, parallel to `rows`. */
  columns: string[];
  correction: boolean;
  exact: boolean;
  /** Before/after pairing: run McNemar on a 2×2 table. */
  paired: boolean;
}

export interface DataContingencyTest {
  statistic: number;
  df: number;
  p: number;
  method: string;
}

export interface DataFisherResult {
  p: number;
  oddsRatio: number;
  ciLow: number;
  ciHigh: number;
  method: string;
}

export interface DataRatioEstimate {
  estimate: number;
  ciLow: number;
  ciHigh: number;
  method: string;
}

export interface DataContingencyResult {
  rowLabels: string[];
  columnLabels: string[];
  counts: number[][];
  rowTotals: number[];
  columnTotals: number[];
  total: number;
  chiSquare: DataContingencyTest | null;
  chiSquareYates: DataContingencyTest | null;
  fisher: DataFisherResult | null;
  mcnemar: DataContingencyTest | null;
  mcnemarExactP: number | null;
  cramersV: number | null;
  phi: number | null;
  expected: number[][];
  residuals: number[][] | null;
  oddsRatio: DataRatioEstimate | null;
  riskRatio: DataRatioEstimate | null;
  warnings: string[];
}

export interface DataAnalyzeResult {
  groups: DataGroupSummary[];
  tests: DataTestRow[];
  pairwise: DataPairwiseRow[];
  correlation: DataCorrelationRow | null;
  regression: DataRegressionRow | null;
  band: DataBandPoint[];
  histogram: DataHistogram | null;
  violin: DataViolinSeries[] | null;
  qq: DataCurvePoint[] | null;
  /** Pairwise Pearson correlations of the matrix columns. */
  matrixCorrelation: (number | null)[][] | null;
  /** Cell means of a two-factor design. */
  designMatrix: DataDesignMatrix | null;
  warnings: string[];
  /** Generic result tables; the stats pane renders these without per-test UI. */
  tables: DataTableOut[];
  annotations: DataAnnotation[];
  survival: DataSurvivalResult | null;
  roc: DataRocCurve[] | null;
  bland: DataBlandResult | null;
  nonlinear: DataNonlinearResult | null;
  pca: DataPcaResult | null;
  clusters: DataClusterResult | null;
  regressionModels: DataRegressionResult | null;
}
