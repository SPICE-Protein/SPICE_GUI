// Data Studio chart renderer: one deterministic SVG document per chart.
//
// Every statistic shown here (means, errors, quartiles, whiskers, outliers,
// histogram bins, densities, correlations, regression bands, survival curves,
// ROC points, PCA scores) is computed by the Rust analysis; this module only
// places marks. Styling is inline SVG because the exported file is rasterised
// through an <img>, where page CSS never applies.
import type {
  DataBracketMode,
  DataBracketStyle,
  DataChartKind,
  DataErrorBar,
  DataLegendPosition,
  DataMarker,
  DataSeriesStyle
} from './types';
import { groupColor, paletteById, samplePalette } from './palettes';

export const CHART_WIDTH = 900;
export const CHART_HEIGHT = 480;

const FONT = 'Helvetica, Arial, sans-serif';
const AXIS = '#4a5262';
const GRID = '#e3e7ee';
const TEXT = '#1a1f2b';
const DIVERGING = ['#2166ac', '#67a9cf', '#f7f7f7', '#ef8a62', '#b2182b'];

export interface ChartGroupInput {
  name: string;
  values: number[];
}

export interface ChartPoint {
  x: number;
  y: number;
}

export interface ChartSeriesInput {
  name: string;
  points: ChartPoint[];
}

/** The subset of the Rust group summary the renderer reads. */
export interface ChartSummaryInput {
  name: string;
  n: number;
  mean: number;
  sd: number | null;
  sem: number | null;
  ci: number | null;
  median: number;
  q1: number;
  q3: number;
  whiskerLow: number;
  whiskerHigh: number;
  outliers: number[];
}

export interface ChartRegressionInput {
  slope: number;
  intercept: number;
  xMin: number;
  xMax: number;
}

export interface ChartBandPoint extends ChartPoint {
  low: number;
  high: number;
}

export interface ChartHistogramInput {
  edges: number[];
  series: { name: string; counts: number[] }[];
}

export interface ChartDensitySeries {
  name: string;
  points: ChartPoint[];
}

export interface ChartSurvivalInput {
  groups: {
    name: string;
    n: number;
    events: number;
    median: number | null;
    steps: { time: number; survival: number; low: number; high: number }[];
    censored: number[];
  }[];
  tests: { kind: string; statistic: number; df: number; p: number }[];
}

export interface ChartRocInput {
  name: string;
  n: number;
  positives: number;
  auc: number;
  se: number;
  ciLow: number;
  ciHigh: number;
  points: { fpr: number; tpr: number }[];
  cutoffs: { threshold: number; sensitivity: number; specificity: number; youden: number }[];
}

export interface ChartBlandInput {
  n: number;
  bias: number;
  sd: number;
  lower: number;
  upper: number;
  points: { mean: number; diff: number; label: string }[];
}

export interface ChartCurveFitInput {
  name: string;
  model: string;
  curve: ChartPoint[];
  ed50: number | null;
  r2: number;
  params: { name: string; estimate: number; se: number | null }[];
}

export interface ChartNonlinearInput {
  model: string;
  fits: ChartCurveFitInput[];
}

export interface ChartPcaInput {
  names: string[];
  explained: number[];
  cumulative: number[];
  loadings: number[][];
  scores: number[][];
}

export interface ChartClusterInput {
  k: number;
  names: string[];
  centroids: number[][];
  assignments: number[];
  silhouette: number | null;
  dendrogram: { a: number; b: number; distance: number; size: number }[];
}

export interface ChartAnnotation {
  a: number;
  b: number;
  aLabel: string;
  bLabel: string;
  p: number;
  stars: string;
  method: string;
}

export interface ChartMatrixInput {
  names: string[];
  rows: number[][];
  labels: string[];
}

export interface ChartDesignMatrixInput {
  factorA: string[];
  factorB: string[];
  means: (number | null)[][];
}

export interface ChartInput {
  kind: DataChartKind;
  palette?: string;
  colorOverrides?: Record<string, string>;
  seriesStyles?: Record<string, DataSeriesStyle>;
  legendPosition?: DataLegendPosition;
  groups: ChartGroupInput[];
  summaries: ChartSummaryInput[];
  series: ChartSeriesInput[] | null;
  regression: ChartRegressionInput | null;
  band: ChartBandPoint[];
  histogram: ChartHistogramInput | null;
  violin?: ChartDensitySeries[] | null;
  qq?: ChartPoint[] | null;
  survival?: ChartSurvivalInput | null;
  roc?: ChartRocInput[] | null;
  bland?: ChartBlandInput | null;
  nonlinear?: ChartNonlinearInput | null;
  pca?: ChartPcaInput | null;
  clusters?: ChartClusterInput | null;
  annotations?: ChartAnnotation[];
  matrix?: ChartMatrixInput | null;
  matrixCorrelation?: (number | null)[][] | null;
  designMatrix?: ChartDesignMatrixInput | null;
  error: DataErrorBar;
  showPoints: boolean;
  showFit: boolean;
  showCiBand: boolean;
  showLegend?: boolean;
  showGrid?: boolean;
  showValues?: boolean;
  bins?: number;
  pointSize?: number;
  jitter?: number;
  brackets?: DataBracketMode;
  bracketStyle?: DataBracketStyle;
  showNs?: boolean;
  title: string;
  xLabel: string;
  yLabel: string;
}

export interface ChartDoc {
  svg: string;
  width: number;
  height: number;
}

const PLOT = { left: 66, right: 24, top: 48, bottom: 64 };
const PLOT_W = CHART_WIDTH - PLOT.left - PLOT.right;
const PLOT_H = CHART_HEIGHT - PLOT.top - PLOT.bottom;

function esc(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function num(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return String(Math.round(value * 10000) / 10000);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function formatTick(value: number, step: number): string {
  if (!Number.isFinite(value)) return '';
  if (value === 0) return '0';
  const magnitude = Math.abs(value);
  if (magnitude >= 10_000 || magnitude < 0.001) return value.toExponential(1);
  const decimals = step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step)) + 1);
  return value.toFixed(decimals).replace(/\.?0+$/, '') || '0';
}

interface Scale {
  min: number;
  max: number;
  step: number;
  ticks: number[];
}

function niceScale(min: number, max: number, count = 5): Scale {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1, step: 1, ticks: [0, 1] };
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1;
    min -= pad;
    max += pad;
  }
  const range = max - min;
  const rough = range / Math.max(2, count - 1);
  const exponent = Math.floor(Math.log10(rough));
  const fraction = rough / 10 ** exponent;
  const niceFraction = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  const step = niceFraction * 10 ** exponent;
  const niceMin = Math.floor(min / step) * step;
  const niceMax = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let value = niceMin; value <= niceMax + step * 0.5; value += step) {
    ticks.push(Math.abs(value) < step * 1e-9 ? 0 : value);
  }
  return { min: niceMin, max: niceMax, step, ticks };
}

function niceScaleWithHeadroom(min: number, max: number, count = 5, headroom = 0): Scale {
  const scale = niceScale(min, max, count);
  if (headroom <= 0) return scale;
  const span = scale.max - scale.min || 1;
  return niceScale(scale.min, scale.max + span * headroom, count);
}

function errorOf(summary: ChartSummaryInput | undefined, error: DataErrorBar): number | null {
  if (!summary) return null;
  if (error === 'sd') return summary.sd;
  if (error === 'ci95') return summary.ci;
  if (error === 'sem') return summary.sem;
  return null;
}

function extent(values: number[]): { min: number; max: number } | null {
  if (!values.length) return null;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return Number.isFinite(min) && Number.isFinite(max) ? { min, max } : null;
}

function valueExtent(
  summaries: ChartSummaryInput[],
  error: DataErrorBar,
  includeZero: boolean,
  headroom = 0
): Scale {
  const collected: number[] = [];
  for (const summary of summaries) {
    collected.push(summary.mean);
    const err = errorOf(summary, error);
    if (err) collected.push(summary.mean - err, summary.mean + err);
    if (includeZero) collected.push(0);
  }
  const span = extent(collected);
  if (!span) return niceScale(0, 1);
  return niceScaleWithHeadroom(
    includeZero ? Math.min(0, span.min) : span.min,
    includeZero ? Math.max(0, span.max) : span.max,
    5,
    headroom
  );
}

