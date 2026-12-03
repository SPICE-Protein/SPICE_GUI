<script lang="ts">
  // Data Studio: one table, a mapping, statistics from the Rust backend and a
  // set of print-ready charts. The table is the only source of truth; every
  // number on screen is recomputed from it.
  import { onMount } from 'svelte';
  import { m } from './i18n';
  import { backend } from '$lib/backend/api';
  import type { DataAnalyzeRequest, DataAnalyzeResult } from '$lib/backend/types';
  import { pushToast } from '$lib/ui/toast.svelte.ts';
  import { projectStore } from '$lib/project/store.svelte.ts';
  import ToolProjectBar from '$lib/tools/shared/ToolProjectBar.svelte';
  import {
    ensureProjectLoaded,
    finishToolCapture,
    takeToolHandoff
  } from '$lib/tools/shared/projectBridge';
  import { svgToPng } from '$lib/tools/shared/svgRaster';
  import { bytesToDataUrl } from '$lib/tools/shared/canvas';
  import { sendImageToFigure } from '$lib/tools/shared/figureBridge';
  import { svgPreview } from '$lib/tools/shared/preview';
  import {
    isUsableTable,
    isWorkbookName,
    parseDataText,
    parseWorkbook,
    type ParsedData,
    type WorkbookSheet
  } from './parse';
  import { autoView, inferColumns, isMissingCell, parseNumberCell } from './infer';
  import { analyzeProject, groupLabels, type DataAnalysis } from './dataset';
  import { loadDataSnapshot, saveDataSnapshot } from './storage';
  import {
    appendRevision,
    diffProject,
    makeRevision,
    restoreRevision,
    type RevisionDiffRow
  } from './revisions';
  import {
    buildBatchDescriptivesCsv,
    buildBatchTestsCsv,
    buildProjectJson,
    buildStatsCsv,
    fileBase,
    type BatchTable
  } from './export';
  import { CHART_HEIGHT, CHART_WIDTH, renderDataChart } from './charts';
  import { buildAnalyzeRequest, buildChartInput, xLabelFor, yLabelFor } from './analysis';
  import { PALETTES } from './palettes';
  import { dataDocName } from './projectDoc';
  import GraphCanvas from './GraphCanvas.svelte';
  import GraphInspector from './GraphInspector.svelte';
  import { DATA_FILE_EXTENSION, dataFileName, encodeDataFile, readDataFile } from './container';
  import { createNode, incomingEdges, nextNodeId, normalizeConnection, starterGraph } from './graph';
  import { createGraphCache, executeGraph, type GraphContext, type GraphOutput } from './graphRun';
  import { runTableScript } from './tableScript';
  import { DOCUMENT_OPEN_EVENT, takePendingDocument } from '$lib/tools/shared/pendingDocument';
  import {
    defaultDataProject,
    normalizeDataProject,
    pushAudit,
    type DataBracketMode,
    type DataBracketStyle,
    type DataChartKind,
    type DataErrorBar,
    type DataGraph,
    type DataGraphNode,
    type DataGraphNodeKind,
    type DataLegendPosition,
    type DataMarker,
    type DataSeriesStyle,
    type DataMode,
    type DataProject,
    type DataRevision,
    type DataTable,
    type DataView
  } from './types';
  import { CALIBRATION_EXAMPLE, GROUPED_EXAMPLE } from './example';

  // --------------------------------------------------------------- state

  let project = $state<DataProject>(defaultDataProject());
  let pasteText = $state('');
  let hydrated = $state(false);
  let handoffLoading = $state(false);
  let saveFailed = $state(false);
  let autosaveAt = $state('');
  let activeTab = $state<'chart' | 'stats' | 'table' | 'graph'>('chart');
  let busy = $state(false);
  let analysis = $state<DataAnalyzeResult | null>(null);
  let analysisError = $state<string | null>(null);
  let analyzing = $state(false);
  let requestSeq = 0;
  let workbookSheets = $state<WorkbookSheet[] | null>(null);
  let workbookName = $state('');
  interface BatchEntry {
    name: string;
    parsed: ParsedData;
  }
  let batchEntries = $state<BatchEntry[] | null>(null);
  let batchProgress = $state('');
  let revisionNote = $state('');
  let revisionDiff = $state<{ id: string; rows: RevisionDiffRow[] } | null>(null);
  let graphOutputs = $state<Map<string, GraphOutput>>(new Map());
  let graphErrors = $state<Map<string, string>>(new Map());
  let graphSelected = $state<string | null>(null);
  let graphRunning = $state(false);
  let graphAddKind = $state<DataGraphNodeKind>('filter');
  let graphCached = $state(0);
  let graphSeq = 0;
  const graphCache = createGraphCache();

  const analysisData = $derived(analyzeProject(project));
  const chartGroups = $derived(analysisData.groups.filter((group) => group.values.length > 0));
  const numericColumns = $derived(analysisData.columns.filter((column) => column.numeric > 0));
  const labels = $derived(groupLabels(project));
  const hasTable = $derived(project.table.headers.length > 0 && project.table.rows.length > 0);
  const hasChart = $derived.by(() => {
    const kind = project.chart.kind;
    if (kind === 'histogram') return (analysis?.histogram?.series.length ?? 0) > 0;
    if (kind === 'heatmap' || kind === 'correlation') return (analysisData.matrix?.rows.length ?? 0) > 0;
    if (kind === 'survival') return Boolean(analysis?.survival);
    if (kind === 'roc') return (analysis?.roc?.length ?? 0) > 0;
    if (kind === 'blandAltman') return Boolean(analysis?.bland);
    if (kind === 'doseResponse') return Boolean(analysis?.nonlinear);
    if (kind === 'pcaBiplot' || kind === 'pcaScree') return Boolean(analysis?.pca);
    if (kind === 'dendrogram') return Boolean(analysis?.clusters);
    if (kind === 'qq') return (analysis?.qq?.length ?? 0) > 1;
    return chartGroups.length > 0 || (analysisData.series?.length ?? 0) > 0;
  });
  const previewRows = $derived(project.table.rows.slice(0, 200));

  const chartDoc = $derived(renderDataChart(buildChartInput(project, analysisData, analysis, project.chart.kind)));

  const selectedNode = $derived(
    project.graph.nodes.find((node) => node.id === graphSelected) ?? null
  );
  /** Columns the selected node sees, taken from the upstream node's output. */
  const selectedHeaders = $derived.by(() => {
    const node = selectedNode;
    if (!node || node.kind === 'source') return project.table.headers;
    const upstream = incomingEdges(project.graph, node.id)
      .map((edge) => graphOutputs.get(edge.source))
      .find((output) => output?.kind === 'table');
    return upstream?.kind === 'table' ? upstream.table.headers : project.table.headers;
  });
  const selectedFigure = $derived.by(() => {
    const node = selectedNode;
    if (!node) return null;
    const output = graphOutputs.get(node.id);
    return output?.kind === 'figure' ? output : null;
  });

  // ------------------------------------------------------------ lifecycle

  onMount(() => {
    handoffLoading = true;
    ensureProjectLoaded();
    const handoff = takeToolHandoff('data');
    let opened = false;

    if (handoff?.type === 'open') {
      const payload = normalizeDataProject(handoff.payload);
      if (payload) {
        project = payload;
        opened = true;
      } else {
        pushToast('error', m.toolsDataTitle(), m.dataProjectInvalid());
      }
    }

    if (!opened) {
      const snapshot = loadDataSnapshot();
      if (snapshot && (snapshot.table.rows.length || snapshot.title)) project = snapshot;
    }
    seedGraphForTable();

    hydrated = true;
    handoffLoading = false;
    if (handoff?.type === 'capture') void captureToProject();

    // A double-clicked .spicedata file arrives through the root layout, which
    // queues it and dispatches this event once Data Studio is showing.
    const consumePending = () => {
      const path = takePendingDocument('data');
      if (path) void openDataPath(path);
    };
    window.addEventListener(DOCUMENT_OPEN_EVENT, consumePending);
    const initial = takePendingDocument('data');
    if (initial) void openDataPath(initial);
    return () => window.removeEventListener(DOCUMENT_OPEN_EVENT, consumePending);
  });

  $effect(() => {
    if (!hydrated) return;
    const payload = buildPayload();
    const timer = setTimeout(() => {
      const ok = saveDataSnapshot(payload);
      saveFailed = !ok;
      if (ok) autosaveAt = new Date().toLocaleTimeString();
    }, 600);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    if (!hydrated || handoffLoading) return;
    if (projectStore.activeDocKind !== 'data') return;
    const payload = buildPayload();
    const timer = setTimeout(() => {
      if (projectStore.activeDocKind === 'data') projectStore.commitDoc('data', payload);
    }, 400);
    return () => clearTimeout(timer);
  });

  // Statistics are computed by the Rust backend. Debounced, and the latest
  // request wins so a slow answer cannot overwrite a newer mapping.
  $effect(() => {
    const data = analysisData;
    const alpha = project.tests.alpha;
    const correction = project.tests.correction;
    const kind = project.chart.kind;
    const bins = project.chart.bins;
    if (!hydrated || handoffLoading) return;
    void alpha;
    void correction;
    void kind;
    void bins;

    const request = buildAnalyzeRequest(project, data, project.chart.kind);
    const seq = ++requestSeq;
    if (!request.groups.length && !request.series?.length) {
      analysis = null;
      analysisError = null;
      return;
    }
    const timer = setTimeout(async () => {
      analyzing = true;
      const result = await backend.analyzeData(request);
      if (seq !== requestSeq) return;
      analyzing = false;
      if (result.data) {
        analysis = result.data;
        analysisError = null;
      } else {
        analysis = null;
        analysisError = result.error ?? m.dataStatsFailed();
      }
    }, 180);
    return () => clearTimeout(timer);
  });

  // The node graph runs through the same Rust commands as the workbench.
  // Every node key covers its config and its inputs, so moving a node or
  // editing an unrelated branch does not re-run anything.
  $effect(() => {
    const graph = project.graph;
    const table = project.table;
    const signature = JSON.stringify({
      nodes: graph.nodes.map((node) => [node.id, node.kind, node.title, node.config]),
      edges: graph.edges.map((edge) => [edge.source, edge.target]),
      headers: table.headers,
      rows: table.rows.length
    });
    if (!hydrated || handoffLoading) return;
    void signature;
    const seq = ++graphSeq;
    if (!graph.nodes.length) {
      graphOutputs = new Map();
      graphErrors = new Map();
      graphRunning = false;
      return;
    }
    const timer = setTimeout(async () => {
      graphRunning = true;
      const context: GraphContext = {
        root: project.table,
        analyze: (request) => backend.analyzeData(request),
        contingency: (request) => backend.analyzeContingency(request),
        runScript: runTableScript
      };
      const result = await executeGraph(project.graph, context, graphCache);
      if (seq !== graphSeq) return;
      graphOutputs = result.outputs;
      graphErrors = result.errors;
      graphCached = result.cached.size;
      graphRunning = false;
    }, 220);
    return () => clearTimeout(timer);
  });

  // -------------------------------------------------------------- helpers

  function buildPayload(): DataProject {
    return { ...(JSON.parse(JSON.stringify(project)) as DataProject), savedAt: new Date().toISOString() };
  }

  function defaultXLabel(): string {
    return xLabelFor(project);
  }

  function defaultYLabel(): string {
    return yLabelFor(project);
  }

  function fmt(value: number | null | undefined, digits = 4): string {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    if (value !== 0 && Math.abs(value) < 0.001) return value.toExponential(2);
    return value.toFixed(digits).replace(/\.?0+$/, '') || '0';
  }

  function fmtP(value: number | null | undefined): string {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    return value < 0.001 ? '< 0.001' : value.toFixed(3);
  }

  function testLabel(kind: string): string {
    switch (kind) {
      case 'welch-t':
        return m.dataTestWelch();
      case 'paired-t':
        return m.dataTestPairedT();
      case 'mann-whitney':
        return m.dataTestMannWhitney();
      case 'wilcoxon':
        return m.dataTestWilcoxon();
      case 'anova':
        return m.dataTestAnova();
      case 'kruskal-wallis':
        return m.dataTestKruskal();
      default:
        return kind;
    }
  }

  const warnings = $derived.by(() => {
    const list: string[] = [];
    const seen = new Set<string>();
    const add = (text: string) => {
      if (!text || seen.has(text)) return;
      seen.add(text);
      list.push(text);
    };
    for (const warning of analysisData.warnings) {
      switch (warning.code) {
        case 'no_numeric_columns':
          add(m.dataWarnNoNumeric());
          break;
        case 'no_values':
          add(m.dataWarnNoValues());
          break;
        case 'unpaired_columns':
          add(m.dataWarnUnpaired());
          break;
        case 'missing_dropped':
          add(m.dataWarnMissing({ count: warning.count ?? 0 }));
          break;
        default:
          break;
      }
    }
    for (const code of analysis?.warnings ?? []) {
      switch (code) {
        case 'small-n':
          add(m.dataWarnSmallN());
          break;
        case 'zero-variance':
          add(m.dataWarnZeroVariance());
          break;
        case 'rank-approximation':
          add(m.dataWarnRank());
          break;
        case 'kruskal-approximation':
          add(m.dataWarnKruskal());
          break;
        case 'no-correlation':
          add(m.dataWarnNoCorrelation());
          break;
        case 'no-groups':
          add(m.dataWarnNoValues());
          break;
        default:
          break;
      }
    }
    return list;
  });

  const summaryText = $derived(
    m.dataSummary({
      groups: chartGroups.length,
      values: chartGroups.reduce((sum, group) => sum + group.values.length, 0)
    })
  );

  // -------------------------------------------------------------- imports

  function applyTable(table: ParsedData, name: string): void {
    if (!isUsableTable(table)) {
      pushToast('warn', m.toolsDataTitle(), m.dataParseEmpty());
      return;
    }
    project.table = { headers: table.headers, rows: table.rows };
    project.source = {
      name,
      delimiter: table.delimiter,
      importedAt: new Date().toISOString()
    };
    const auto = autoView(inferColumns(project.table, table.delimiter));
    seedGraphForTable();
    project.view = auto.view;
    project.chart.kind = auto.chartKind;
    project.chart.title = '';
    project.chart.xLabel = '';
    project.chart.yLabel = '';
    pushAudit(project, 'import', `${name} · ${table.rows.length}×${table.headers.length}`);
    appendRevision(project, makeRevision(project, `import ${name}`));
    activeTab = 'chart';
    if (table.truncatedRows > 0) {
      pushToast('warn', m.toolsDataTitle(), m.dataTruncatedRows({ n: table.truncatedRows }));
    }
    if (table.truncatedColumns > 0) {
      pushToast('warn', m.toolsDataTitle(), m.dataTruncatedColumns({ n: table.truncatedColumns }));
    }
  }

  function parsePaste(): void {
    applyTable(parseDataText(pasteText), 'pasted.csv');
  }

  async function loadTextFile(text: string, name: string): Promise<void> {
    applyTable(parseDataText(text), name);
  }

  /** Every table a file contributes: one per sheet for workbooks. */
  async function collectFile(file: File): Promise<BatchEntry[]> {
    if (isWorkbookName(file.name)) {
      const sheets = await parseWorkbook(await file.arrayBuffer());
      return sheets.map((sheet) => ({
        name: `${file.name} · ${sheet.name}`,
        parsed: sheet.parsed
      }));
    }
    return [{ name: file.name, parsed: parseDataText(await file.text()) }];
  }

  async function onFileInput(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length) return;
    try {
      if (files.length > 1) {
        const entries: BatchEntry[] = [];
        for (const file of files) entries.push(...(await collectFile(file)));
        workbookSheets = null;
        batchEntries = entries;
        return;
      }
      const file = files[0];
      if (isWorkbookName(file.name)) {
        const sheets = await parseWorkbook(await file.arrayBuffer());
        if (!sheets.length) {
          pushToast('warn', m.toolsDataTitle(), m.dataSheetEmpty());
          return;
        }
        workbookName = file.name;
        if (sheets.length === 1) {
          workbookSheets = null;
          applyTable(sheets[0].parsed, `${file.name} · ${sheets[0].name}`);
        } else {
          workbookSheets = sheets;
        }
        return;
      }
      await loadTextFile(await file.text(), file.name);
    } catch (error) {
      pushToast('error', m.toolsDataTitle(), error instanceof Error ? error.message : String(error));
    }
  }

  function pickSheet(sheet: WorkbookSheet): void {
    workbookSheets = null;
    applyTable(sheet.parsed, `${workbookName} · ${sheet.name}`);
  }

  function loadExample(text: string, name: string): void {
    pasteText = text;
    applyTable(parseDataText(text), name);
  }

  async function onProjectFile(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      await applyDocumentBytes(new Uint8Array(await file.arrayBuffer()), file.name);
    } catch {
      pushToast('error', m.toolsDataTitle(), m.dataDocError());
    }
  }

  async function applyDocumentBytes(bytes: Uint8Array, name: string): Promise<void> {
    const loaded = await readDataFile(bytes);
    if (!loaded) {
      pushToast('error', m.toolsDataTitle(), m.dataDocError());
      return;
    }
    project = loaded;
    graphSelected = null;
    seedGraphForTable();
    pushAudit(project, 'open', name);
    pushToast('success', m.toolsDataTitle(), m.dataDocOpened({ name }));
  }

  async function openDocument(): Promise<void> {
    const result = await backend.openDataDocument();
    if (!result.data) {
      if (result.error) pushToast('error', m.toolsDataTitle(), result.error);
      return;
    }
    await applyDocumentBytes(result.data.data, result.data.name);
  }

  async function openDataPath(path: string): Promise<void> {
    const result = await backend.readDocument(path);
    if (!result.data) {
      pushToast('error', m.toolsDataTitle(), result.error ?? m.dataDocError());
      return;
    }
    await applyDocumentBytes(result.data.data, result.data.name);
  }

  async function saveDocument(): Promise<void> {
    busy = true;
    try {
      const bytes = await encodeDataFile(buildPayload());
      await saveFile(dataFileName(project, m.toolsDataTitle()), bytes);
    } catch (error) {
      pushToast('error', m.toolsDataTitle(), m.dataExportFailed({
        message: error instanceof Error ? error.message : String(error)
      }));
    } finally {
      busy = false;
    }
  }

  // ------------------------------------------------------------ mapping UI

  const graphKinds: Array<{ id: DataGraphNodeKind; label: string }> = [
    { id: 'source', label: m.dataGraphNodeSource() },
    { id: 'filter', label: m.dataGraphNodeFilter() },
    { id: 'compute', label: m.dataGraphNodeCompute() },
    { id: 'transform', label: m.dataGraphNodeTransform() },
    { id: 'aggregate', label: m.dataGraphNodeAggregate() },
    { id: 'contingency', label: m.dataGraphNodeContingency() },
    { id: 'script', label: m.dataGraphNodeScript() },
    { id: 'chart', label: m.dataGraphNodeChart() },
    { id: 'panel', label: m.dataGraphNodePanel() }
  ];

  const modes: Array<{ id: DataMode; label: string }> = [
    { id: 'long', label: m.dataModeLong() },
    { id: 'wide', label: m.dataModeWide() },
    { id: 'paired', label: m.dataModePaired() }
  ];

  const chartKinds: Array<{ id: DataChartKind; label: string }> = [
    { id: 'bar', label: m.dataChartBar() },
    { id: 'groupedBar', label: m.dataChartGroupedBar() },
    { id: 'stackedBar', label: m.dataChartStackedBar() },
    { id: 'box', label: m.dataChartBox() },
    { id: 'violin', label: m.dataChartViolin() },
    { id: 'raincloud', label: m.dataChartRaincloud() },
    { id: 'strip', label: m.dataChartStrip() },
    { id: 'dot', label: m.dataChartDot() },
    { id: 'scatter', label: m.dataChartScatter() },
    { id: 'bubble', label: m.dataChartBubble() },
    { id: 'line', label: m.dataChartLine() },
    { id: 'area', label: m.dataChartArea() },
    { id: 'histogram', label: m.dataChartHistogram() },
    { id: 'ecdf', label: m.dataChartEcdf() },
    { id: 'heatmap', label: m.dataChartHeatmap() },
    { id: 'correlation', label: m.dataChartCorrelation() },
    { id: 'pie', label: m.dataChartPie() },
    { id: 'donut', label: m.dataChartDonut() },
    { id: 'survival', label: m.dataChartSurvival() },
    { id: 'roc', label: m.dataChartRoc() },
    { id: 'blandAltman', label: m.dataChartBlandAltman() },
    { id: 'doseResponse', label: m.dataChartDoseResponse() },
    { id: 'pcaBiplot', label: m.dataChartPcaBiplot() },
    { id: 'pcaScree', label: m.dataChartPcaScree() },
    { id: 'dendrogram', label: m.dataChartDendrogram() },
    { id: 'qq', label: m.dataChartQq() }
  ];

  const designOptions: Array<{ id: DataProject['analysis']['design']; label: string }> = [
    { id: 'none', label: m.dataDesignNone() },
    { id: 'twoWay', label: m.dataDesignTwoWay() },
    { id: 'rm', label: m.dataDesignRm() },
    { id: 'mixed', label: m.dataDesignMixed() },
    { id: 'nested', label: m.dataDesignNested() },
    { id: 'lmm', label: m.dataDesignLmm() }
  ];

  const bracketOptions: Array<{ id: DataBracketMode; label: string }> = [
    { id: 'auto', label: m.dataBracketAuto() },
    { id: 'all', label: m.dataBracketAll() },
    { id: 'none', label: m.dataBracketNone() }
  ];

  const bracketStyles: Array<{ id: DataBracketStyle; label: string }> = [
    { id: 'stars', label: m.dataBracketStars() },
    { id: 'p', label: m.dataBracketP() },
    { id: 'both', label: m.dataBracketBoth() }
  ];

  function toggleListField(
    field: 'predictorColumns' | 'covariateColumns',
    index: number
  ): void {
    if (field === 'covariateColumns') {
      const selected = project.analysis.covariateColumns;
      project.analysis.covariateColumns = selected.includes(index)
        ? selected.filter((value) => value !== index)
        : [...selected, index].sort((a, b) => a - b);
      return;
    }
    const selected = project.view.predictorColumns;
    project.view.predictorColumns = selected.includes(index)
      ? selected.filter((value) => value !== index)
      : [...selected, index].sort((a, b) => a - b);
  }

  const errorOptions: Array<{ id: DataErrorBar; label: string }> = [
    { id: 'sem', label: m.dataErrorSem() },
    { id: 'sd', label: m.dataErrorSd() },
    { id: 'ci95', label: m.dataErrorCi() },
    { id: 'none', label: m.dataErrorNone() }
  ];

  function setMode(mode: DataMode): void {
    project.view.mode = mode;
    const first = numericColumns[0]?.index ?? -1;
    if (mode === 'long') {
      if (project.view.valueColumn < 0) project.view.valueColumn = first;
      if (project.view.groupColumn === project.view.valueColumn) project.view.groupColumn = -1;
    } else if (mode === 'wide') {
      if (!project.view.selectedColumns.length) {
        project.view.selectedColumns = numericColumns.slice(0, 8).map((column) => column.index);
      }
    } else if (mode === 'paired') {
      if (project.view.pairedA < 0) project.view.pairedA = first;
      if (project.view.pairedB < 0) {
        project.view.pairedB = numericColumns.find((column) => column.index !== project.view.pairedA)?.index ?? -1;
      }
    }
  }

  function toggleColumn(index: number): void {
    const selected = project.view.selectedColumns;
    project.view.selectedColumns = selected.includes(index)
      ? selected.filter((value) => value !== index)
      : [...selected, index].sort((a, b) => a - b);
  }

  function toggleGroup(label: string): void {
    project.view.includeGroups = {
      ...project.view.includeGroups,
      [label]: project.view.includeGroups[label] === false
    };
  }

  function seriesStyle(label: string): DataSeriesStyle {
    return project.chart.seriesStyles[label] ?? {};
  }

  function seriesColor(label: string, index: number): string {
    const palette = PALETTES.find((entry) => entry.id === project.chart.palette) ?? PALETTES[0];
    return palette.colors[index % palette.colors.length] ?? '#4DBBD5';
  }

  function setSeriesStyle(label: string, patch: DataSeriesStyle): void {
    project.chart.seriesStyles = {
      ...project.chart.seriesStyles,
      [label]: { ...seriesStyle(label), ...patch }
    };
  }

  async function copyFigure(): Promise<void> {
    if (!requireChart()) return;
    try {
      const png = await svgToPng(chartDoc.svg, CHART_WIDTH, CHART_HEIGHT, 300, '#ffffff');
      const blob = new Blob([png.bytes], { type: 'image/png' });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      pushToast('success', m.toolsDataTitle(), m.dataCopyDone());
    } catch {
      pushToast('error', m.toolsDataTitle(), m.dataCopyFailed());
    }
  }

  type ColumnField =
    | 'valueColumn'
    | 'groupColumn'
    | 'xColumn'
    | 'pairedA'
    | 'pairedB'
    | 'factorBColumn'
    | 'subjectColumn'
    | 'timeColumn'
    | 'eventColumn'
    | 'truthColumn'
    | 'classColumn';

  function setNumberField(field: ColumnField, value: string): void {
    project.view[field] = Number(value);
  }

  function cellIsInvalid(value: string, index: number): boolean {
    const column = analysisData.columns[index];
    if (!column || (column.type !== 'numeric' && column.type !== 'mixed')) return false;
    return !isMissingCell(value) && parseNumberCell(value, project.source.delimiter) === null;
  }

  // --------------------------------------------------------------- output

  async function chartPreview(): Promise<string | null> {
    if (!hasChart) return null;
    try {
      return await svgPreview(chartDoc.svg, CHART_WIDTH, CHART_HEIGHT);
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------- version history

  function saveRevision(): void {
    const created = makeRevision(project, revisionNote);
    const added = appendRevision(project, created);
    revisionNote = '';
    revisionDiff = null;
    if (added) {
      pushAudit(project, 'version', created.note || created.id);
      pushToast('success', m.toolsDataTitle(), m.dataRevisionSaved());
    } else {
      pushToast('info', m.toolsDataTitle(), m.dataRevisionDuplicate());
    }
  }

  function compareRevision(revision: DataRevision): void {
    revisionDiff = { id: revision.id, rows: diffProject(project, revision.snapshot) };
  }

  function applyRevision(revision: DataRevision): void {
    const restored = restoreRevision(project, revision);
    if (!restored) {
      pushToast('error', m.toolsDataTitle(), m.dataProjectInvalid());
      return;
    }
    project = restored;
    revisionDiff = null;
    pushToast('success', m.toolsDataTitle(), m.dataRevisionRestored());
  }

  async function exportHistory(): Promise<void> {
    await saveFile(
      `${fileBase(project)}-history.json`,
      JSON.stringify(
        {
          format: 'SPICE_DATA_HISTORY',
          version: 1,
          title: project.title,
          revisions: project.revisions,
          audit: project.audit
        },
        null,
        2
      )
    );
  }

  async function captureToProject(): Promise<void> {
    if (!projectStore.hasOpenProject) return;
    const payload = buildPayload();
    const preview = (await chartPreview()) ?? undefined;
    finishToolCapture('data', dataDocName(payload, m.toolsDataTitle()), payload, preview, summaryText);
  }

  async function saveFile(name: string, data: string | Uint8Array): Promise<void> {
    busy = true;
    try {
      const result = await backend.saveExport(name, data);
      if (result.data?.saved) {
        pushAudit(project, 'export', result.data.path ?? name);
        pushToast('success', m.toolsDataTitle(), m.dataExportDone({ name: result.data.path ?? name }));
      } else if (result.error) {
        pushToast('error', m.toolsDataTitle(), m.dataExportFailed({ message: result.error }));
      }
    } finally {
      busy = false;
    }
  }

  function requireChart(): boolean {
    if (hasChart) return true;
    pushToast('warn', m.toolsDataTitle(), m.dataNoChart());
    return false;
  }

  async function exportSvg(): Promise<void> {
    if (!requireChart()) return;
    await saveFile(`${fileBase(project)}-chart.svg`, chartDoc.svg);
  }

  /** Every chart the current mapping can populate, in a stable order. */
  function availableChartKinds(
    result: DataAnalyzeResult | null = analysis,
    data: DataAnalysis = analysisData
  ): DataChartKind[] {
    if (!result) return [];
    const kinds: DataChartKind[] = ['bar', 'box', 'violin', 'raincloud', 'strip', 'dot', 'ecdf', 'pie', 'donut'];
    if (result.histogram?.series.length) kinds.push('histogram');
    if (result.designMatrix) kinds.push('groupedBar', 'stackedBar');
    if (data.series?.length) kinds.push('scatter', 'bubble', 'line', 'area');
    if ((result.qq?.length ?? 0) > 1) kinds.push('qq');
    if (result.survival) kinds.push('survival');
    if (result.roc?.length) kinds.push('roc');
    if (result.bland) kinds.push('blandAltman');
    if (result.nonlinear) kinds.push('doseResponse');
    if (result.pca) kinds.push('pcaBiplot', 'pcaScree');
    if (result.clusters) kinds.push('dendrogram');
    if (data.matrix) kinds.push('heatmap');
    if (result.matrixCorrelation) kinds.push('correlation');
    return kinds;
  }

  async function exportBatch(): Promise<void> {
    if (!analysis) {
      pushToast('warn', m.toolsDataTitle(), m.dataNoStats());
      return;
    }
    const kinds = availableChartKinds();
    if (!kinds.length) {
      pushToast('warn', m.toolsDataTitle(), m.dataChartEmpty());
      return;
    }
    busy = true;
    try {
      const base = fileBase(project);
      const entries = kinds.map((kind) => ({
        name: `${base}-${kind}.svg`,
        data: renderDataChart(buildChartInput(project, analysisData, analysis, kind)).svg
      }));
      entries.push({ name: `${base}-statistics.csv`, data: buildStatsCsv(project, analysis) });
      const result = await backend.saveExportZip(`${base}-charts.zip`, entries);
      if (result.data?.saved) {
        pushAudit(project, 'export', result.data.path ?? `${entries.length} files`);
        pushToast('success', m.toolsDataTitle(), m.dataExportDone({ name: result.data.path ?? 'ZIP' }));
      } else if (result.error) {
        pushToast('error', m.toolsDataTitle(), m.dataExportFailed({ message: result.error }));
      }
    } finally {
      busy = false;
    }
  }

  /** Carry a column role across tables by header name, falling back to its index. */
  function remapIndex(source: DataProject, table: DataTable, index: number): number {
    if (index < 0) return -1;
    const header = source.table.headers[index]?.trim();
    if (header) {
      const match = table.headers.findIndex((candidate) => candidate.trim() === header);
      if (match >= 0) return match;
    }
    return index < table.headers.length ? index : -1;
  }

  function remapView(source: DataProject, table: DataTable): DataView {
    const map = (index: number) => remapIndex(source, table, index);
    const mapList = (list: number[]) => list.map(map).filter((index) => index >= 0);
    const view = source.view;
    return {
      ...view,
      valueColumn: map(view.valueColumn),
      groupColumn: map(view.groupColumn),
      xColumn: map(view.xColumn),
      selectedColumns: mapList(view.selectedColumns),
      pairedA: map(view.pairedA),
      pairedB: map(view.pairedB),
      factorBColumn: map(view.factorBColumn),
      subjectColumn: map(view.subjectColumn),
      timeColumn: map(view.timeColumn),
      eventColumn: map(view.eventColumn),
      classColumn: map(view.classColumn),
      truthColumn: map(view.truthColumn),
      predictorColumns: mapList(view.predictorColumns),
      includeGroups: { ...view.includeGroups }
    };
  }

  function batchProject(entry: BatchEntry): DataProject {
    const draft = JSON.parse(JSON.stringify(project)) as DataProject;
    draft.table = { headers: entry.parsed.headers, rows: entry.parsed.rows };
    draft.source = {
      name: entry.name,
      delimiter: entry.parsed.delimiter,
      importedAt: new Date().toISOString()
    };
    draft.title = entry.name;
    draft.view = remapView(project, draft.table);
    draft.revisions = [];
    draft.audit = [];
    return draft;
  }

  function batchSlug(name: string): string {
    return (
      name
        .replace(/\.[^.]+$/, '')
        .replace(/[^\w.-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase() || 'table'
    );
  }

  /**
   * Run the current mapping and settings over every selected table, writing
   * one statistics CSV and every chart the mapping supports per table, plus
   * two tidy summaries that line the tables up side by side.
   */
  async function runBatch(entries: BatchEntry[]): Promise<void> {
    if (!entries.length) return;
    busy = true;
    batchProgress = `0/${entries.length}`;
    try {
      const base = fileBase(project);
      const files: Array<{ name: string; data: string }> = [];
      const tables: BatchTable[] = [];
      let done = 0;
      for (const entry of entries) {
        done += 1;
        batchProgress = `${done}/${entries.length}`;
        const draft = batchProject(entry);
        const data = analyzeProject(draft);
        if (!data.groups.length && !data.series?.length) continue;
        const result = await backend.analyzeData(buildAnalyzeRequest(draft, data, draft.chart.kind));
        if (!result.data) continue;
        tables.push({ name: entry.name, result: result.data });
        const slug = batchSlug(entry.name);
        files.push({ name: `${slug}-statistics.csv`, data: buildStatsCsv(draft, result.data) });
        for (const kind of availableChartKinds(result.data, data)) {
          const chart = renderDataChart(
            buildChartInput(draft, data, result.data, kind)
          );
          files.push({ name: `${slug}-${kind}.svg`, data: chart.svg });
        }
      }
      if (!tables.length) {
        pushToast('warn', m.toolsDataTitle(), m.dataBatchEmpty());
        return;
      }
      files.push({ name: 'batch-descriptives.csv', data: buildBatchDescriptivesCsv(tables) });
      files.push({ name: 'batch-tests.csv', data: buildBatchTestsCsv(tables) });
      const result = await backend.saveExportZip(`${base}-batch.zip`, files);
      if (result.data?.saved) {
        pushAudit(project, 'batch', `${tables.length} tables`);
        pushToast('success', m.toolsDataTitle(), m.dataExportDone({ name: result.data.path ?? 'ZIP' }));
      } else if (result.error) {
        pushToast('error', m.toolsDataTitle(), m.dataExportFailed({ message: result.error }));
      }
    } finally {
      busy = false;
      batchProgress = '';
    }
  }

  function runSheetBatch(): void {
    if (!workbookSheets?.length) return;
    const entries = workbookSheets.map((sheet) => ({
      name: `${workbookName} · ${sheet.name}`,
      parsed: sheet.parsed
    }));
    workbookSheets = null;
    void runBatch(entries);
  }

  async function exportPng(): Promise<void> {
    if (!requireChart()) return;
    busy = true;
    try {
      const png = await svgToPng(chartDoc.svg, CHART_WIDTH, CHART_HEIGHT, 300, '#ffffff');
      await saveFile(`${fileBase(project)}-chart-300dpi.png`, png.bytes);
    } catch (error) {
      pushToast('error', m.toolsDataTitle(), m.dataExportFailed({
        message: error instanceof Error ? error.message : String(error)
      }));
    } finally {
      busy = false;
    }
  }

  async function exportCsv(): Promise<void> {
    if (!analysis) {
      pushToast('warn', m.toolsDataTitle(), m.dataNoStats());
      return;
    }
    await saveFile(`${fileBase(project)}-statistics.csv`, buildStatsCsv(project, analysis));
  }

  async function exportJson(): Promise<void> {
    await saveFile(`${fileBase(project)}-data.json`, buildProjectJson(project));
  }

  async function sendToFigure(): Promise<void> {
    if (!requireChart()) return;
    busy = true;
    try {
      const png = await svgToPng(chartDoc.svg, CHART_WIDTH, CHART_HEIGHT, 192, '#ffffff');
      const ok = await sendImageToFigure({
        dataUrl: await bytesToDataUrl(png.bytes, 'image/png'),
        name: `${project.chart.title || project.title || m.toolsDataTitle()} chart`,
        width: png.width,
        height: png.height
      });
      if (ok) pushAudit(project, 'handoff', 'figure');
      else pushToast('error', m.toolsDataTitle(), m.dataSendFailed());
    } catch (error) {
      pushToast('error', m.toolsDataTitle(), m.dataExportFailed({
        message: error instanceof Error ? error.message : String(error)
      }));
    } finally {
      busy = false;
    }
  }

  // ---------------------------------------------------------------- graph

  /** Rebuild the starter graph when a new table makes the old mapping moot. */
  function seedGraphForTable(): void {
    const graph = project.graph;
    if (!graph.nodes.length) {
      project.graph = starterGraph(project.table);
      return;
    }
    const chartNode = graph.nodes.find((node) => node.kind === 'chart');
    if (!chartNode || chartNode.kind !== 'chart' || graph.nodes.length > 2) return;
    const mapping = chartNode.config.mapping;
    const known = new Set(project.table.headers);
    const referenced = [mapping.valueColumn, mapping.groupColumn, mapping.xColumn].filter(Boolean);
    if (referenced.length > 0 && referenced.every((name) => known.has(name))) return;
    project.graph = starterGraph(project.table);
    graphSelected = null;
    graphOutputs = new Map();
    graphErrors = new Map();
  }

  function handleGraphChange(graph: DataGraph): void {
    project.graph = graph;
    if (graphSelected && !graph.nodes.some((node) => node.id === graphSelected)) graphSelected = null;
  }

  function updateNodeConfig(config: Record<string, unknown>): void {
    if (!graphSelected) return;
    project.graph = {
      ...project.graph,
      nodes: project.graph.nodes.map((node) =>
        node.id === graphSelected ? ({ ...node, config } as DataGraphNode) : node
      )
    };
  }

  function updateNodeTitle(title: string): void {
    if (!graphSelected) return;
    project.graph = {
      ...project.graph,
      nodes: project.graph.nodes.map((node) =>
        node.id === graphSelected ? { ...node, title } : node
      )
    };
  }

  function addGraphNode(): void {
    const graph = project.graph;
    const id = nextNodeId(graph, graphAddKind);
    const anchor = selectedNode;
    const position = anchor
      ? { x: anchor.x + 280, y: anchor.y }
      : { x: 60 + 260 * (graph.nodes.length % 3), y: 80 + 150 * Math.floor(graph.nodes.length / 3) };
    const node = createNode(graphAddKind, id, position, project.table);
    const draft: DataGraph = { ...graph, nodes: [...graph.nodes, node] };
    const connection = anchor ? normalizeConnection(draft, anchor.id, id) : null;
    const edges = connection
      ? [...graph.edges, { id: `edge-${Date.now().toString(36)}`, ...connection }]
      : graph.edges;
    project.graph = { ...draft, edges };
    graphSelected = id;
  }

  function deleteSelectedNode(): void {
    if (!graphSelected) return;
    const id = graphSelected;
    project.graph = {
      ...project.graph,
      nodes: project.graph.nodes.filter((node) => node.id !== id),
      edges: project.graph.edges.filter((edge) => edge.source !== id && edge.target !== id)
    };
    graphSelected = null;
  }

  function figureLabel(): string {
    const node = selectedNode;
    const label = node?.title.trim() || node?.kind || 'figure';
    return label.replace(/[^\w.\- ]+/g, '').trim().replace(/\s+/g, '-') || 'figure';
  }

  async function exportGraphSvg(): Promise<void> {
    const figure = selectedFigure;
    if (!figure) return;
    await saveFile(`${fileBase(project)}-${figureLabel()}.svg`, figure.svg);
  }

  async function exportGraphPng(): Promise<void> {
    const figure = selectedFigure;
    if (!figure) return;
    busy = true;
    try {
      const png = await svgToPng(figure.svg, figure.width, figure.height, 300, '#ffffff');
      await saveFile(`${fileBase(project)}-${figureLabel()}-300dpi.png`, png.bytes);
    } catch (error) {
      pushToast('error', m.toolsDataTitle(), m.dataExportFailed({
        message: error instanceof Error ? error.message : String(error)
      }));
    } finally {
      busy = false;
    }
  }

  async function sendGraphFigure(): Promise<void> {
    const figure = selectedFigure;
    if (!figure) return;
    busy = true;
    try {
      const png = await svgToPng(figure.svg, figure.width, figure.height, 192, '#ffffff');
      const ok = await sendImageToFigure({
        dataUrl: await bytesToDataUrl(png.bytes, 'image/png'),
        name: `${figure.title || figureLabel()} chart`,
        width: png.width,
        height: png.height
      });
      if (ok) pushAudit(project, 'handoff', 'figure');
      else pushToast('error', m.toolsDataTitle(), m.dataSendFailed());
    } catch (error) {
      pushToast('error', m.toolsDataTitle(), m.dataExportFailed({
        message: error instanceof Error ? error.message : String(error)
      }));
    } finally {
      busy = false;
    }
  }
</script>

<div class="data-tool" data-testid="data-tool">
  <ToolProjectBar
    kind="data"
    getPayload={() => buildPayload()}
    getName={() => dataDocName(buildPayload(), m.toolsDataTitle())}
    getPreview={chartPreview}
    getSummary={() => summaryText}
  />

  <div class="dt-toolbar">
    <span class="dt-brand">{m.toolsDataTitle()}</span>
    <label class="dt-inline-field dt-title-field">
      <span>{m.dataDatasetTitle()}</span>
      <input
        class="pix-input"
        value={project.title}
        placeholder={m.dataDatasetPlaceholder()}
        oninput={(event) => (project.title = (event.target as HTMLInputElement).value)}
      />
    </label>
    <span class="dt-stats" data-testid="data-summary">
      {m.dataRowsCols({ rows: project.table.rows.length, cols: project.table.headers.length })} · {summaryText}
    </span>
    {#if analyzing}
      <span class="dt-busy">{m.dataAnalyzing()}</span>
    {/if}
    {#if saveFailed}
      <span class="dt-warn" data-testid="data-snapshot-failed">{m.dataSnapshotFailed()}</span>
    {:else if autosaveAt}
      <span class="dt-dim">{m.dataAutosaved({ time: autosaveAt })}</span>
    {/if}
  </div>

  <div class="dt-shell">
    <aside class="dt-side">
      <section class="dt-section">
        <h3>{m.dataInputTitle()}</h3>
        <textarea
          class="pix-input dt-paste"
          data-testid="data-paste"
          bind:value={pasteText}
          placeholder={m.dataPastePlaceholder()}
          spellcheck="false"
        ></textarea>
        <div class="dt-row">
          <button class="pix-btn" data-testid="data-parse" onclick={parsePaste} disabled={!pasteText.trim()}>
            {m.dataParseBtn()}
          </button>
          <label class="pix-btn dt-file-btn">
            {m.dataFileBtn()}
            <input
              type="file"
              accept=".csv,.tsv,.txt,.xlsx,.xlsm,.xls,.ods"
              multiple
              data-testid="data-file-input"
              onchange={onFileInput}
              hidden
            />
          </label>
        </div>
        {#if workbookSheets}
          <div class="dt-sheets" data-testid="data-sheet-picker">
            <span class="dt-dim">{m.dataSheets()}</span>
            <div class="dt-row dt-row-wrap">
              {#each workbookSheets as sheet (sheet.name)}
                <button class="pix-btn" data-testid="data-sheet-{sheet.name}" onclick={() => pickSheet(sheet)}>
                  {sheet.name}
                </button>
              {/each}
            </div>
            {#if workbookSheets.length > 1}
              <button
                class="pix-btn"
                data-testid="data-batch-sheets"
                onclick={runSheetBatch}
                disabled={busy}
              >
                {m.dataBatchSheets({ count: workbookSheets.length })}
              </button>
            {/if}
          </div>
        {/if}
        {#if batchEntries}
          <div class="dt-sheets" data-testid="data-batch-list">
            <span class="dt-dim">{m.dataBatchSelected({ count: batchEntries.length })}</span>
            <div class="dt-row dt-row-wrap">
              <button
                class="pix-btn"
                data-testid="data-run-batch"
                onclick={() => batchEntries && runBatch(batchEntries)}
                disabled={busy}
              >
                {m.dataBatchRun()}
              </button>
              <button
                class="pix-btn-reset dt-link"
                data-testid="data-clear-batch"
                onclick={() => (batchEntries = null)}
              >
                {m.dataBatchClear()}
              </button>
            </div>
          </div>
        {/if}
        {#if batchProgress}
          <p class="dt-dim" data-testid="data-batch-progress">{batchProgress}</p>
        {/if}
        <div class="dt-row dt-row-wrap">
          <button class="pix-btn-reset dt-link" data-testid="data-example-grouped" onclick={() => loadExample(GROUPED_EXAMPLE, 'grouped_example.csv')}>
            {m.dataExampleGrouped()}
          </button>
          <button class="pix-btn-reset dt-link" data-testid="data-example-xy" onclick={() => loadExample(CALIBRATION_EXAMPLE, 'calibration_example.csv')}>
            {m.dataExampleXy()}
          </button>
        </div>
        {#if project.source.name}
          <p class="dt-dim dt-source">{project.source.name}</p>
        {/if}
      </section>

      <section class="dt-section">
        <h3>{m.dataMappingTitle()}</h3>
        <div class="dt-seg">
          {#each modes as mode (mode.id)}
            <button
              class="dt-seg-btn"
              class:active={project.view.mode === mode.id}
              data-testid="data-mode-{mode.id}"
              onclick={() => setMode(mode.id)}
            >
              {mode.label}
            </button>
          {/each}
        </div>

        {#if project.view.mode === 'long'}
          <label class="dt-field">
            <span>{m.dataValueColumn()}</span>
            <select
              class="pix-input"
              data-testid="data-value-column"
              value={project.view.valueColumn}
              onchange={(event) => setNumberField('valueColumn', event.currentTarget.value)}
            >
              <option value={-1}>{m.dataNone()}</option>
              {#each numericColumns as column (column.index)}
                <option value={column.index}>{column.name}</option>
              {/each}
            </select>
          </label>
          <label class="dt-field">
            <span>{m.dataGroupColumn()}</span>
            <select
              class="pix-input"
              data-testid="data-group-column"
              value={project.view.groupColumn}
              onchange={(event) => setNumberField('groupColumn', event.currentTarget.value)}
            >
              <option value={-1}>{m.dataNone()}</option>
              {#each project.table.headers as header, index (index)}
                <option value={index}>{header}</option>
              {/each}
            </select>
          </label>
          <label class="dt-field">
            <span>{m.dataXColumn()}</span>
            <select
              class="pix-input"
              data-testid="data-x-column"
              value={project.view.xColumn}
              onchange={(event) => setNumberField('xColumn', event.currentTarget.value)}
            >
              <option value={-1}>{m.dataNone()}</option>
              {#each numericColumns as column (column.index)}
                <option value={column.index}>{column.name}</option>
              {/each}
            </select>
          </label>
        {:else if project.view.mode === 'wide'}
          <div class="dt-checks">
            {#each numericColumns as column (column.index)}
              <label class="dt-check">
                <input
                  type="checkbox"
                  data-testid="data-col-toggle-{column.index}"
                  checked={project.view.selectedColumns.includes(column.index)}
                  onchange={() => toggleColumn(column.index)}
                />
                <span>{column.name}</span>
              </label>
            {/each}
          </div>
        {:else}
          <label class="dt-field">
            <span>{m.dataPairedA()}</span>
            <select
              class="pix-input"
              data-testid="data-paired-a"
              value={project.view.pairedA}
              onchange={(event) => setNumberField('pairedA', event.currentTarget.value)}
            >
              <option value={-1}>{m.dataNone()}</option>
              {#each numericColumns as column (column.index)}
                <option value={column.index}>{column.name}</option>
              {/each}
            </select>
          </label>
          <label class="dt-field">
            <span>{m.dataPairedB()}</span>
            <select
              class="pix-input"
              data-testid="data-paired-b"
              value={project.view.pairedB}
              onchange={(event) => setNumberField('pairedB', event.currentTarget.value)}
            >
              <option value={-1}>{m.dataNone()}</option>
              {#each numericColumns as column (column.index)}
                <option value={column.index}>{column.name}</option>
              {/each}
            </select>
          </label>
          <p class="dt-dim">{m.dataPairedHint()}</p>
        {/if}

        {#if labels.length > 1}
          <div class="dt-checks">
            {#each labels as label, index (index)}
              <label class="dt-check">
                <input
                  type="checkbox"
                  data-testid="data-group-toggle-{index}"
                  checked={project.view.includeGroups[label] !== false}
                  onchange={() => toggleGroup(label)}
                />
                <span>{label}</span>
              </label>
            {/each}
          </div>
        {/if}
      </section>

      <section class="dt-section">
        <h3>{m.dataDesignTitle()}</h3>
        <label class="dt-field">
          <span>{m.dataDesignKind()}</span>
          <select
            class="pix-input"
            data-testid="data-design-kind"
            value={project.analysis.design}
            onchange={(event) =>
              (project.analysis.design = event.currentTarget.value as DataProject['analysis']['design'])}
          >
            {#each designOptions as option (option.id)}
              <option value={option.id}>{option.label}</option>
            {/each}
          </select>
        </label>
        {#if project.analysis.design === 'twoWay' || project.analysis.design === 'nested'}
          <label class="dt-field">
            <span>{m.dataFactorBColumn()}</span>
            <select
              class="pix-input"
              data-testid="data-factor-b"
              value={project.view.factorBColumn}
              onchange={(event) => setNumberField('factorBColumn', event.currentTarget.value)}
            >
              <option value={-1}>{m.dataNone()}</option>
              {#each project.table.headers as header, index (index)}
                <option value={index}>{header}</option>
              {/each}
            </select>
          </label>
        {/if}
        {#if project.analysis.design !== 'none'}
          <label class="dt-check">
            <input
              type="checkbox"
              data-testid="data-interaction"
              checked={project.analysis.interaction}
              onchange={() => (project.analysis.interaction = !project.analysis.interaction)}
            />
            <span>{m.dataInteraction()}</span>
          </label>
        {/if}
        {#if project.analysis.design === 'rm' || project.analysis.design === 'mixed' || project.analysis.design === 'lmm'}
          <label class="dt-field">
            <span>{m.dataSubjectColumn()}</span>
            <select
              class="pix-input"
              data-testid="data-subject-column"
              value={project.view.subjectColumn}
              onchange={(event) => setNumberField('subjectColumn', event.currentTarget.value)}
            >
              <option value={-1}>{m.dataNone()}</option>
              {#each project.table.headers as header, index (index)}
                <option value={index}>{header}</option>
              {/each}
            </select>
          </label>
        {/if}
        {#if project.analysis.design === 'rm' || project.analysis.design === 'mixed'}
          <label class="dt-field">
            <span>{m.dataTimeColumn()}</span>
            <select
              class="pix-input"
              data-testid="data-time-column"
              value={project.view.timeColumn}
              onchange={(event) => setNumberField('timeColumn', event.currentTarget.value)}
            >
              <option value={-1}>{m.dataNone()}</option>
              {#each project.table.headers as header, index (index)}
                <option value={index}>{header}</option>
              {/each}
            </select>
          </label>
        {/if}
        <label class="dt-field">
          <span>{m.dataEventColumn()}</span>
          <select
            class="pix-input"
            data-testid="data-event-column"
            value={project.view.eventColumn}
            onchange={(event) => setNumberField('eventColumn', event.currentTarget.value)}
          >
            <option value={-1}>{m.dataNone()}</option>
            {#each project.table.headers as header, index (index)}
              <option value={index}>{header}</option>
            {/each}
          </select>
        </label>
        <label class="dt-field">
          <span>{m.dataTruthColumn()}</span>
          <select
            class="pix-input"
            data-testid="data-truth-column"
            value={project.view.truthColumn}
            onchange={(event) => setNumberField('truthColumn', event.currentTarget.value)}
          >
            <option value={-1}>{m.dataNone()}</option>
            {#each project.table.headers as header, index (index)}
              <option value={index}>{header}</option>
            {/each}
          </select>
        </label>
        <div class="dt-field">
          <span>{m.dataCovariates()}</span>
          <div class="dt-checks">
            {#each numericColumns as column (column.index)}
              <label class="dt-check">
                <input
                  type="checkbox"
                  data-testid="data-covariate-{column.index}"
                  checked={project.analysis.covariateColumns.includes(column.index)}
                  onchange={() => toggleListField('covariateColumns', column.index)}
                />
                <span>{column.name}</span>
              </label>
            {/each}
          </div>
        </div>
        <div class="dt-field">
          <span>{m.dataPredictors()}</span>
          <div class="dt-checks">
            {#each numericColumns as column (column.index)}
              <label class="dt-check">
                <input
                  type="checkbox"
                  data-testid="data-predictor-{column.index}"
                  checked={project.view.predictorColumns.includes(column.index)}
                  onchange={() => toggleListField('predictorColumns', column.index)}
                />
                <span>{column.name}</span>
              </label>
            {/each}
          </div>
        </div>
        <div class="dt-row">
          <label class="dt-field dt-half">
            <span>{m.dataRegressionMode()}</span>
            <select
              class="pix-input"
              data-testid="data-regression-mode"
              value={project.analysis.regressionMode}
              onchange={(event) =>
                (project.analysis.regressionMode = event.currentTarget.value as DataProject['analysis']['regressionMode'])}
            >
              <option value="linear">{m.dataRegressionLinear()}</option>
              <option value="logistic">{m.dataRegressionLogistic()}</option>
            </select>
          </label>
          <label class="dt-field dt-half">
            <span>{m.dataClusters()}</span>
            <input
              class="pix-input"
              type="number"
              min="1"
              max="12"
              data-testid="data-clusters"
              value={project.analysis.clusters}
              oninput={(event) => (project.analysis.clusters = Number(event.currentTarget.value) || 3)}
            />
          </label>
        </div>
        <label class="dt-field">
          <span>{m.dataNonlinearModel()}</span>
          <select
            class="pix-input"
            data-testid="data-nonlinear-model"
            value={project.analysis.nonlinearModel}
            onchange={(event) =>
              (project.analysis.nonlinearModel = event.currentTarget.value as DataProject['analysis']['nonlinearModel'])}
          >
            <option value="4pl">{m.dataCurveFourPl()}</option>
            <option value="3pl">{m.dataCurveThreePl()}</option>
            <option value="5pl">{m.dataCurveFivePl()}</option>
            <option value="hill">{m.dataCurveHill()}</option>
            <option value="michaelisMenten">{m.dataCurveMichaelisMenten()}</option>
            <option value="exponential">{m.dataCurveExponential()}</option>
            <option value="logistic">{m.dataCurveLogistic()}</option>
            <option value="gompertz">{m.dataCurveGompertz()}</option>
            <option value="polynomial2">{m.dataCurvePolynomial2()}</option>
            <option value="polynomial3">{m.dataCurvePolynomial3()}</option>
          </select>
        </label>
        <label class="dt-field">
          <span>{m.dataUnknowns()}</span>
          <input
            class="pix-input"
            data-testid="data-unknowns"
            placeholder={m.dataUnknownsHint()}
            value={project.analysis.unknowns}
            oninput={(event) => (project.analysis.unknowns = event.currentTarget.value)}
          />
        </label>
      </section>

      <section class="dt-section">
        <h3>{m.dataTestsTitle()}</h3>
        <label class="dt-field dt-field-inline">
          <span>{m.dataAlpha()}</span>
          <select
            class="pix-input"
            value={project.tests.alpha}
            onchange={(event) => (project.tests.alpha = Number(event.currentTarget.value))}
          >
            <option value={0.05}>0.05</option>
            <option value={0.01}>0.01</option>
            <option value={0.001}>0.001</option>
          </select>
        </label>
        <label class="dt-field dt-field-inline">
          <span>{m.dataCorrection()}</span>
          <select
            class="pix-input"
            data-testid="data-correction"
            value={project.tests.correction}
            onchange={(event) => (project.tests.correction = event.currentTarget.value as 'holm' | 'none')}
          >
            <option value="holm">{m.dataCorrectionHolm()}</option>
            <option value="bonferroni">{m.dataPosthocBonferroni()}</option>
            <option value="sidak">{m.dataPosthocSidak()}</option>
            <option value="fdr">FDR</option>
            <option value="none">{m.dataCorrectionNone()}</option>
          </select>
        </label>
        <label class="dt-field">
          <span>{m.dataPosthoc()}</span>
          <select
            class="pix-input"
            data-testid="data-posthoc"
            value={project.tests.posthoc}
            onchange={(event) => (project.tests.posthoc = event.currentTarget.value as DataProject['tests']['posthoc'])}
          >
            <option value="tukey">{m.dataPosthocTukey()}</option>
            <option value="gamesHowell">{m.dataPosthocGamesHowell()}</option>
            <option value="dunnett">{m.dataPosthocDunnett()}</option>
            <option value="dunn">{m.dataPosthocDunn()}</option>
            <option value="bonferroni">{m.dataPosthocBonferroni()}</option>
            <option value="holm">{m.dataPosthocHolm()}</option>
            <option value="sidak">{m.dataPosthocSidak()}</option>
            <option value="scheffe">{m.dataPosthocScheffe()}</option>
            <option value="lsd">{m.dataPosthocLsd()}</option>
          </select>
        </label>
        {#if project.tests.posthoc === 'dunnett'}
          <label class="dt-field">
            <span>{m.dataControlGroup()}</span>
            <select
              class="pix-input"
              data-testid="data-control"
              value={project.tests.controlGroup}
              onchange={(event) => (project.tests.controlGroup = event.currentTarget.value)}
            >
              <option value="">{m.dataFirstGroup()}</option>
              {#each labels as label (label)}
                <option value={label}>{label}</option>
              {/each}
            </select>
          </label>
        {/if}
        <div class="dt-checks">
          <label class="dt-check">
            <input
              type="checkbox"
              data-testid="data-exact"
              checked={project.tests.exact}
              onchange={() => (project.tests.exact = !project.tests.exact)}
            />
            <span>{m.dataExact()}</span>
          </label>
          <label class="dt-check">
            <input
              type="checkbox"
              data-testid="data-bayes"
              checked={project.tests.bayes}
              onchange={() => (project.tests.bayes = !project.tests.bayes)}
            />
            <span>{m.dataBayes()}</span>
          </label>
        </div>
        <label class="dt-field dt-field-inline">
          <span>{m.dataPermutations()}</span>
          <input
            class="pix-input"
            type="number"
            min="0"
            step="1000"
            data-testid="data-permutations"
            value={project.tests.permutations}
            oninput={(event) => (project.tests.permutations = Math.max(0, Number(event.currentTarget.value) || 0))}
          />
        </label>
      </section>

      <section class="dt-section">
        <h3>{m.dataChartTitle()}</h3>
        <label class="dt-field">
          <span>{m.dataChartType()}</span>
          <select
            class="pix-input"
            data-testid="data-chart-kind"
            value={project.chart.kind}
            onchange={(event) => (project.chart.kind = event.currentTarget.value as DataChartKind)}
          >
            {#each chartKinds as kind (kind.id)}
              <option value={kind.id}>{kind.label}</option>
            {/each}
          </select>
        </label>
        <div class="dt-field">
          <span>{m.dataPalette()}</span>
          <div class="dt-palettes" data-testid="data-palettes">
            {#each PALETTES as palette (palette.id)}
              <button
                type="button"
                class="dt-palette"
                class:active={project.chart.palette === palette.id}
                data-testid="data-palette-{palette.id}"
                title={palette.label}
                onclick={() => (project.chart.palette = palette.id)}
              >
                <span class="dt-swatches">
                  {#each palette.colors.slice(0, 5) as color, swatch (swatch)}
                    <span class="dt-swatch" style="background:{color}"></span>
                  {/each}
                </span>
                <span class="dt-palette-label">{palette.label}</span>
              </button>
            {/each}
          </div>
        </div>
        <label class="dt-field">
          <span>{m.dataErrorBars()}</span>
          <select
            class="pix-input"
            data-testid="data-chart-error"
            value={project.chart.error}
            onchange={(event) => (project.chart.error = event.currentTarget.value as DataErrorBar)}
          >
            {#each errorOptions as option (option.id)}
              <option value={option.id}>{option.label}</option>
            {/each}
          </select>
        </label>
        <label class="dt-field">
          <span>{m.dataGraphLegend()}</span>
          <select
            class="pix-input"
            data-testid="data-legend-position"
            value={project.chart.legendPosition}
            onchange={(event) => (project.chart.legendPosition = event.currentTarget.value as DataLegendPosition)}
          >
            <option value="right">{m.dataGraphLegendRight()}</option>
            <option value="top">{m.dataGraphLegendTop()}</option>
            <option value="bottom">{m.dataGraphLegendBottom()}</option>
            <option value="none">{m.dataGraphLegendNone()}</option>
          </select>
        </label>
        <div class="dt-checks">
          <label class="dt-check">
            <input
              type="checkbox"
              data-testid="data-toggle-points"
              checked={project.chart.showPoints}
              onchange={() => (project.chart.showPoints = !project.chart.showPoints)}
            />
            <span>{m.dataShowPoints()}</span>
          </label>
          <label class="dt-check">
            <input
              type="checkbox"
              data-testid="data-toggle-fit"
              checked={project.chart.showFit}
              onchange={() => (project.chart.showFit = !project.chart.showFit)}
            />
            <span>{m.dataShowFit()}</span>
          </label>
          <label class="dt-check">
            <input
              type="checkbox"
              data-testid="data-toggle-band"
              checked={project.chart.showCiBand}
              onchange={() => (project.chart.showCiBand = !project.chart.showCiBand)}
            />
            <span>{m.dataShowBand()}</span>
          </label>
          <label class="dt-check">
            <input
              type="checkbox"
              data-testid="data-toggle-legend"
              checked={project.chart.showLegend}
              onchange={() => (project.chart.showLegend = !project.chart.showLegend)}
            />
            <span>{m.dataShowLegend()}</span>
          </label>
          <label class="dt-check">
            <input
              type="checkbox"
              data-testid="data-toggle-grid"
              checked={project.chart.showGrid}
              onchange={() => (project.chart.showGrid = !project.chart.showGrid)}
            />
            <span>{m.dataShowGrid()}</span>
          </label>
          <label class="dt-check">
            <input
              type="checkbox"
              data-testid="data-toggle-values"
              checked={project.chart.showValues}
              onchange={() => (project.chart.showValues = !project.chart.showValues)}
            />
            <span>{m.dataShowValues()}</span>
          </label>
        </div>
        {#if labels.length > 1}
          <details class="dt-series">
            <summary>{m.dataSeriesTitle()}</summary>
            {#each labels as label, index (label)}
              <div class="dt-series-row">
                <span class="dt-series-name" title={label}>{label}</span>
                <input
                  class="dt-series-color"
                  type="color"
                  data-testid="data-series-color-{index}"
                  value={seriesStyle(label).color ?? seriesColor(label, index)}
                  oninput={(event) => setSeriesStyle(label, { color: event.currentTarget.value })}
                />
                <select
                  class="pix-input dt-series-marker"
                  data-testid="data-series-marker-{index}"
                  value={seriesStyle(label).marker ?? 'circle'}
                  onchange={(event) => setSeriesStyle(label, { marker: event.currentTarget.value as DataMarker })}
                >
                  <option value="circle">●</option>
                  <option value="square">▪</option>
                  <option value="triangle">▲</option>
                  <option value="diamond">◆</option>
                  <option value="none">—</option>
                </select>
                <input
                  class="pix-input dt-series-width"
                  type="number"
                  min="0.5"
                  max="8"
                  step="0.5"
                  data-testid="data-series-width-{index}"
                  value={seriesStyle(label).width ?? 2}
                  oninput={(event) => setSeriesStyle(label, { width: Number(event.currentTarget.value) || 2 })}
                />
              </div>
            {/each}
          </details>
        {/if}
        {#if ['bar', 'box', 'violin', 'raincloud', 'dot', 'strip'].includes(project.chart.kind)}
          <div class="dt-row">
            <label class="dt-field dt-half">
              <span>{m.dataBrackets()}</span>
              <select
                class="pix-input"
                data-testid="data-brackets"
                value={project.chart.brackets}
                onchange={(event) => (project.chart.brackets = event.currentTarget.value as DataBracketMode)}
              >
                {#each bracketOptions as option (option.id)}
                  <option value={option.id}>{option.label}</option>
                {/each}
              </select>
            </label>
            <label class="dt-field dt-half">
              <span>{m.dataBracketStyleLabel()}</span>
              <select
                class="pix-input"
                data-testid="data-bracket-style"
                value={project.chart.bracketStyle}
                onchange={(event) => (project.chart.bracketStyle = event.currentTarget.value as DataBracketStyle)}
              >
                {#each bracketStyles as option (option.id)}
                  <option value={option.id}>{option.label}</option>
                {/each}
              </select>
            </label>
          </div>
          <label class="dt-check">
            <input
              type="checkbox"
              data-testid="data-show-ns"
              checked={project.chart.showNs}
              onchange={() => (project.chart.showNs = !project.chart.showNs)}
            />
            <span>{m.dataShowNs()}</span>
          </label>
        {/if}
        {#if project.chart.kind === 'histogram'}
          <label class="dt-field dt-field-inline">
            <span>{m.dataBins()}</span>
            <input
              class="pix-input"
              type="number"
              min="0"
              max="100"
              data-testid="data-bins"
              value={project.chart.bins}
              oninput={(event) => (project.chart.bins = Number(event.currentTarget.value) || 0)}
            />
          </label>
        {/if}
        <label class="dt-field">
          <span>{m.dataChartTitleLabel()}</span>
          <input
            class="pix-input"
            value={project.chart.title}
            placeholder={m.dataChartTitlePlaceholder()}
            oninput={(event) => (project.chart.title = (event.target as HTMLInputElement).value)}
          />
        </label>
        <div class="dt-row">
          <label class="dt-field dt-half">
            <span>{m.dataXLabel()}</span>
            <input
              class="pix-input"
              value={project.chart.xLabel}
              placeholder={defaultXLabel()}
              oninput={(event) => (project.chart.xLabel = (event.target as HTMLInputElement).value)}
            />
          </label>
          <label class="dt-field dt-half">
            <span>{m.dataYLabel()}</span>
            <input
              class="pix-input"
              value={project.chart.yLabel}
              placeholder={defaultYLabel()}
              oninput={(event) => (project.chart.yLabel = (event.target as HTMLInputElement).value)}
            />
          </label>
        </div>
      </section>

      <section class="dt-section">
        <h3>{m.dataAuditTitle()}</h3>
        {#if project.audit.length}
          <ol class="dt-audit" data-testid="data-audit">
            {#each project.audit.slice(-8).reverse() as entry, index (entry.at + index)}
              <li>
                <span class="dt-dim">{new Date(entry.at).toLocaleTimeString()}</span>
                {entry.action} · {entry.detail}
              </li>
            {/each}
          </ol>
        {:else}
          <p class="dt-dim">{m.dataAuditEmpty()}</p>
        {/if}
      </section>

      <section class="dt-section">
        <h3>{m.dataVersionsTitle()}</h3>
        <label class="dt-field">
          <span>{m.dataRevisionNote()}</span>
          <input
            class="pix-input"
            data-testid="data-revision-note"
            value={revisionNote}
            placeholder={m.dataRevisionNotePlaceholder()}
            oninput={(event) => (revisionNote = event.currentTarget.value)}
          />
        </label>
        <button class="pix-btn" data-testid="data-save-revision" onclick={saveRevision}>
          {m.dataSaveRevision()}
        </button>
        {#if project.revisions.length}
          <ul class="dt-revisions" data-testid="data-revisions">
            {#each project.revisions.slice().reverse() as revision (revision.id)}
              <li>
                <span class="dt-dim">{new Date(revision.at).toLocaleString()}</span>
                {#if revision.note}<span>{revision.note}</span>{/if}
                <div class="dt-row">
                  <button
                    class="pix-btn-reset dt-link"
                    data-testid="data-diff-{revision.id}"
                    onclick={() => compareRevision(revision)}
                  >
                    {m.dataCompare()}
                  </button>
                  <button
                    class="pix-btn-reset dt-link"
                    data-testid="data-restore-{revision.id}"
                    onclick={() => applyRevision(revision)}
                  >
                    {m.dataRestore()}
                  </button>
                </div>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="dt-dim">{m.dataNoVersions()}</p>
        {/if}
        {#if revisionDiff}
          <div class="dt-table-wrap" data-testid="data-diff">
            <table class="dt-table">
              <thead>
                <tr>
                  <th>{m.dataDiffField()}</th>
                  <th>{m.dataDiffBefore()}</th>
                  <th>{m.dataDiffAfter()}</th>
                </tr>
              </thead>
              <tbody>
                {#each revisionDiff.rows as row (row.field)}
                  <tr>
                    <td>{row.field}</td>
                    <td>{row.before}</td>
                    <td>{row.after}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
        <div class="dt-row dt-row-wrap">
          <button class="pix-btn" data-testid="data-export-history" onclick={exportHistory} disabled={busy}>
            {m.dataExportHistory()}
          </button>
        </div>
      </section>

      <section class="dt-section">
        <h3>{m.dataExportTitle()}</h3>
        <div class="dt-row dt-row-wrap">
          <button class="pix-btn" data-testid="data-export-svg" onclick={exportSvg} disabled={busy}>{m.dataExportSvg()}</button>
          <button class="pix-btn" data-testid="data-export-png" onclick={exportPng} disabled={busy}>{m.dataExportPng()}</button>
          <button class="pix-btn" data-testid="data-export-csv" onclick={exportCsv} disabled={busy}>{m.dataExportCsv()}</button>
          <button class="pix-btn" data-testid="data-copy-figure" onclick={copyFigure} disabled={busy}>
            {m.dataCopyFigure()}
          </button>
          <button class="pix-btn" data-testid="data-export-batch" onclick={exportBatch} disabled={busy}>
            {m.dataExportBatch()}
          </button>
          <button class="pix-btn" data-testid="data-send-to-figure" onclick={sendToFigure} disabled={busy}>
            {m.dataSendToFigure()}
          </button>
          <button class="pix-btn" data-testid="data-export-json" onclick={exportJson} disabled={busy}>{m.dataExportJson()}</button>
          <button class="pix-btn" data-testid="data-doc-save" onclick={saveDocument} disabled={busy}>
            {m.dataDocSave()}
          </button>
          <button class="pix-btn" data-testid="data-doc-open" onclick={openDocument} disabled={busy}>
            {m.dataDocOpen()}
          </button>
          <label class="pix-btn dt-file-btn">
            {m.dataImportProject()}
            <input
              type="file"
              accept={`.${DATA_FILE_EXTENSION},.json`}
              data-testid="data-import-project"
              onchange={onProjectFile}
              hidden
            />
          </label>
        </div>
      </section>
    </aside>

    <section class="dt-workspace">
      <div class="dt-tabs">
        <button class="dt-tab" class:active={activeTab === 'chart'} data-testid="data-tab-chart" onclick={() => (activeTab = 'chart')}>
          {m.dataTabChart()}
        </button>
        <button class="dt-tab" class:active={activeTab === 'stats'} data-testid="data-tab-stats" onclick={() => (activeTab = 'stats')}>
          {m.dataTabStats()}
        </button>
        <button class="dt-tab" class:active={activeTab === 'table'} data-testid="data-tab-table" onclick={() => (activeTab = 'table')}>
          {m.dataTabTable()}
        </button>
        <button class="dt-tab" class:active={activeTab === 'graph'} data-testid="data-tab-graph" onclick={() => (activeTab = 'graph')}>
          {m.dataTabGraph()}
        </button>
      </div>

      <div class="dt-scroll">
        {#if !hasTable}
          <p class="dt-empty">{m.dataEmptyHint()}</p>
        {:else if activeTab === 'chart'}
          {#if analyzing && !hasChart}
            <p class="dt-empty">{m.dataAnalyzing()}</p>
          {:else if hasChart}
            <div class="dt-chart" data-testid="data-chart" data-chart-kind={project.chart.kind}>
              {@html chartDoc.svg}
            </div>
          {:else}
            <p class="dt-empty">{m.dataChartEmpty()}</p>
          {/if}
          {#if analysisError}
            <p class="dt-error">{analysisError}</p>
          {/if}
        {:else if activeTab === 'stats'}
          {#if analysisError}
            <p class="dt-error">{analysisError}</p>
          {:else if !analysis}
            <p class="dt-empty">{m.dataNoStats()}</p>
          {:else}
            {#if warnings.length}
              <ul class="dt-warnings">
                {#each warnings as warning (warning)}
                  <li>{warning}</li>
                {/each}
              </ul>
            {/if}

            <h4>{m.dataDescriptive()}</h4>
            <div class="dt-table-wrap">
              <table class="dt-table">
                <thead>
                  <tr>
                    <th>{m.dataColGroup()}</th>
                    <th>n</th>
                    <th>{m.dataColMean()}</th>
                    <th>{m.dataColSd()}</th>
                    <th>{m.dataColSem()}</th>
                    <th>{m.dataColCi()}</th>
                    <th>{m.dataColMedian()}</th>
                    <th>{m.dataColIqr()}</th>
                    <th>{m.dataColRange()}</th>
                  </tr>
                </thead>
                <tbody>
                  {#each analysis.groups as group (group.name)}
                    <tr data-testid="data-stat-desc-{group.name}">
                      <td>{group.name}</td>
                      <td>{group.n}</td>
                      <td>{fmt(group.mean)}</td>
                      <td>{fmt(group.sd)}</td>
                      <td>{fmt(group.sem)}</td>
                      <td>{fmt(group.ci)}</td>
                      <td>{fmt(group.median)}</td>
                      <td>{fmt(group.q3 - group.q1)}</td>
                      <td>{fmt(group.min)}–{fmt(group.max)}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>

            {#if analysis.tests.length}
              <h4>{m.dataTests()}</h4>
              <div class="dt-table-wrap">
                <table class="dt-table">
                  <thead>
                    <tr>
                      <th>{m.dataColTest()}</th>
                      <th>{m.dataColStatistic()}</th>
                      <th>df</th>
                      <th>p</th>
                      <th>n</th>
                      <th>{m.dataColEffect()}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each analysis.tests as test (test.kind)}
                      <tr data-testid="data-stat-row-{test.kind}">
                        <td>
                          {testLabel(test.kind)}
                          {#if test.method}<span class="dt-dim"> · {test.method}</span>{/if}
                        </td>
                        <td>{fmt(test.statistic)}</td>
                        <td>{fmt(test.df)}</td>
                        <td>{fmtP(test.p)}</td>
                        <td>{test.n}</td>
                        <td>{fmt(test.effect)}</td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            {/if}

            {#if analysis.pairwise.length}
              <h4>{m.dataPairwise()}</h4>
              <div class="dt-table-wrap">
                <table class="dt-table">
                  <thead>
                    <tr>
                      <th>{m.dataColComparison()}</th>
                      <th>{m.dataColRaw()}</th>
                      <th>{m.dataColAdjusted()}</th>
                      <th>{m.dataColRaw()} (U)</th>
                      <th>{m.dataColAdjusted()} (U)</th>
                      <th>{m.dataPosthoc()}</th>
                      <th>{m.dataColAdjusted()}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each analysis.pairwise as pair (`${pair.a}-${pair.b}`)}
                      <tr>
                        <td>{pair.a} vs {pair.b}</td>
                        <td>{fmtP(pair.welchP)}</td>
                        <td>{fmtP(pair.welchPAdj)}</td>
                        <td>{fmtP(pair.mannP)}</td>
                        <td>{fmtP(pair.mannPAdj)}</td>
                        <td>{fmtP(pair.posthocP)}</td>
                        <td>{fmtP(pair.posthocPAdj)}</td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            {/if}

            {#if analysis.correlation}
              <h4>{m.dataCorrelation()}</h4>
              <div class="dt-table-wrap">
                <table class="dt-table">
                  <thead>
                    <tr>
                      <th>n</th>
                      <th>{m.dataColPearson()}</th>
                      <th>p</th>
                      <th>{m.dataColSpearman()}</th>
                      <th>p</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr data-testid="data-stat-row-correlation">
                      <td>{analysis.correlation.n}</td>
                      <td>{fmt(analysis.correlation.pearson)}</td>
                      <td>{fmtP(analysis.correlation.pearsonP)}</td>
                      <td>{fmt(analysis.correlation.spearman)}</td>
                      <td>{fmtP(analysis.correlation.spearmanP)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            {/if}

            {#if analysis.regression}
              <h4>{m.dataRegression()}</h4>
              <div class="dt-table-wrap">
                <table class="dt-table">
                  <thead>
                    <tr>
                      <th>{m.dataColSlope()}</th>
                      <th>{m.dataColIntercept()}</th>
                      <th>{m.dataColR2()}</th>
                      <th>{m.dataColSlopeCi()}</th>
                      <th>p</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr data-testid="data-stat-row-regression">
                      <td>{fmt(analysis.regression.slope)}</td>
                      <td>{fmt(analysis.regression.intercept)}</td>
                      <td>{fmt(analysis.regression.r2)}</td>
                      <td>{fmt(analysis.regression.slopeCiLow)} – {fmt(analysis.regression.slopeCiHigh)}</td>
                      <td>{fmtP(analysis.regression.slopeP)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            {/if}

            {#if analysis.survival}
              <h4>{m.dataSurvivalTitle()}</h4>
              <div class="dt-table-wrap">
                <table class="dt-table">
                  <thead>
                    <tr>
                      <th>{m.dataColGroup()}</th>
                      <th>n</th>
                      <th>{m.dataColEvents()}</th>
                      <th>{m.dataColMedianTime()}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each analysis.survival.groups as group (group.name)}
                      <tr data-testid="data-survival-group-{group.name}">
                        <td>{group.name}</td>
                        <td>{group.n}</td>
                        <td>{group.events}</td>
                        <td>{fmt(group.median)}</td>
                      </tr>
                    {/each}
                    {#each analysis.survival.tests as test (test.kind)}
                      <tr data-testid="data-stat-row-{test.kind}">
                        <td>{test.kind}</td>
                        <td>{fmt(test.statistic)}</td>
                        <td>df {fmt(test.df)}</td>
                        <td>{fmtP(test.p)}</td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
              {#if analysis.survival.cox.length}
                <div class="dt-table-wrap">
                  <table class="dt-table">
                    <thead>
                      <tr>
                        <th>{m.dataColCovariate()}</th>
                        <th>coef</th>
                        <th>SE</th>
                        <th>HR</th>
                        <th>95% CI</th>
                        <th>p</th>
                      </tr>
                    </thead>
                    <tbody>
                      {#each analysis.survival.cox as row (row.covariate)}
                        <tr>
                          <td>{row.covariate}</td>
                          <td>{fmt(row.coef)}</td>
                          <td>{fmt(row.se)}</td>
                          <td>{fmt(row.hr)}</td>
                          <td>{fmt(row.ciLow)} – {fmt(row.ciHigh)}</td>
                          <td>{fmtP(row.p)}</td>
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              {/if}
            {/if}

            {#if analysis.roc?.length}
              <h4>{m.dataRocTitle()}</h4>
              <div class="dt-table-wrap">
                <table class="dt-table">
                  <thead>
                    <tr>
                      <th>{m.dataColGroup()}</th>
                      <th>n</th>
                      <th>{m.dataColAuc()}</th>
                      <th>SE</th>
                      <th>95% CI</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each analysis.roc as curve (curve.name)}
                      <tr data-testid="data-roc-{curve.name}">
                        <td>{curve.name}</td>
                        <td>{curve.n}</td>
                        <td>{fmt(curve.auc)}</td>
                        <td>{fmt(curve.se)}</td>
                        <td>{fmt(curve.ciLow)} – {fmt(curve.ciHigh)}</td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            {/if}

            {#if analysis.bland}
              <h4>{m.dataBlandTitle()}</h4>
              <div class="dt-table-wrap">
                <table class="dt-table">
                  <thead>
                    <tr>
                      <th>n</th>
                      <th>{m.dataColBias()}</th>
                      <th>SD</th>
                      <th>{m.dataColLimitLow()}</th>
                      <th>{m.dataColLimitHigh()}</th>
                      <th>p</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr data-testid="data-stat-row-bland">
                      <td>{analysis.bland.n}</td>
                      <td>{fmt(analysis.bland.bias)}</td>
                      <td>{fmt(analysis.bland.sd)}</td>
                      <td>{fmt(analysis.bland.lower)}</td>
                      <td>{fmt(analysis.bland.upper)}</td>
                      <td>{fmtP(analysis.bland.slopeP)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            {/if}

            {#if analysis.nonlinear}
              <h4>{m.dataCurveTitle()} · {analysis.nonlinear.model}</h4>
              <div class="dt-table-wrap">
                <table class="dt-table">
                  <thead>
                    <tr>
                      <th>{m.dataColGroup()}</th>
                      <th>{m.dataColParameter()}</th>
                      <th>{m.dataColEstimate()}</th>
                      <th>SE</th>
                      <th>95% CI</th>
                      <th>{m.dataColR2()}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each analysis.nonlinear.fits as fit (fit.name)}
                      {#each fit.params as param (param.name)}
                        <tr data-testid="data-curve-{fit.name}-{param.name}">
                          <td>{fit.name}</td>
                          <td>{param.name}</td>
                          <td>{fmt(param.estimate)}</td>
                          <td>{fmt(param.se)}</td>
                          <td>{fmt(param.ciLow)} – {fmt(param.ciHigh)}</td>
                          <td>{fmt(fit.r2)}</td>
                        </tr>
                      {/each}
                    {/each}
                  </tbody>
                </table>
              </div>
              {#if analysis.nonlinear.fits.some((fit) => fit.inverse.length)}
                <div class="dt-table-wrap">
                  <table class="dt-table">
                    <thead>
                      <tr>
                        <th>{m.dataColGroup()}</th>
                        <th>{m.dataUnknownY()}</th>
                        <th>{m.dataUnknownX()}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {#each analysis.nonlinear.fits as fit (fit.name)}
                        {#each fit.inverse as point, index (`${fit.name}-${index}`)}
                          <tr data-testid="data-inverse-{fit.name}-{index}">
                            <td>{fit.name}</td>
                            <td>{fmt(point.y)}</td>
                            <td>{fmt(point.x)}</td>
                          </tr>
                        {/each}
                      {/each}
                    </tbody>
                  </table>
                </div>
              {/if}
            {/if}

            {#if analysis.pca}
              <h4>{m.dataPcaTitle()}</h4>
              <div class="dt-table-wrap">
                <table class="dt-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>{m.dataColExplained()}</th>
                      <th>{m.dataColCumulative()}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each analysis.pca.explained as value, index (index)}
                      <tr data-testid="data-pca-row-{index}">
                        <td>PC{index + 1}</td>
                        <td>{fmt(value * 100)}%</td>
                        <td>{fmt((analysis.pca?.cumulative[index] ?? 0) * 100)}%</td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            {/if}

            {#if analysis.clusters}
              <h4>{m.dataClusterTitle()}</h4>
              <p class="dt-dim">
                k = {analysis.clusters.k} · {m.dataColSilhouette()}
                {fmt(analysis.clusters.silhouette)}
              </p>
            {/if}

            {#if analysis.regressionModels}
              <h4>{m.dataModelTitle()} · {analysis.regressionModels.mode}</h4>
              <div class="dt-table-wrap">
                <table class="dt-table">
                  <thead>
                    <tr>
                      <th>{m.dataColParameter()}</th>
                      <th>{m.dataColEstimate()}</th>
                      <th>SE</th>
                      <th>p</th>
                      <th>95% CI</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each analysis.regressionModels.coefficients as coefficient (coefficient.name)}
                      <tr data-testid="data-model-row-{coefficient.name}">
                        <td>{coefficient.name}</td>
                        <td>{fmt(coefficient.estimate)}</td>
                        <td>{fmt(coefficient.se)}</td>
                        <td>{fmtP(coefficient.p)}</td>
                        <td>{fmt(coefficient.ciLow)} – {fmt(coefficient.ciHigh)}</td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            {/if}

            {#if analysis.tables.length}
              <h4>{m.dataTablesTitle()}</h4>
              {#each analysis.tables as table (table.id)}
                <div class="dt-table-wrap">
                  <table class="dt-table">
                    <thead>
                      <tr>
                        {#each table.columns as column (column)}
                          <th>{column}</th>
                        {/each}
                      </tr>
                    </thead>
                    <tbody>
                      {#each table.rows as row, rowIndex (rowIndex)}
                        <tr>
                          {#each row as cell, cellIndex (cellIndex)}
                            <td>{cell}</td>
                          {/each}
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              {/each}
            {/if}
          {/if}
        {:else if activeTab === 'table'}
          <p class="dt-dim">{m.dataTablePreview({ shown: previewRows.length, total: project.table.rows.length })}</p>
          <div class="dt-table-wrap" data-testid="data-table-preview">
            <table class="dt-table dt-preview">
              <thead>
                <tr>
                  <th>#</th>
                  {#each project.table.headers as header, index (index)}
                    <th>{header}</th>
                  {/each}
                </tr>
              </thead>
              <tbody>
                {#each previewRows as row, rowIndex (rowIndex)}
                  <tr>
                    <td class="dt-dim">{rowIndex + 1}</td>
                    {#each row as cell, cellIndex (cellIndex)}
                      <td class:dt-invalid={cellIsInvalid(cell, cellIndex)}>{cell}</td>
                    {/each}
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {:else}
          <div class="dt-graph" data-testid="data-graph">
            <div class="dt-graph-main">
              <div class="dt-graph-bar">
                <select class="pix-input" bind:value={graphAddKind} data-testid="data-graph-add-kind">
                  {#each graphKinds as kind (kind.id)}
                    <option value={kind.id}>{kind.label}</option>
                  {/each}
                </select>
                <button class="pix-btn" data-testid="data-graph-add" onclick={addGraphNode}>
                  {m.dataGraphAdd()}
                </button>
                {#if graphRunning}
                  <span class="dt-busy">{m.dataGraphRunning()}</span>
                {:else if graphCached}
                  <span class="dt-dim">{graphCached}/{project.graph.nodes.length}</span>
                {/if}
                {#if selectedFigure}
                  <span class="dt-graph-spacer"></span>
                  <button class="pix-btn" data-testid="data-graph-export-svg" onclick={exportGraphSvg} disabled={busy}>
                    {m.dataExportSvg()}
                  </button>
                  <button class="pix-btn" data-testid="data-graph-export-png" onclick={exportGraphPng} disabled={busy}>
                    {m.dataExportPng()}
                  </button>
                  <button class="pix-btn" data-testid="data-graph-send-figure" onclick={sendGraphFigure} disabled={busy}>
                    {m.dataSendToFigure()}
                  </button>
                {/if}
              </div>
              <GraphCanvas
                graph={project.graph}
                outputs={graphOutputs}
                errors={graphErrors}
                selected={graphSelected}
                running={graphRunning}
                onselect={(id) => (graphSelected = id)}
                ongraphchange={handleGraphChange}
              />
            </div>
            {#if selectedNode}
              <GraphInspector
                node={selectedNode}
                headers={selectedHeaders}
                output={graphOutputs.get(selectedNode.id)}
                error={graphErrors.get(selectedNode.id)}
                onconfig={updateNodeConfig}
                ontitle={updateNodeTitle}
                ondelete={deleteSelectedNode}
              />
            {:else}
              <p class="dt-graph-hint">{m.dataGraphEmpty()}</p>
            {/if}
          </div>
        {/if}
      </div>
    </section>
  </div>
</div>

<style>
  .data-tool {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--pix-bg);
    color: var(--pix-fg);
    font-family: var(--pix-font);
  }

  .dt-toolbar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 6px 12px;
    border-bottom: 2px solid var(--pix-border);
    background: var(--pix-bg-2);
    flex: 0 0 auto;
  }

  .dt-brand {
    font-size: 11px;
    font-weight: bold;
    color: var(--pix-purple);
    white-space: nowrap;
  }

  .dt-inline-field {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 10px;
    color: var(--pix-fg-dim);
  }

  .dt-title-field {
    flex: 1;
    min-width: 160px;
  }

  .dt-title-field .pix-input {
    width: 100%;
  }

  .dt-stats,
  .dt-dim {
    font-size: 10px;
    color: var(--pix-fg-dim);
    white-space: nowrap;
  }

  .dt-busy {
    font-size: 10px;
    color: var(--pix-cyan);
  }

  .dt-warn {
    font-size: 10px;
    color: var(--pix-accent);
  }

  .dt-shell {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
  }

  .dt-side {
    flex: 0 0 328px;
    min-height: 0;
    overflow-y: auto;
    border-right: 2px solid var(--pix-border);
    background: var(--pix-bg-2);
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .dt-section {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 8px;
    border: 1px solid var(--pix-border);
    background: var(--pix-bg-3);
  }

  .dt-section h3 {
    margin: 0;
    font-size: 10px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--pix-cyan);
  }

  .dt-paste {
    min-height: 96px;
    resize: vertical;
    font-size: 11px;
    font-family: var(--pix-font);
  }

  .dt-row {
    display: flex;
    gap: 6px;
    align-items: center;
  }

  .dt-row-wrap {
    flex-wrap: wrap;
  }

  .dt-file-btn {
    position: relative;
    cursor: pointer;
    font-size: 10px;
  }

  .dt-link {
    color: var(--pix-cyan);
    font-size: 10px;
    text-decoration: underline;
  }

  .dt-source {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dt-seg {
    display: flex;
    border: 1px solid var(--pix-border);
  }

  .dt-seg-btn {
    flex: 1;
    padding: 3px 4px;
    font-size: 10px;
    background: var(--pix-bg-2);
    color: var(--pix-fg-dim);
    border: 0;
    border-right: 1px solid var(--pix-border);
    cursor: pointer;
    font-family: var(--pix-font);
  }

  .dt-seg-btn:last-child {
    border-right: 0;
  }

  .dt-seg-btn.active {
    background: var(--pix-purple);
    color: #12121a;
    font-weight: bold;
  }

  .dt-field {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 10px;
    color: var(--pix-fg-dim);
    flex: 1;
  }

  .dt-field-inline {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }

  .dt-field-inline .pix-input {
    width: 120px;
  }

  .dt-half {
    min-width: 0;
  }

  .dt-checks {
    display: flex;
    flex-direction: column;
    gap: 3px;
    max-height: 150px;
    overflow-y: auto;
  }

  .dt-check {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 10px;
    color: var(--pix-fg);
  }

  .dt-revisions {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 4px 0;
    padding: 0;
    list-style: none;
    max-height: 170px;
    overflow-y: auto;
    font-size: 9.5px;
  }

  .dt-revisions li {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 3px 5px;
    border: 1px solid var(--pix-border);
    border-radius: 3px;
  }

  .dt-audit {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
    padding-left: 14px;
    font-size: 9.5px;
    color: var(--pix-fg);
    max-height: 120px;
    overflow-y: auto;
  }

  .dt-sheets {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 4px;
  }

  .dt-palettes {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    max-height: 168px;
    overflow-y: auto;
  }

  .dt-palette {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 4px 5px;
    border: 1px solid var(--pix-border);
    border-radius: 4px;
    background: var(--pix-bg);
    cursor: pointer;
    text-align: left;
  }

  .dt-palette.active {
    border-color: var(--pix-accent);
    box-shadow: 0 0 0 1px var(--pix-accent) inset;
  }

  .dt-swatches {
    display: flex;
    gap: 2px;
  }

  .dt-swatch {
    width: 11px;
    height: 11px;
    border-radius: 2px;
  }

  .dt-palette-label {
    font-size: 9px;
    color: var(--pix-fg-dim);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .dt-workspace {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .dt-tabs {
    display: flex;
    gap: 2px;
    padding: 6px 10px 0;
    border-bottom: 1px solid var(--pix-border);
    background: var(--pix-bg-2);
    flex: 0 0 auto;
  }

  .dt-tab {
    padding: 4px 12px;
    font-size: 10px;
    font-family: var(--pix-font);
    background: transparent;
    color: var(--pix-fg-dim);
    border: 1px solid transparent;
    border-bottom: 0;
    cursor: pointer;
  }

  .dt-tab.active {
    color: var(--pix-cyan);
    border-color: var(--pix-border);
    background: var(--pix-bg);
    font-weight: bold;
  }

  .dt-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 14px 16px 24px;
  }

  .dt-empty {
    color: var(--pix-fg-dim);
    font-size: 11px;
  }

  .dt-error {
    color: var(--pix-red);
    font-size: 11px;
  }

  .dt-chart {
    max-width: 960px;
    background: #ffffff;
    padding: 4px;
    border: 1px solid var(--pix-border);
  }

  .dt-chart :global(svg) {
    display: block;
    width: 100%;
    height: auto;
  }

  .dt-graph {
    display: flex;
    gap: 0;
    height: clamp(480px, 70vh, 760px);
    border: 1px solid var(--pix-border);
    border-radius: 10px;
    overflow: hidden;
    background: var(--pix-bg-2);
  }

  .dt-graph-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .dt-graph-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border-bottom: 1px solid var(--pix-border);
    flex: 0 0 auto;
  }

  .dt-graph-bar select {
    max-width: 170px;
  }

  .dt-graph-spacer {
    flex: 1;
  }

  .dt-graph-main :global(.gcanvas) {
    flex: 1;
    min-height: 0;
    border: none;
    border-radius: 0;
  }

  .dt-graph :global(.ginspector) {
    width: 340px;
    flex: 0 0 340px;
    box-sizing: border-box;
  }

  .dt-graph-hint {
    width: 340px;
    flex: 0 0 340px;
    box-sizing: border-box;
    margin: 0;
    padding: 14px;
    color: var(--pix-fg-dim);
    font-size: 12px;
    border-left: 1px solid var(--pix-border);
  }

  .dt-series {
    border: 1px solid var(--pix-border);
    border-radius: 6px;
    padding: 6px 8px;
  }

  .dt-series summary {
    cursor: pointer;
    font-size: 11px;
    color: var(--pix-fg-dim);
  }

  .dt-series-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 26px 46px 52px;
    gap: 5px;
    align-items: center;
    margin-top: 6px;
  }

  .dt-series-name {
    font-size: 11px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dt-series-color {
    width: 26px;
    height: 22px;
    padding: 0;
    border: 1px solid var(--pix-border);
    background: transparent;
    cursor: pointer;
  }

  .dt-series-marker,
  .dt-series-width {
    min-width: 0;
    padding: 2px 4px;
  }

  .dt-warnings {
    margin: 0 0 12px;
    padding-left: 18px;
    font-size: 10.5px;
    color: var(--pix-accent);
  }

  .dt-scroll h4 {
    margin: 16px 0 6px;
    font-size: 10px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--pix-fg-dim);
  }

  .dt-table-wrap {
    overflow: auto;
    max-height: 420px;
    border: 1px solid var(--pix-border);
  }

  .dt-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 10.5px;
  }

  .dt-table th,
  .dt-table td {
    padding: 3px 8px;
    border-bottom: 1px solid var(--pix-border);
    text-align: right;
    white-space: nowrap;
  }

  .dt-table th:first-child,
  .dt-table td:first-child {
    text-align: left;
  }

  .dt-table th {
    position: sticky;
    top: 0;
    background: var(--pix-bg-3);
    color: var(--pix-fg-dim);
    font-weight: normal;
  }

  .dt-preview td.dt-invalid {
    color: var(--pix-red);
    background: rgba(255, 93, 93, 0.08);
  }

  @media (max-width: 980px) {
    .dt-shell {
      flex-direction: column;
    }

    .dt-side {
      flex: 0 0 auto;
      max-height: 46vh;
      border-right: 0;
      border-bottom: 2px solid var(--pix-border);
    }

    .dt-title-field {
      display: none;
    }

    .dt-graph {
      flex-direction: column;
      height: auto;
    }

    .dt-graph-main {
      min-height: 460px;
    }

    .dt-graph :global(.ginspector),
    .dt-graph-hint {
      width: auto;
      flex: 0 0 auto;
      max-height: 40vh;
      border-left: 0;
      border-top: 1px solid var(--pix-border);
    }
  }
</style>
