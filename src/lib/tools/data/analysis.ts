// One request builder shared by the main workbench and graph chart nodes, so a
// figure produced from the canvas always runs the same Rust analysis as the
// figure produced from the table.
import type { DataAnalyzeRequest, DataAnalyzeResult } from '$lib/backend/types';
import type { DataAnalysis } from './dataset';
import { indexOfColumn } from './ops';
import type { ChartInput } from './charts';
import {
  defaultAnalysis,
  defaultChart,
  defaultChartMapping,
  defaultTests,
  defaultView,
  type DataChartKind,
  type DataProject,
  type DataTable,
  type DataView,
  type GraphChartMapping,
  type GraphChartNode
} from './types';

export const MATRIX_KINDS: DataChartKind[] = ['heatmap', 'correlation', 'pcaBiplot', 'pcaScree', 'dendrogram'];

export function xLabelFor(project: DataProject): string {
  const { view, table } = project;
  if (view.xColumn >= 0) return table.headers[view.xColumn] ?? '';
  if (view.groupColumn >= 0) return table.headers[view.groupColumn] ?? '';
  return '';
}

export function yLabelFor(project: DataProject): string {
  const { view, table } = project;
  return view.valueColumn >= 0 ? table.headers[view.valueColumn] ?? '' : '';
}

export function buildAnalyzeRequest(
  project: DataProject,
  data: DataAnalysis,
  kind: DataChartKind
): DataAnalyzeRequest {
  const groups = data.groups
    .filter((group) => group.values.length > 0)
    .map((group) => ({ name: group.name, values: group.values }));
  const series = data.series?.map((entry) => ({ name: entry.name, points: entry.points })) ?? [];
  const curveSeries = series.length
    ? series
    : groups.map((group, index) => ({
        name: group.name,
        points: group.values.map((value, position) => ({ x: position + 1, y: value, index }))
      }));
  return {
    groups,
    wantViolin: kind === 'violin' || kind === 'raincloud',
    wantQq: kind === 'qq',
    paired: data.paired
      ? {
          aName: data.paired.a.name,
          a: data.paired.a.values,
          bName: data.paired.b.name,
          b: data.paired.b.values
        }
      : null,
    series,
    alpha: project.tests.alpha,
    correction: project.tests.correction,
    histogramBins: kind === 'histogram' ? project.chart.bins : 0,
    wantHistogram: kind === 'histogram',
    design: data.design
      ? {
          kind: project.analysis.design === 'none' ? 'twoWay' : project.analysis.design,
          observations: data.design,
          interaction: project.analysis.interaction
        }
      : null,
    survival: data.survival
      ? {
          observations: data.survival,
          covariateNames: project.analysis.covariateColumns.map(
            (index) => project.table.headers[index]?.trim() || `x${index + 1}`
          )
        }
      : null,
    roc: data.roc,
    bland: data.bland,
    curve:
      kind === 'doseResponse' && curveSeries.length
        ? {
            model: project.analysis.nonlinearModel,
            series: curveSeries,
            unknowns: project.analysis.unknowns
              .split(/[\s,;]+/)
              .map((token) => Number(token))
              .filter((value) => Number.isFinite(value))
          }
        : null,
    regression: data.regression
      ? {
          mode: project.analysis.regressionMode,
          yName: data.regression.yName,
          y: data.regression.y,
          names: data.regression.names,
          predictors: data.regression.predictors
        }
      : null,
    // The matrix is the largest payload; only charts that read it ask for it.
    matrix:
      data.matrix && MATRIX_KINDS.includes(kind)
        ? { ...data.matrix, clusters: project.analysis.clusters }
        : null,
    settings: {
      exact: project.tests.exact,
      permutations: project.tests.permutations,
      bayes: project.tests.bayes,
      posthoc: project.tests.posthoc,
      control: project.tests.controlGroup
    }
  };
}