function truncate(label: string, max = 16): string {
  const text = label.trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Deterministic 0..1 jitter so exports do not move between renders. */
function jitter(group: number, point: number): number {
  let hash = 2166136261 ^ (group + 1) * 374761393;
  hash = (hash ^ (point + 1) * 668265263) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 13), 1274126177) >>> 0;
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967295;
}

// --------------------------------------------------------------- scaffolding

class Svg {
  parts: string[] = [];

  push(markup: string): void {
    this.parts.push(markup);
  }

  text(x: number, y: number, value: string, size = 11, anchor = 'middle', color = TEXT, weight = 'normal'): void {
    this.push(
      `<text x="${num(x)}" y="${num(y)}" text-anchor="${anchor}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${color}">${esc(value)}</text>`
    );
  }

  build(): string {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${CHART_WIDTH}" height="${CHART_HEIGHT}" viewBox="0 0 ${CHART_WIDTH} ${CHART_HEIGHT}">${this.parts.join('')}</svg>`;
  }
}

interface FrameOptions {
  showGrid?: boolean;
}

function drawFrame(
  svg: Svg,
  xScale: { min: number; max: number; ticks: number[]; step: number; format: (v: number) => string },
  yScale: Scale,
  xLabel: string,
  yLabel: string,
  options: FrameOptions = {}
): void {
  const showGrid = options.showGrid !== false;
  const xFor = (value: number) => PLOT.left + ((value - xScale.min) / (xScale.max - xScale.min || 1)) * PLOT_W;
  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;

  for (const tick of yScale.ticks) {
    const y = yFor(tick);
    if (showGrid) {
      svg.push(`<line x1="${PLOT.left}" y1="${num(y)}" x2="${PLOT.left + PLOT_W}" y2="${num(y)}" stroke="${GRID}" stroke-width="1"/>`);
    }
    svg.text(PLOT.left - 8, y + 4, formatTick(tick, yScale.step), 10.5, 'end', AXIS);
  }
  for (const tick of xScale.ticks) {
    const x = xFor(tick);
    svg.push(`<line x1="${num(x)}" y1="${PLOT.top + PLOT_H}" x2="${num(x)}" y2="${PLOT.top + PLOT_H + 5}" stroke="${AXIS}" stroke-width="1"/>`);
    svg.text(x, PLOT.top + PLOT_H + 20, xScale.format(tick), 10.5, 'middle', AXIS);
  }

  svg.push(
    `<line x1="${PLOT.left}" y1="${PLOT.top + PLOT_H}" x2="${PLOT.left + PLOT_W}" y2="${PLOT.top + PLOT_H}" stroke="${AXIS}" stroke-width="1.2"/>`
  );
  svg.push(
    `<line x1="${PLOT.left}" y1="${PLOT.top}" x2="${PLOT.left}" y2="${PLOT.top + PLOT_H}" stroke="${AXIS}" stroke-width="1.2"/>`
  );

  if (xLabel) svg.text(PLOT.left + PLOT_W / 2, CHART_HEIGHT - 18, xLabel, 12, 'middle', AXIS);
  if (yLabel) {
    svg.push(
      `<text x="18" y="${PLOT.top + PLOT_H / 2}" text-anchor="middle" font-family="${FONT}" font-size="12" fill="${AXIS}" transform="rotate(-90 18 ${PLOT.top + PLOT_H / 2})">${esc(yLabel)}</text>`
    );
  }
}

function drawTitle(svg: Svg, title: string): void {
  if (title) svg.text(CHART_WIDTH / 2, 28, title, 15, 'middle', TEXT, 'bold');
}

interface CategoryAxis {
  band: number;
  center: (index: number) => number;
  xScale: { min: number; max: number; ticks: number[]; step: number; format: (v: number) => string };
}

function categoryAxis(count: number): CategoryAxis {
  const band = PLOT_W / Math.max(1, count);
  return {
    band,
    center: (index: number) => PLOT.left + band * (index + 0.5),
    xScale: { min: 0, max: count, ticks: [], step: 1, format: (value: number) => String(value) }
  };
}

function drawCategoryLabels(svg: Svg, names: string[], center: (index: number) => number, max = 16): void {
  names.forEach((name, index) => {
    svg.text(center(index), PLOT.top + PLOT_H + 36, truncate(name, max), 10.5, 'middle', AXIS);
  });
}

function styleFor(input: ChartInput, label: string): DataSeriesStyle | undefined {
  return input.seriesStyles?.[label];
}

function colorFor(input: ChartInput, label: string, index: number, count = 0): string {
  const override = styleFor(input, label)?.color;
  if (override) return override;
  return groupColor(
    { palette: input.palette ?? 'npg', colorOverrides: input.colorOverrides ?? {} },
    label,
    index,
    count
  );
}

function markerFor(input: ChartInput, label: string): DataMarker {
  return styleFor(input, label)?.marker ?? 'circle';
}

/** One point marker as inline SVG; deterministic for a given marker shape. */
function markerMarkup(marker: DataMarker, x: number, y: number, r: number, color: string, opacity = 1): string {
  switch (marker) {
    case 'none':
      return '';
    case 'square':
      return `<rect x="${num(x - r)}" y="${num(y - r)}" width="${num(r * 2)}" height="${num(r * 2)}" fill="${color}" fill-opacity="${opacity}"/>`;
    case 'triangle':
      return `<polygon points="${num(x)},${num(y - r * 1.2)} ${num(x - r * 1.1)},${num(y + r * 0.8)} ${num(x + r * 1.1)},${num(y + r * 0.8)}" fill="${color}" fill-opacity="${opacity}"/>`;
    case 'diamond':
      return `<polygon points="${num(x)},${num(y - r * 1.25)} ${num(x + r * 1.15)},${num(y)} ${num(x)},${num(y + r * 1.25)} ${num(x - r * 1.15)},${num(y)}" fill="${color}" fill-opacity="${opacity}"/>`;
    default:
      return `<circle cx="${num(x)}" cy="${num(y)}" r="${num(r)}" fill="${color}" fill-opacity="${opacity}"/>`;
  }
}

function drawLegend(svg: Svg, names: string[], colors: string[], input?: ChartInput): void {
  if (names.length < 2 || !names.length) return;
  if (input && (input.showLegend === false || input.legendPosition === 'none')) return;
  const position: DataLegendPosition = input?.legendPosition ?? 'right';
  const rows = Math.min(names.length, 10);
  if (position === 'right') {
    const legendX = PLOT.left + PLOT_W - 8;
    for (let index = 0; index < rows; index += 1) {
      const y = PLOT.top + 12 + index * 16;
      svg.push(`<rect x="${num(legendX - 96)}" y="${num(y - 8)}" width="9" height="9" fill="${colors[index]}"/>`);
      svg.text(legendX, y, truncate(names[index], 14), 10.5, 'end', AXIS);
    }
    return;
  }
  // Horizontal legend inside the plot: one row across the top or bottom.
  const y = position === 'top' ? PLOT.top + 14 : PLOT.top + PLOT_H - 10;
  let x = PLOT.left + 10;
  const limit = PLOT.left + PLOT_W - 10;
  for (let index = 0; index < rows; index += 1) {
    const label = truncate(names[index], 16);
    const width = 14 + label.length * 6.2;
    if (x + width > limit) break;
    svg.push(`<rect x="${num(x)}" y="${num(y - 8)}" width="9" height="9" fill="${colors[index]}"/>`);
    svg.text(x + 13, y, label, 10.5, 'start', AXIS);
    x += width;
  }
}

function drawPoints(
  svg: Svg,
  values: number[],
  groupIndex: number,
  center: number,
  band: number,
  yFor: (value: number) => number,
  color: string,
  radius = 2.4,
  spreadScale = 1
): void {
  const spread = Math.min(band * 0.34, 26) * spreadScale;
  values.forEach((value, index) => {
    const x = center + (jitter(groupIndex, index) - 0.5) * 2 * spread;
    svg.push(
      `<circle cx="${num(x)}" cy="${num(yFor(value))}" r="${num(radius)}" fill="${color}" fill-opacity="0.55" stroke="none"/>`
    );
  });
}

function drawErrorBar(
  svg: Svg,
  summary: ChartSummaryInput,
  error: DataErrorBar,
  center: number,
  yFor: (value: number) => number,
  halfWidth = 6
): void {
  const err = errorOf(summary, error);
  if (!err || err <= 0) return;
  const upper = yFor(summary.mean + err);
  const lower = yFor(summary.mean - err);
  svg.push(`<line x1="${num(center)}" y1="${num(upper)}" x2="${num(center)}" y2="${num(lower)}" stroke="${TEXT}" stroke-width="1.2"/>`);
  svg.push(`<line x1="${num(center - halfWidth)}" y1="${num(upper)}" x2="${num(center + halfWidth)}" y2="${num(upper)}" stroke="${TEXT}" stroke-width="1.2"/>`);
  svg.push(`<line x1="${num(center - halfWidth)}" y1="${num(lower)}" x2="${num(center + halfWidth)}" y2="${num(lower)}" stroke="${TEXT}" stroke-width="1.2"/>`);
}

// ---------------------------------------------------------------- brackets

function bracketLabel(annotation: ChartAnnotation, style: DataBracketStyle): string {
  if (style === 'p') return `p = ${annotation.p < 0.001 ? '<0.001' : annotation.p.toFixed(3)}`;
  if (style === 'both') {
    const p = annotation.p < 0.001 ? '<.001' : annotation.p.toFixed(3);
    return `${annotation.stars} ${p}`;
  }
  return annotation.stars;
}

function drawBrackets(
  input: ChartInput,
  svg: Svg,
  center: (index: number) => number,
  yFor: (value: number) => number
): void {
  const annotations = input.annotations ?? [];
  const mode = input.brackets ?? 'auto';
  if (mode === 'none' || !annotations.length || !input.summaries.length) return;
  const list = mode === 'auto'
    ? annotations.filter((annotation) => annotation.p < 0.05 || input.showNs)
    : annotations;
  if (!list.length) return;
  const style = input.bracketStyle ?? 'stars';
  const tops = input.summaries.map((summary) => summary.mean);
  const levels = new Map<string, number>();
  let level = 0;
  for (const annotation of list.slice(0, 12)) {
    if (annotation.a >= input.summaries.length || annotation.b >= input.summaries.length) continue;
    const key = `${annotation.a}-${annotation.b}`;
    const assigned = levels.get(key) ?? level++;
    const left = center(annotation.a);
    const right = center(annotation.b);
    const top = Math.max(tops[annotation.a] ?? 0, tops[annotation.b] ?? 0);
    const offset = 14 + assigned * 16;
    const y = yFor(top) - offset;
    const x1 = Math.min(left, right);
    const x2 = Math.max(left, right);
    svg.push(`<path d="M${num(x1)},${num(y + 6)} L${num(x1)},${num(y)} L${num(x2)},${num(y)} L${num(x2)},${num(y + 6)}" fill="none" stroke="${TEXT}" stroke-width="1"/>`);
    svg.text((x1 + x2) / 2, y - 3, bracketLabel(annotation, style), 10, 'middle', TEXT);
  }
}

// ------------------------------------------------------------------- charts

function renderBar(input: ChartInput, svg: Svg): void {
  const { groups, summaries } = input;
  const { band, center, xScale } = categoryAxis(groups.length);
  const headroom = (input.brackets ?? 'auto') === 'none' ? 0 : 0.16;
  const yScale = valueExtent(summaries, input.error, true, headroom);
  drawFrame(svg, xScale, yScale, input.xLabel, input.yLabel, { showGrid: input.showGrid });
  drawCategoryLabels(svg, groups.map((group) => group.name), center);

  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;
  const barWidth = Math.min(70, band * 0.52);
  const zero = yFor(0);

  summaries.forEach((summary, index) => {
    const color = colorFor(input, summary.name, index, summaries.length);
    const x = center(index);
    const top = yFor(Math.max(summary.mean, 0));
    const height = Math.abs(yFor(summary.mean) - zero);
    svg.push(
      `<rect x="${num(x - barWidth / 2)}" y="${num(top)}" width="${num(barWidth)}" height="${num(height)}" fill="${color}" fill-opacity="0.82" stroke="${color}" stroke-width="1"/>`
    );
    drawErrorBar(svg, summary, input.error, x, yFor);
    if (input.showPoints && groups[index]) {
      drawPoints(svg, groups[index].values, index, x, band, yFor, color, input.pointSize ?? 2.4);
    }
    if (input.showValues) svg.text(x, top - 6, summary.mean.toFixed(2), 9.5, 'middle', AXIS);
  });
  drawBrackets(input, svg, center, yFor);
}

function renderDesignBars(input: ChartInput, svg: Svg, stacked: boolean): void {
  const matrix = input.designMatrix;
  if (!matrix) {
    renderBar(input, svg);
    return;
  }
  const { factorA, factorB, means } = matrix;
  const { band, center, xScale } = categoryAxis(factorA.length);
  const total = (a: number) => factorB.reduce((sum, _, b) => sum + (means[a]?.[b] ?? 0), 0);
  const maxTotal = Math.max(...factorA.map((_, a) => (stacked ? total(a) : Math.max(...factorB.map((_, b) => means[a]?.[b] ?? 0)))), 1);
  const minValue = Math.min(0, ...means.flat().map((value) => value ?? 0));
  const yScale = niceScale(minValue, maxTotal, 5);
  drawFrame(svg, xScale, yScale, input.xLabel, input.yLabel, { showGrid: input.showGrid });
  drawCategoryLabels(svg, factorA, center);
  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;

  const groupWidth = Math.min(76, band * 0.6);
  const barWidth = stacked ? groupWidth : groupWidth / Math.max(1, factorB.length);
  factorA.forEach((_, a) => {
    let base = 0;
    factorB.forEach((_, b) => {
      const value = means[a]?.[b];
      if (value === null || value === undefined) return;
      const color = colorFor(input, factorB[b], b, factorB.length);
      if (stacked) {
        const from = yFor(base);
        const to = yFor(base + value);
        svg.push(
          `<rect x="${num(center(a) - barWidth / 2)}" y="${num(Math.min(from, to))}" width="${num(barWidth)}" height="${num(Math.abs(from - to))}" fill="${color}" fill-opacity="0.85" stroke="#ffffff" stroke-width="0.8"/>`
        );
        base += value;
      } else {
        const x = center(a) - groupWidth / 2 + barWidth * (b + 0.5);
        const from = yFor(0);
        const to = yFor(value);
        svg.push(
          `<rect x="${num(x - barWidth * 0.42)}" y="${num(Math.min(from, to))}" width="${num(barWidth * 0.84)}" height="${num(Math.abs(from - to))}" fill="${color}" fill-opacity="0.85" stroke="${color}" stroke-width="1"/>`
        );
      }
    });
  });
  drawLegend(svg, factorB, factorB.map((name, b) => colorFor(input, name, b, factorB.length)), input);
}

function renderBox(input: ChartInput, svg: Svg): void {
  const { groups, summaries } = input;
  const { band, center, xScale } = categoryAxis(groups.length);
  const collected: number[] = [];
  for (const summary of summaries) collected.push(summary.whiskerLow, summary.whiskerHigh, ...summary.outliers);
  const span = extent(collected);
  const headroom = (input.brackets ?? 'auto') === 'none' ? 0 : 0.16;
  const yScale = niceScaleWithHeadroom(span ? span.min : 0, span ? span.max : 1, 5, headroom);
  drawFrame(svg, xScale, yScale, input.xLabel, input.yLabel, { showGrid: input.showGrid });
  drawCategoryLabels(svg, groups.map((group) => group.name), center);

  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;
  const boxWidth = Math.min(64, band * 0.42);

  summaries.forEach((summary, index) => {
    const color = colorFor(input, summary.name, index, summaries.length);
    const x = center(index);
    const q1 = yFor(summary.q1);
    const q3 = yFor(summary.q3);
    const low = yFor(summary.whiskerLow);
    const high = yFor(summary.whiskerHigh);

    svg.push(`<line x1="${num(x)}" y1="${num(low)}" x2="${num(x)}" y2="${num(high)}" stroke="${color}" stroke-width="1.2"/>`);
    svg.push(`<line x1="${num(x - 7)}" y1="${num(low)}" x2="${num(x + 7)}" y2="${num(low)}" stroke="${color}" stroke-width="1.2"/>`);
    svg.push(`<line x1="${num(x - 7)}" y1="${num(high)}" x2="${num(x + 7)}" y2="${num(high)}" stroke="${color}" stroke-width="1.2"/>`);
    svg.push(
      `<rect x="${num(x - boxWidth / 2)}" y="${num(q3)}" width="${num(boxWidth)}" height="${num(Math.max(1, q1 - q3))}" fill="${color}" fill-opacity="0.28" stroke="${color}" stroke-width="1.3"/>`
    );
    svg.push(`<line x1="${num(x - boxWidth / 2)}" y1="${num(yFor(summary.median))}" x2="${num(x + boxWidth / 2)}" y2="${num(yFor(summary.median))}" stroke="${color}" stroke-width="2"/>`);
    for (const outlier of summary.outliers) {
      svg.push(`<circle cx="${num(x)}" cy="${num(yFor(outlier))}" r="2.6" fill="none" stroke="${color}" stroke-width="1.2"/>`);
    }
    if (input.showPoints && groups[index]) {
      drawPoints(svg, groups[index].values, index, x, band, yFor, color, input.pointSize ?? 2.4);
    }
  });
  drawBrackets(input, svg, center, yFor);
}