export function buildChartInput(
  project: DataProject,
  data: DataAnalysis,
  result: DataAnalyzeResult | null,
  kind: DataChartKind
): ChartInput {
  const groups = data.groups.filter((group) => group.values.length > 0);
  return {
    kind,
    palette: project.chart.palette,
    colorOverrides: project.chart.colorOverrides,
    seriesStyles: project.chart.seriesStyles,
    legendPosition: project.chart.legendPosition,
    groups: groups.map((group) => ({ name: group.name, values: group.values })),
    summaries: result?.groups ?? [],
    series: data.series?.map((series) => ({ name: series.name, points: series.points })) ?? null,
    regression: result?.regression ?? null,
    band: result?.band ?? [],
    histogram: result?.histogram ?? null,
    violin: result?.violin ?? null,
    qq: result?.qq ?? null,
    survival: result?.survival ?? null,
    roc: result?.roc ?? null,
    bland: result?.bland ?? null,
    nonlinear: result?.nonlinear ?? null,
    pca: result?.pca ?? null,
    clusters: result?.clusters ?? null,
    annotations: result?.annotations ?? [],
    matrix: data.matrix,
    matrixCorrelation: result?.matrixCorrelation ?? null,
    designMatrix: result?.designMatrix ?? null,
    error: project.chart.error,
    showPoints: project.chart.showPoints,
    showFit: project.chart.showFit,
    showCiBand: project.chart.showCiBand,
    showLegend: project.chart.showLegend,
    showGrid: project.chart.showGrid,
    showValues: project.chart.showValues,
    bins: project.chart.bins,
    pointSize: project.chart.pointSize,
    jitter: project.chart.jitter,
    brackets: project.chart.brackets,
    bracketStyle: project.chart.bracketStyle,
    showNs: project.chart.showNs,
    title: project.chart.title || project.title,
    xLabel: project.chart.xLabel || xLabelFor(project),
    yLabel: project.chart.yLabel || yLabelFor(project)
  };
}

/** Convert a graph chart node's name mapping into indices for `headers`. */
export function viewFromMapping(mapping: GraphChartMapping, headers: string[]): DataView {
  const view = defaultView();
  view.mode = mapping.mode;
  view.valueColumn = indexOfColumn(headers, mapping.valueColumn);
  view.groupColumn = indexOfColumn(headers, mapping.groupColumn);
  view.xColumn = indexOfColumn(headers, mapping.xColumn);
  view.selectedColumns = mapping.selectedColumns
    .map((name) => indexOfColumn(headers, name))
    .filter((index) => index >= 0);
  view.pairedA = indexOfColumn(headers, mapping.pairedA);
  view.pairedB = indexOfColumn(headers, mapping.pairedB);
  view.factorBColumn = indexOfColumn(headers, mapping.factorBColumn);
  view.subjectColumn = indexOfColumn(headers, mapping.subjectColumn);
  view.timeColumn = indexOfColumn(headers, mapping.timeColumn);
  view.eventColumn = indexOfColumn(headers, mapping.eventColumn);
  view.classColumn = indexOfColumn(headers, mapping.classColumn);
  view.truthColumn = indexOfColumn(headers, mapping.truthColumn);
  view.predictorColumns = mapping.predictorColumns
    .map((name) => indexOfColumn(headers, name))
    .filter((index) => index >= 0);
  return view;
}

/**
 * A synthetic project for one node: the node's table plus its own mapping,
 * chart and test settings. Statistics always recompute from the node table.
 */
export function projectForTable(table: DataTable, node: GraphChartNode): DataProject {
  const view = viewFromMapping(node.config.mapping, table.headers);
  return {
    format: 'SPICE_DATA',
    version: 3,
    title: node.config.chart.title || node.title,
    caption: '',
    source: { name: node.title, delimiter: ',', importedAt: '' },
    table,
    view,
    chart: node.config.chart,
    tests: node.config.tests,
    analysis: {
      ...defaultAnalysis(),
      design: node.config.design,
      nonlinearModel: node.config.nonlinearModel,
      unknowns: node.config.unknowns,
      regressionMode: node.config.regressionMode,
      clusters: node.config.clusters,
      interaction: node.config.interaction,
      covariateColumns: node.config.covariates
        .map((name) => indexOfColumn(table.headers, name))
        .filter((index) => index >= 0)
    },
    graph: { version: 1, nodes: [], edges: [] },
    audit: [],
    revisions: [],
    savedAt: ''
  };
}

/** Default node chart settings, exported so the inspector can reset a node. */
export function defaultChartNodeConfig(): GraphChartNode['config'] {
  return {
    chart: defaultChart(),
    mapping: defaultChartMapping(),
    tests: defaultTests(),
    design: 'none',
    nonlinearModel: '4pl',
    unknowns: '',
    regressionMode: 'linear',
    clusters: 3,
    covariates: [],
    interaction: true
  };
}