function renderViolin(input: ChartInput, svg: Svg, raincloud = false): void {
  const densities = input.violin ?? [];
  if (!densities.length) {
    renderBox(input, svg);
    return;
  }
  const { band, center, xScale } = categoryAxis(densities.length);
  const collected: number[] = [];
  for (const series of densities) for (const point of series.points) collected.push(point.x);
  const span = extent(collected);
  const yScale = niceScale(span ? span.min : 0, span ? span.max : 1);
  drawFrame(svg, xScale, yScale, input.xLabel, input.yLabel, { showGrid: input.showGrid });
  drawCategoryLabels(svg, densities.map((series) => series.name), center);
  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;

  let maxDensity = 0;
  for (const series of densities) for (const point of series.points) maxDensity = Math.max(maxDensity, point.y);
  const halfWidth = Math.min(band * 0.4, 52);

  densities.forEach((series, index) => {
    const color = colorFor(input, series.name, index, densities.length);
    const x = center(index);
    const shift = raincloud ? -halfWidth * 0.25 : 0;
    const right = series.points.map((point) => `${num(x + shift + (point.y / (maxDensity || 1)) * halfWidth)},${num(yFor(point.x))}`);
    const left = series.points
      .slice()
      .reverse()
      .map((point) => `${num(x + shift - (point.y / (maxDensity || 1)) * halfWidth)},${num(yFor(point.x))}`);
    svg.push(`<polygon points="${right.concat(left).join(' ')}" fill="${color}" fill-opacity="0.32" stroke="${color}" stroke-width="1.1"/>`);

    if (!raincloud) {
      const summary = input.summaries.find((entry) => entry.name === series.name);
      if (summary) {
        svg.push(`<line x1="${num(x - halfWidth * 0.5)}" y1="${num(yFor(summary.median))}" x2="${num(x + halfWidth * 0.5)}" y2="${num(yFor(summary.median))}" stroke="${TEXT}" stroke-width="1.6" stroke-dasharray="4 2"/>`);
      }
    }
    if (raincloud) {
      const summary = input.summaries.find((entry) => entry.name === series.name);
      if (summary) {
        const x2 = x + halfWidth * 0.12;
        svg.push(`<rect x="${num(x2 - 6)}" y="${num(yFor(summary.q3))}" width="12" height="${num(Math.max(1, yFor(summary.q1) - yFor(summary.q3)))}" fill="${color}" fill-opacity="0.5" stroke="${color}" stroke-width="1"/>`);
        svg.push(`<line x1="${num(x2 - 6)}" y1="${num(yFor(summary.median))}" x2="${num(x2 + 6)}" y2="${num(yFor(summary.median))}" stroke="${TEXT}" stroke-width="1.4"/>`);
      }
      const group = input.groups[index];
      if (group) drawPoints(svg, group.values, index, x + halfWidth * 0.9, band * 0.5, yFor, color, input.pointSize ?? 2.2, 0.35);
    }
  });
  drawBrackets(input, svg, center, yFor);
}

function renderStrip(input: ChartInput, svg: Svg): void {
  const { groups, summaries } = input;
  const { band, center, xScale } = categoryAxis(groups.length);
  const collected: number[] = [];
  for (const summary of summaries) {
    collected.push(summary.mean);
    const err = errorOf(summary, input.error);
    if (err) collected.push(summary.mean - err, summary.mean + err);
  }
  const span = extent(collected);
  const yScale = niceScaleWithHeadroom(span ? span.min : 0, span ? span.max : 1, 5, groups.length ? 0.1 : 0);
  drawFrame(svg, xScale, yScale, input.xLabel, input.yLabel, { showGrid: input.showGrid });
  drawCategoryLabels(svg, groups.map((group) => group.name), center);
  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;

  groups.forEach((group, index) => {
    const color = colorFor(input, group.name, index, groups.length);
    drawPoints(svg, group.values, index, center(index), band, yFor, color, input.pointSize ?? 2.8, (input.jitter ?? 1) * 1.4);
    const summary = summaries[index];
    if (summary) {
      svg.push(`<line x1="${num(center(index) - band * 0.3)}" y1="${num(yFor(summary.mean))}" x2="${num(center(index) + band * 0.3)}" y2="${num(yFor(summary.mean))}" stroke="${TEXT}" stroke-width="2"/>`);
    }
  });
}

function renderDot(input: ChartInput, svg: Svg): void {
  const { groups, summaries } = input;
  const { band, center, xScale } = categoryAxis(groups.length);
  const yScale = valueExtent(summaries, input.error, false, 0.12);
  drawFrame(svg, xScale, yScale, input.xLabel, input.yLabel, { showGrid: input.showGrid });
  drawCategoryLabels(svg, groups.map((group) => group.name), center);
  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;

  summaries.forEach((summary, index) => {
    const color = colorFor(input, summary.name, index, summaries.length);
    drawErrorBar(svg, summary, input.error, center(index), yFor, 7);
    svg.push(`<circle cx="${num(center(index))}" cy="${num(yFor(summary.mean))}" r="${num(Math.max(3, input.pointSize ?? 4))}" fill="${color}"/>`);
    if (input.showPoints && groups[index]) {
      drawPoints(svg, groups[index].values, index, center(index), band * 0.8, yFor, color, 2);
    }
  });
  drawBrackets(input, svg, center, yFor);
}

function seriesDomain(
  series: ChartSeriesInput[],
  band: { low: number; high: number }[]
): { x: Scale; y: Scale } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const entry of series) {
    for (const point of entry.points) {
      xs.push(point.x);
      ys.push(point.y);
    }
  }
  for (const point of band) ys.push(point.low, point.high);
  const xSpan = extent(xs) ?? { min: 0, max: 1 };
  const ySpan = extent(ys) ?? { min: 0, max: 1 };
  return { x: niceScale(xSpan.min, xSpan.max), y: niceScale(ySpan.min, ySpan.max) };
}

const AXIS_DEFAULTS: Partial<Record<DataChartKind, [string, string]>> = {
  scatter: ['x', 'y'],
  bubble: ['x', 'y'],
  line: ['x', 'y'],
  area: ['x', 'y'],
  histogram: ['Value', 'Count'],
  ecdf: ['Value', 'Cumulative probability'],
  survival: ['Time', 'Survival probability'],
  roc: ['1 − specificity', 'Sensitivity'],
  blandAltman: ['Mean of two methods', 'Difference'],
  doseResponse: ['Dose', 'Response'],
  pcaBiplot: ['PC1 score', 'PC2 score'],
  qq: ['Theoretical quantile', 'Sample quantile']
};

function drawNumericFrame(svg: Svg, input: ChartInput, xScale: Scale, yScale: Scale): void {
  const defaults = AXIS_DEFAULTS[input.kind] ?? ['', ''];
  drawFrame(
    svg,
    { ...xScale, format: (value: number) => formatTick(value, xScale.step) },
    yScale,
    input.xLabel || defaults[0],
    input.yLabel || defaults[1],
    { showGrid: input.showGrid }
  );
}

function renderScatter(input: ChartInput, svg: Svg, bubble = false): void {
  const series = input.series ?? [];
  if (!series.length) {
    drawEmpty(svg, input);
    return;
  }
  const { x: xScale, y: yScale } = seriesDomain(series, input.band);
  drawNumericFrame(svg, input, xScale, yScale);

  const xFor = (value: number) => PLOT.left + ((value - xScale.min) / (xScale.max - xScale.min || 1)) * PLOT_W;
  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;

  if (input.showCiBand && input.band.length > 1) {
    const upper = input.band.map((point) => `${num(xFor(point.x))},${num(yFor(point.high))}`);
    const lower = input.band
      .slice()
      .reverse()
      .map((point) => `${num(xFor(point.x))},${num(yFor(point.low))}`);
    svg.push(`<polygon points="${upper.concat(lower).join(' ')}" fill="${colorFor(input, series[0].name, 0, series.length)}" fill-opacity="0.12" stroke="none"/>`);
  }

  if (input.showFit && input.regression) {
    const { slope, intercept, xMin, xMax } = input.regression;
    svg.push(
      `<line x1="${num(xFor(xMin))}" y1="${num(yFor(slope * xMin + intercept))}" x2="${num(xFor(xMax))}" y2="${num(yFor(slope * xMax + intercept))}" stroke="${TEXT}" stroke-width="1.6"/>`
    );
  }

  const maxAbs = bubble
    ? Math.max(1, ...series.flatMap((entry) => entry.points.map((point) => Math.abs(point.y))))
    : 1;

  series.forEach((entry, index) => {
    const color = colorFor(input, entry.name, index, series.length);
    const marker = markerFor(input, entry.name);
    entry.points.forEach((point) => {
      const radius = bubble ? 3 + 10 * Math.sqrt(Math.abs(point.y) / maxAbs) : (input.pointSize ?? 2.8);
      svg.push(markerMarkup(marker, xFor(point.x), yFor(point.y), radius, color, bubble ? 0.45 : 0.75));
    });
  });
  if (input.showLegend !== false) drawLegend(svg, series.map((entry) => entry.name), series.map((entry, index) => colorFor(input, entry.name, index, series.length)), input);
}

function renderSeriesLine(input: ChartInput, svg: Svg, area = false): void {
  if (input.series && input.series.length) {
    const series = input.series.map((entry) => ({
      ...entry,
      points: entry.points.slice().sort((a, b) => a.x - b.x)
    }));
    const { x: xScale, y: yScale } = seriesDomain(series, []);
    drawNumericFrame(svg, input, xScale, yScale);
    const xFor = (value: number) => PLOT.left + ((value - xScale.min) / (xScale.max - xScale.min || 1)) * PLOT_W;
    const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;
    const baseline = yFor(yScale.min);

    series.forEach((entry, index) => {
      const color = colorFor(input, entry.name, index, series.length);
      const path = entry.points
        .map((point, position) => `${position === 0 ? 'M' : 'L'}${num(xFor(point.x))},${num(yFor(point.y))}`)
        .join(' ');
      if (!path) return;
      if (area) {
        const first = entry.points[0];
        const last = entry.points[entry.points.length - 1];
        svg.push(
          `<path d="M${num(xFor(first.x))},${num(baseline)} L${num(xFor(first.x))},${num(yFor(first.y))} ${path.slice(path.indexOf('L'))} L${num(xFor(last.x))},${num(baseline)} Z" fill="${color}" fill-opacity="0.22" stroke="none"/>`
        );
      }
      const width = styleFor(input, entry.name)?.width ?? 1.8;
      svg.push(`<path d="${path}" fill="none" stroke="${color}" stroke-width="${num(width)}"/>`);
      const marker = markerFor(input, entry.name);
      entry.points.forEach((point) => {
        svg.push(markerMarkup(marker, xFor(point.x), yFor(point.y), input.pointSize ?? 3, color));
      });
    });
    if (input.showLegend !== false) drawLegend(svg, series.map((entry) => entry.name), series.map((entry, index) => colorFor(input, entry.name, index, series.length)), input);
    return;
  }

  const { groups, summaries } = input;
  const { band, center, xScale } = categoryAxis(groups.length);
  const yScale = valueExtent(summaries, input.error, false);
  drawFrame(svg, xScale, yScale, input.xLabel, input.yLabel, { showGrid: input.showGrid });
  drawCategoryLabels(svg, groups.map((group) => group.name), center);
  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;
  const color = colorFor(input, 'series', 0);
  const path = summaries
    .map((summary, index) => `${index === 0 ? 'M' : 'L'}${num(center(index))},${num(yFor(summary.mean))}`)
    .join(' ');
  if (path) svg.push(`<path d="${path}" fill="none" stroke="${color}" stroke-width="1.8"/>`);
  summaries.forEach((summary, index) => {
    drawErrorBar(svg, summary, input.error, center(index), yFor, 5);
    svg.push(`<circle cx="${num(center(index))}" cy="${num(yFor(summary.mean))}" r="${num(input.pointSize ?? 3.2)}" fill="${color}"/>`);
    if (input.showPoints && groups[index]) {
      drawPoints(svg, groups[index].values, index, center(index), band, yFor, color);
    }
  });
}

function renderHistogram(input: ChartInput, svg: Svg): void {
  const histogram = input.histogram;
  if (!histogram || histogram.series.length === 0) {
    drawEmpty(svg, input);
    return;
  }
  const edges = histogram.edges;
  const xScale = niceScale(edges[0], edges[edges.length - 1], 6);
  let maxCount = 1;
  for (const entry of histogram.series) for (const count of entry.counts) maxCount = Math.max(maxCount, count);
  const yScale = niceScale(0, maxCount, 5);
  drawNumericFrame(svg, input, xScale, yScale);

  const xFor = (value: number) => PLOT.left + ((value - xScale.min) / (xScale.max - xScale.min || 1)) * PLOT_W;
  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;

  histogram.series.forEach((entry, seriesIndex) => {
    const color = colorFor(input, entry.name, seriesIndex, histogram.series.length);
    const bins = entry.counts.length;
    entry.counts.forEach((count, bin) => {
      if (count === 0) return;
      const left = xFor(edges[bin]);
      const right = xFor(edges[bin + 1] ?? edges[edges.length - 1]);
      const top = yFor(count);
      const inset = histogram.series.length > 1 ? (right - left) * 0.06 : 0;
      svg.push(
        `<rect x="${num(left + inset)}" y="${num(top)}" width="${num(Math.max(1, right - left - 2 * inset))}" height="${num(yFor(0) - top)}" fill="${color}" fill-opacity="0.72" stroke="${color}" stroke-width="0.8"/>`
      );
      void bins;
    });
  });
  if (input.showLegend !== false) drawLegend(svg, histogram.series.map((entry) => entry.name), histogram.series.map((entry, index) => colorFor(input, entry.name, index, histogram.series.length)), input);
}

function ecdfPoints(values: number[]): { x: number; y: number }[] {
  // The empirical CDF is the sorted sample with mass 1/n at each point; no
  // estimation is involved, so it is read off the values directly.
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted.map((value, index) => ({ x: value, y: (index + 1) / sorted.length }));
}

function renderEcdf(input: ChartInput, svg: Svg): void {
  const groups = input.groups.filter((group) => group.values.length > 0);
  if (!groups.length) {
    drawEmpty(svg, input);
    return;
  }
  const curves = groups.map((group) => ({ name: group.name, points: ecdfPoints(group.values) }));
  const xs: number[] = curves.flatMap((curve) => curve.points.map((point) => point.x));
  const xSpan = extent(xs) ?? { min: 0, max: 1 };
  const xScale = niceScale(xSpan.min, xSpan.max);
  const yScale = niceScale(0, 1, 5);
  drawNumericFrame(svg, input, xScale, yScale);
  const xFor = (value: number) => PLOT.left + ((value - xScale.min) / (xScale.max - xScale.min || 1)) * PLOT_W;
  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;

  curves.forEach((curve, index) => {
    const color = colorFor(input, curve.name, index, curves.length);
    let path = '';
    let previous = 0;
    curve.points.forEach((point, position) => {
      const x = xFor(point.x);
      const y = yFor(point.y);
      path += `${position === 0 ? 'M' : 'L'}${num(x)},${num(yFor(previous))} L${num(x)},${num(y)} `;
      previous = point.y;
    });
    svg.push(`<path d="${path.trim()}" fill="none" stroke="${color}" stroke-width="1.8"/>`);
  });
  if (input.showLegend !== false) drawLegend(svg, curves.map((curve) => curve.name), curves.map((curve, index) => colorFor(input, curve.name, index, curves.length)), input);
}

function renderHeatmap(input: ChartInput, svg: Svg): void {
  const matrix = input.matrix;
  if (!matrix || !matrix.rows.length || !matrix.names.length) {
    drawEmpty(svg, input);
    return;
  }
  const names = matrix.names.slice(0, 12);
  const rows = matrix.rows.slice(0, 40);
  const values = rows.flatMap((row) => row.slice(0, names.length));
  const span = extent(values) ?? { min: 0, max: 1 };
  const cellW = PLOT_W / names.length;
  const cellH = PLOT_H / rows.length;
  drawTitle(svg, input.title);

  rows.forEach((row, rowIndex) => {
    row.slice(0, names.length).forEach((value, columnIndex) => {
      const t = span.max === span.min ? 0.5 : (value - span.min) / (span.max - span.min);
      svg.push(
        `<rect x="${num(PLOT.left + columnIndex * cellW)}" y="${num(PLOT.top + rowIndex * cellH)}" width="${num(cellW - 1)}" height="${num(Math.max(1, cellH - 1))}" fill="${samplePalette(paletteById('viridis'), t)}"/>`
      );
    });
  });
  names.forEach((name, columnIndex) => {
    svg.push(
      `<text x="${num(PLOT.left + (columnIndex + 0.5) * cellW)}" y="${PLOT.top + PLOT_H + 16}" text-anchor="end" font-family="${FONT}" font-size="9.5" fill="${AXIS}" transform="rotate(-30 ${num(PLOT.left + (columnIndex + 0.5) * cellW)} ${PLOT.top + PLOT_H + 16})">${esc(truncate(name, 12))}</text>`
    );
  });
  svg.text(PLOT.left - 8, PLOT.top + 4, '1', 9.5, 'end', AXIS);
  svg.text(PLOT.left - 8, PLOT.top + PLOT_H, String(rows.length), 9.5, 'end', AXIS);
}

function divergingColor(t: number): string {
  const clamped = clamp(t, 0, 1) * (DIVERGING.length - 1);
  const index = Math.min(DIVERGING.length - 2, Math.floor(clamped));
  return DIVERGING[Math.round(index + (clamped - index > 0.5 ? 1 : 0))];
}

function renderCorrelation(input: ChartInput, svg: Svg): void {
  const matrix = input.matrixCorrelation;
  const names = input.matrix?.names ?? [];
  if (!matrix || !matrix.length || !names.length) {
    drawEmpty(svg, input);
    return;
  }
  const n = Math.min(matrix.length, 12, names.length);
  const cellW = PLOT_W / n;
  const cellH = PLOT_H / n;
  drawTitle(svg, input.title);

  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      const value = matrix[i]?.[j] ?? null;
      const fill = value === null ? '#f0f0f0' : divergingColor((value + 1) / 2);
      const x = PLOT.left + j * cellW;
      const y = PLOT.top + i * cellH;
      svg.push(`<rect x="${num(x)}" y="${num(y)}" width="${num(cellW - 1)}" height="${num(cellH - 1)}" fill="${fill}" stroke="#ffffff" stroke-width="0.6"/>`);
      if (value !== null && n <= 8) {
        svg.text(x + cellW / 2, y + cellH / 2 + 3, value.toFixed(2), 9.5, 'middle', Math.abs(value) > 0.6 ? '#ffffff' : TEXT);
      }
    }
    svg.text(PLOT.left - 6, PLOT.top + (i + 0.5) * cellH + 3, truncate(names[i], 10), 9.5, 'end', AXIS);
    svg.push(
      `<text x="${num(PLOT.left + (i + 0.5) * cellW)}" y="${PLOT.top + PLOT_H + 18}" text-anchor="end" font-family="${FONT}" font-size="9.5" fill="${AXIS}" transform="rotate(-30 ${num(PLOT.left + (i + 0.5) * cellW)} ${PLOT.top + PLOT_H + 18})">${esc(truncate(names[i], 10))}</text>`
    );
  }
}

function renderPie(input: ChartInput, svg: Svg, donut: boolean): void {
  const parts = input.summaries.filter((summary) => summary.n > 0);
  if (!parts.length) {
    drawEmpty(svg, input);
    return;
  }
  const total = parts.reduce((sum, part) => sum + part.n, 0);
  const cx = PLOT.left + PLOT_W / 2;
  const cy = PLOT.top + PLOT_H / 2;
  const radius = Math.min(PLOT_W, PLOT_H) * 0.38;
  let angle = -Math.PI / 2;

  parts.forEach((part, index) => {
    const slice = (part.n / total) * Math.PI * 2;
    const color = colorFor(input, part.name, index, parts.length);
    const x1 = cx + radius * Math.cos(angle);
    const y1 = cy + radius * Math.sin(angle);
    const x2 = cx + radius * Math.cos(angle + slice);
    const y2 = cy + radius * Math.sin(angle + slice);
    const large = slice > Math.PI ? 1 : 0;
    const path = donut
      ? `M${num(x1)},${num(y1)} A${num(radius)},${num(radius)} 0 ${large} 1 ${num(x2)},${num(y2)} L${num(cx + radius * 0.55 * Math.cos(angle + slice))},${num(cy + radius * 0.55 * Math.sin(angle + slice))} A${num(radius * 0.55)},${num(radius * 0.55)} 0 ${large} 0 ${num(cx + radius * 0.55 * Math.cos(angle))},${num(cy + radius * 0.55 * Math.sin(angle))} Z`
      : `M${num(cx)},${num(cy)} L${num(x1)},${num(y1)} A${num(radius)},${num(radius)} 0 ${large} 1 ${num(x2)},${num(y2)} Z`;
    svg.push(`<path d="${path}" fill="${color}" fill-opacity="0.88" stroke="#ffffff" stroke-width="1.2"/>`);
    angle += slice;
  });
  const legendNames = parts.map((part) => `${part.name} (${part.n})`);
  const legendColors = parts.map((part, index) => colorFor(input, part.name, index, parts.length));
  drawLegend(svg, legendNames, legendColors, input);
}

function renderSurvival(input: ChartInput, svg: Svg): void {
  const survival = input.survival;
  if (!survival || !survival.groups.length) {
    drawEmpty(svg, input);
    return;
  }
  const times = survival.groups.flatMap((group) => group.steps.map((step) => step.time));
  const xSpan = extent(times) ?? { min: 0, max: 1 };
  const xScale = niceScale(0, xSpan.max);
  const yScale = niceScale(0, 1, 5);
  drawNumericFrame(svg, input, xScale, yScale);
  const xFor = (value: number) => PLOT.left + ((value - xScale.min) / (xScale.max - xScale.min || 1)) * PLOT_W;
  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;

  survival.groups.forEach((group, index) => {
    const color = colorFor(input, group.name, index, survival.groups.length);
    let path = `M${num(xFor(0))},${num(yFor(1))}`;
    let previous = 1;
    for (const step of group.steps) {
      path += ` L${num(xFor(step.time))},${num(yFor(previous))} L${num(xFor(step.time))},${num(yFor(step.survival))}`;
      previous = step.survival;
    }
    svg.push(`<path d="${path}" fill="none" stroke="${color}" stroke-width="1.8"/>`);
    for (const time of group.censored) {
      const y = group.steps.filter((step) => step.time <= time).reduce((value, step) => step.survival, 1);
      svg.push(`<line x1="${num(xFor(time))}" y1="${num(yFor(y) - 4)}" x2="${num(xFor(time))}" y2="${num(yFor(y) + 4)}" stroke="${color}" stroke-width="1.2"/>`);
    }
  });
  const test = survival.tests[0];
  if (test) {
    svg.text(PLOT.left + PLOT_W - 8, PLOT.top + PLOT_H - 10, `${test.kind}: p = ${test.p < 0.001 ? '<0.001' : test.p.toFixed(3)}`, 10.5, 'end', AXIS);
  }
  if (input.showLegend !== false) drawLegend(svg, survival.groups.map((group) => group.name), survival.groups.map((group, index) => colorFor(input, group.name, index, survival.groups.length)), input);
}

function renderRoc(input: ChartInput, svg: Svg): void {
  const curves = input.roc ?? [];
  if (!curves.length) {
    drawEmpty(svg, input);
    return;
  }
  const xScale = niceScale(0, 1, 5);
  const yScale = niceScale(0, 1, 5);
  drawNumericFrame(svg, input, xScale, yScale);
  const xFor = (value: number) => PLOT.left + ((value - xScale.min) / (xScale.max - xScale.min || 1)) * PLOT_W;
  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;

  svg.push(`<line x1="${num(xFor(0))}" y1="${num(yFor(0))}" x2="${num(xFor(1))}" y2="${num(yFor(1))}" stroke="${GRID}" stroke-width="1.2" stroke-dasharray="5 4"/>`);
  curves.forEach((curve, index) => {
    const color = colorFor(input, curve.name, index, curves.length);
    const path = curve.points
      .map((point, position) => `${position === 0 ? 'M' : 'L'}${num(xFor(point.fpr))},${num(yFor(point.tpr))}`)
      .join(' ');
    if (path) svg.push(`<path d="${path}" fill="none" stroke="${color}" stroke-width="2"/>`);
  });
  const legendNames = curves.map((curve) => `${curve.name} AUC ${curve.auc.toFixed(2)}`);
  if (curves.length === 1) {
    const curve = curves[0];
    svg.text(
      PLOT.left + PLOT_W - 6,
      PLOT.top + PLOT_H - 8,
      `${curve.name} AUC ${curve.auc.toFixed(2)} (95% CI ${curve.ciLow.toFixed(2)}–${curve.ciHigh.toFixed(2)})`,
      10.5,
      'end',
      colorFor(input, curve.name, 0, 1)
    );
  } else if (input.showLegend !== false) {
    drawLegend(svg, legendNames, curves.map((curve, index) => colorFor(input, curve.name, index, curves.length)), input);
  }
}

function renderBlandAltman(input: ChartInput, svg: Svg): void {
  const bland = input.bland;
  if (!bland || !bland.points.length) {
    drawEmpty(svg, input);
    return;
  }
  const means = bland.points.map((point) => point.mean);
  const diffs = bland.points.map((point) => point.diff);
  const xSpan = extent(means) ?? { min: 0, max: 1 };
  const ySpan = extent([...diffs, bland.lower, bland.upper, bland.bias]) ?? { min: -1, max: 1 };
  const xScale = niceScale(xSpan.min, xSpan.max);
  const yScale = niceScale(ySpan.min, ySpan.max);
  drawNumericFrame(svg, input, xScale, yScale);
  const xFor = (value: number) => PLOT.left + ((value - xScale.min) / (xScale.max - xScale.min || 1)) * PLOT_W;
  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;

  const lines: [number, string, string][] = [
    [bland.bias, TEXT, ''],
    [bland.lower, '#c0392b', '4 3'],
    [bland.upper, '#c0392b', '4 3']
  ];
  for (const [value, color, dash] of lines) {
    svg.push(
      `<line x1="${PLOT.left}" y1="${num(yFor(value))}" x2="${PLOT.left + PLOT_W}" y2="${num(yFor(value))}" stroke="${color}" stroke-width="1.2"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`
    );
    svg.text(PLOT.left + PLOT_W - 6, yFor(value) - 4, value.toFixed(2), 9.5, 'end', color);
  }
  bland.points.forEach((point) => {
    svg.push(`<circle cx="${num(xFor(point.mean))}" cy="${num(yFor(point.diff))}" r="2.8" fill="${colorFor(input, 'points', 0)}" fill-opacity="0.7"/>`);
  });
}

function renderDoseResponse(input: ChartInput, svg: Svg): void {
  const series = input.series ?? [];
  if (!series.length) {
    drawEmpty(svg, input);
    return;
  }
  const fits = input.nonlinear?.fits ?? [];
  const xs = series.flatMap((entry) => entry.points.map((point) => point.x));
  const ys = series.flatMap((entry) => entry.points.map((point) => point.y));
  const xSpan = extent(xs) ?? { min: 0, max: 1 };
  const ySpan = extent(ys) ?? { min: 0, max: 1 };
  const xScale = niceScale(xSpan.min, xSpan.max);
  const yScale = niceScale(ySpan.min, ySpan.max);
  drawNumericFrame(svg, input, xScale, yScale);
  const xFor = (value: number) => PLOT.left + ((value - xScale.min) / (xScale.max - xScale.min || 1)) * PLOT_W;
  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;

  series.forEach((entry, index) => {
    const color = colorFor(input, entry.name, index, series.length);
    entry.points.forEach((point) => {
      svg.push(`<circle cx="${num(xFor(point.x))}" cy="${num(yFor(point.y))}" r="3" fill="${color}" fill-opacity="0.75"/>`);
    });
    const fit = fits.find((candidate) => candidate.name === entry.name);
    if (fit && fit.curve.length) {
      const path = fit.curve
        .map((point, position) => `${position === 0 ? 'M' : 'L'}${num(xFor(point.x))},${num(yFor(point.y))}`)
        .join(' ');
      svg.push(`<path d="${path}" fill="none" stroke="${color}" stroke-width="1.8"/>`);
      if (fit.ed50 !== null) {
        svg.push(`<line x1="${num(xFor(fit.ed50))}" y1="${PLOT.top}" x2="${num(xFor(fit.ed50))}" y2="${PLOT.top + PLOT_H}" stroke="${color}" stroke-width="1" stroke-dasharray="3 4"/>`);
        svg.text(xFor(fit.ed50) + 4, PLOT.top + 12, `ED50 ${fit.ed50.toPrecision(3)}`, 9.5, 'start', color);
      }
    }
  });
  if (input.showLegend !== false) drawLegend(svg, series.map((entry) => entry.name), series.map((entry, index) => colorFor(input, entry.name, index, series.length)), input);
}

function renderPcaBiplot(input: ChartInput, svg: Svg): void {
  const pca = input.pca;
  if (!pca || !pca.scores.length) {
    drawEmpty(svg, input);
    return;
  }
  const xs = pca.scores.map((score) => score[0] ?? 0);
  const ys = pca.scores.map((score) => score[1] ?? 0);
  const xSpan = extent(xs) ?? { min: -1, max: 1 };
  const ySpan = extent(ys) ?? { min: -1, max: 1 };
  const xScale = niceScale(xSpan.min, xSpan.max);
  const yScale = niceScale(ySpan.min, ySpan.max);
  drawNumericFrame(svg, input, xScale, yScale);
  const xFor = (value: number) => PLOT.left + ((value - xScale.min) / (xScale.max - xScale.min || 1)) * PLOT_W;
  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;

  const cx = xFor(0);
  const cy = yFor(0);
  svg.push(`<line x1="${num(PLOT.left)}" y1="${num(cy)}" x2="${num(PLOT.left + PLOT_W)}" y2="${num(cy)}" stroke="${GRID}" stroke-width="1"/>`);
  svg.push(`<line x1="${num(cx)}" y1="${PLOT.top}" x2="${num(cx)}" y2="${PLOT.top + PLOT_H}" stroke="${GRID}" stroke-width="1"/>`);

  pca.scores.forEach((score) => {
    svg.push(`<circle cx="${num(xFor(score[0] ?? 0))}" cy="${num(yFor(score[1] ?? 0))}" r="2.6" fill="${colorFor(input, 'scores', 0)}" fill-opacity="0.6"/>`);
  });

  const maxScore = Math.max(1e-9, ...xs.map(Math.abs), ...ys.map(Math.abs));
  const maxLoading = Math.max(1e-9, ...pca.loadings.flatMap((row) => [Math.abs(row[0] ?? 0), Math.abs(row[1] ?? 0)]));
  const scale = (Math.min(PLOT_W, PLOT_H) * 0.4) / Math.max(maxScore, maxLoading * maxScore);
  pca.names.slice(0, 12).forEach((name, index) => {
    const lx = pca.loadings[index]?.[0] ?? 0;
    const ly = pca.loadings[index]?.[1] ?? 0;
    const x = cx + lx * scale * maxScore;
    const y = cy - ly * scale * maxScore;
    svg.push(`<line x1="${num(cx)}" y1="${num(cy)}" x2="${num(x)}" y2="${num(y)}" stroke="${AXIS}" stroke-width="1"/>`);
    svg.text(x + 3, y - 3, truncate(name, 12), 9.5, 'start', AXIS);
  });
  const first = pca.explained[0] ? `${(pca.explained[0] * 100).toFixed(1)}%` : '';
  const second = pca.explained[1] ? `${(pca.explained[1] * 100).toFixed(1)}%` : '';
  svg.text(PLOT.left + PLOT_W / 2, CHART_HEIGHT - 6, `PC1 ${first} · PC2 ${second}`, 10.5, 'middle', AXIS);
}

function renderPcaScree(input: ChartInput, svg: Svg): void {
  const pca = input.pca;
  if (!pca || !pca.explained.length) {
    drawEmpty(svg, input);
    return;
  }
  const maxValue = Math.max(1, ...pca.explained);
  const categories = pca.explained.map((_, index) => `PC${index + 1}`);
  const { band, center, xScale } = categoryAxis(categories.length);
  const yScale = niceScale(0, maxValue * 1.05, 5);
  drawFrame(svg, xScale, yScale, 'Component', 'Variance explained', { showGrid: input.showGrid });
  drawCategoryLabels(svg, categories, center);

  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;
  const barWidth = Math.min(70, band * 0.5);
  pca.explained.forEach((value, index) => {
    const color = colorFor(input, categories[index], index, categories.length);
    svg.push(
      `<rect x="${num(center(index) - barWidth / 2)}" y="${num(yFor(value))}" width="${num(barWidth)}" height="${num(yFor(0) - yFor(value))}" fill="${color}" fill-opacity="0.8" stroke="${color}" stroke-width="1"/>`
    );
    if (input.showValues) svg.text(center(index), yFor(value) - 5, `${(value * 100).toFixed(1)}%`, 9.5, 'middle', AXIS);
  });

  const cumulativePath = pca.cumulative
    .map((value, index) => `${index === 0 ? 'M' : 'L'}${num(center(index))},${num(yFor(value))}`)
    .join(' ');
  if (cumulativePath) {
    svg.push(`<path d="${cumulativePath}" fill="none" stroke="${TEXT}" stroke-width="1.4" stroke-dasharray="5 3"/>`);
  }
}

function renderDendrogram(input: ChartInput, svg: Svg): void {
  const cluster = input.clusters;
  const steps = cluster?.dendrogram ?? [];
  const leaves = steps.length + 1;
  if (!steps.length) {
    drawEmpty(svg, input);
    return;
  }
  const maxDistance = Math.max(...steps.map((step) => step.distance), 1e-9);
  const xForLeaf = (leaf: number) => PLOT.left + ((leaf + 0.5) / leaves) * PLOT_W;
  const yFor = (distance: number) => PLOT.top + PLOT_H - (distance / maxDistance) * PLOT_H;

  const positions = new Map<number, { x: number; y: number }>();
  for (let leaf = 0; leaf < leaves; leaf += 1) {
    positions.set(leaf, { x: xForLeaf(leaf), y: PLOT.top + PLOT_H });
  }
  const color = colorFor(input, cluster?.names[0] ?? 'cluster', 0);
  steps.forEach((step, index) => {
    const left = positions.get(step.a) ?? { x: xForLeaf(index), y: PLOT.top + PLOT_H };
    const right = positions.get(step.b) ?? { x: xForLeaf(index + 1), y: PLOT.top + PLOT_H };
    const y = yFor(step.distance);
    svg.push(`<path d="M${num(left.x)},${num(left.y)} L${num(left.x)},${num(y)} L${num(right.x)},${num(y)} L${num(right.x)},${num(right.y)}" fill="none" stroke="${color}" stroke-width="1.3"/>`);
    positions.set(leaves + index, { x: (left.x + right.x) / 2, y });
  });
  svg.text(PLOT.left - 8, PLOT.top + 4, maxDistance.toPrecision(3), 9.5, 'end', AXIS);
  svg.text(PLOT.left - 8, PLOT.top + PLOT_H, '0', 9.5, 'end', AXIS);
  if (cluster?.silhouette !== null && cluster?.silhouette !== undefined) {
    svg.text(PLOT.left + PLOT_W - 8, PLOT.top + 12, `silhouette ${cluster.silhouette.toFixed(3)}`, 10.5, 'end', AXIS);
  }
}

function renderQq(input: ChartInput, svg: Svg): void {
  const points = input.qq ?? [];
  if (points.length < 2) {
    drawEmpty(svg, input);
    return;
  }
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const xScale = niceScale(Math.min(...xs), Math.max(...xs));
  const yScale = niceScale(Math.min(...ys), Math.max(...ys));
  drawNumericFrame(svg, input, xScale, yScale);
  const xFor = (value: number) => PLOT.left + ((value - xScale.min) / (xScale.max - xScale.min || 1)) * PLOT_W;
  const yFor = (value: number) => PLOT.top + PLOT_H - ((value - yScale.min) / (yScale.max - yScale.min || 1)) * PLOT_H;

  const mean = ys.reduce((sum, value) => sum + value, 0) / ys.length;
  const sd = Math.sqrt(ys.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, ys.length - 1));
  const lineStart = { x: xScale.min, y: mean + sd * xScale.min };
  const lineEnd = { x: xScale.max, y: mean + sd * xScale.max };
  svg.push(
    `<line x1="${num(xFor(lineStart.x))}" y1="${num(yFor(lineStart.y))}" x2="${num(xFor(lineEnd.x))}" y2="${num(yFor(lineEnd.y))}" stroke="${GRID}" stroke-width="1.4" stroke-dasharray="5 4"/>`
  );
  const color = colorFor(input, 'qq', 0);
  points.forEach((point) => {
    svg.push(`<circle cx="${num(xFor(point.x))}" cy="${num(yFor(point.y))}" r="${num(input.pointSize ?? 2.8)}" fill="${color}" fill-opacity="0.7"/>`);
  });
}

function drawEmpty(svg: Svg, input: ChartInput): void {
  drawTitle(svg, input.title);
  svg.push(
    `<rect x="${PLOT.left}" y="${PLOT.top}" width="${PLOT_W}" height="${PLOT_H}" fill="none" stroke="${GRID}" stroke-width="1"/>`
  );
}

/** Render one chart. Never throws for empty data; callers show their own hint. */
export function renderDataChart(input: ChartInput): ChartDoc {
  const svg = new Svg();
  drawTitle(svg, input.title);
  switch (input.kind) {
    case 'bar':
      renderBar(input, svg);
      break;
    case 'groupedBar':
      renderDesignBars(input, svg, false);
      break;
    case 'stackedBar':
      renderDesignBars(input, svg, true);
      break;
    case 'box':
      renderBox(input, svg);
      break;
    case 'violin':
      renderViolin(input, svg, false);
      break;
    case 'raincloud':
      renderViolin(input, svg, true);
      break;
    case 'strip':
      renderStrip(input, svg);
      break;
    case 'dot':
      renderDot(input, svg);
      break;
    case 'scatter':
      renderScatter(input, svg, false);
      break;
    case 'bubble':
      renderScatter(input, svg, true);
      break;
    case 'line':
      renderSeriesLine(input, svg, false);
      break;
    case 'area':
      renderSeriesLine(input, svg, true);
      break;
    case 'histogram':
      renderHistogram(input, svg);
      break;
    case 'ecdf':
      renderEcdf(input, svg);
      break;
    case 'heatmap':
      renderHeatmap(input, svg);
      break;
    case 'correlation':
      renderCorrelation(input, svg);
      break;
    case 'pie':
      renderPie(input, svg, false);
      break;
    case 'donut':
      renderPie(input, svg, true);
      break;
    case 'survival':
      renderSurvival(input, svg);
      break;
    case 'roc':
      renderRoc(input, svg);
      break;
    case 'blandAltman':
      renderBlandAltman(input, svg);
      break;
    case 'doseResponse':
      renderDoseResponse(input, svg);
      break;
    case 'pcaBiplot':
      renderPcaBiplot(input, svg);
      break;
    case 'pcaScree':
      renderPcaScree(input, svg);
      break;
    case 'dendrogram':
      renderDendrogram(input, svg);
      break;
    case 'qq':
      renderQq(input, svg);
      break;
    default:
      renderScatter(input, svg);
      break;
  }
  return { svg: svg.build(), width: CHART_WIDTH, height: CHART_HEIGHT };
}

/** One-line description used for project summaries and the hub preview. */
export function chartSummaryText(input: ChartInput): string {
  const kind = input.kind;
  if (kind === 'scatter' || kind === 'bubble' || kind === 'doseResponse') {
    const points = (input.series ?? []).reduce((sum, entry) => sum + entry.points.length, 0);
    return `${points} points`;
  }
  if (kind === 'histogram') {
    const total = input.histogram?.series.reduce((sum, entry) => sum + entry.counts.reduce((a, b) => a + b, 0), 0) ?? 0;
    return `${total} values`;
  }
  if (kind === 'survival' || kind === 'roc') {
    return `${(kind === 'survival' ? input.survival?.groups.length : input.roc?.length) ?? 0} series`;
  }
  return `${input.groups.length} groups`;
}
