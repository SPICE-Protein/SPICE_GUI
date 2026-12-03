<script lang="ts">
  // Form panel for the selected graph node. Every field edits the node config;
  // nothing here computes a statistic, so the canvas and the workbench always
  // show the same numbers.
  import { m } from './i18n';
  import type { GraphOutput } from './graphRun';
  import { PALETTES } from './palettes';
  import type {
    AggregateStatistic,
    DataChartKind,
    DataCorrection,
    DataErrorBar,
    DataGraphNode,
    DataMode,
    FilterCondition,
    FilterOperator,
    GraphChartNode,
    TransformOperation
  } from './types';

  interface Props {
    node: DataGraphNode;
    headers: string[];
    output?: GraphOutput;
    error?: string;
    onconfig: (config: Record<string, unknown>) => void;
    ontitle: (title: string) => void;
    ondelete: () => void;
  }

  let { node, headers, output, error, onconfig, ontitle, ondelete }: Props = $props();

  function patch(values: Record<string, unknown>): void {
    onconfig({ ...(node.config as Record<string, unknown>), ...values });
  }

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

  const filterOps: Array<{ id: FilterOperator; label: string }> = [
    { id: 'eq', label: '=' },
    { id: 'ne', label: '≠' },
    { id: 'gt', label: '>' },
    { id: 'gte', label: '≥' },
    { id: 'lt', label: '<' },
    { id: 'lte', label: '≤' },
    { id: 'contains', label: m.dataGraphOpContains() },
    { id: 'notContains', label: m.dataGraphOpNotContains() },
    { id: 'empty', label: m.dataGraphOpEmpty() },
    { id: 'notEmpty', label: m.dataGraphOpNotEmpty() },
    { id: 'between', label: m.dataGraphOpBetween() },
    { id: 'in', label: m.dataGraphOpIn() }
  ];

  const transformOps: Array<{ id: TransformOperation; label: string }> = [
    { id: 'log10', label: 'log₁₀' },
    { id: 'ln', label: 'ln' },
    { id: 'log2', label: 'log₂' },
    { id: 'sqrt', label: '√' },
    { id: 'exp', label: 'exp' },
    { id: 'square', label: 'x²' },
    { id: 'abs', label: '|x|' },
    { id: 'reciprocal', label: '1/x' },
    { id: 'zscore', label: m.dataGraphOpZscore() },
    { id: 'minmax', label: m.dataGraphOpMinmax() },
    { id: 'percent', label: m.dataGraphOpPercent() },
    { id: 'logit', label: 'logit' }
  ];

  const allStats: AggregateStatistic[] = ['n', 'mean', 'sd', 'sem', 'median', 'q1', 'q3', 'min', 'max', 'sum'];

  function cell(event: Event): string {
    return (event.currentTarget as HTMLInputElement | HTMLSelectElement).value;
  }

  function chartNode(): GraphChartNode | null {
    return node.kind === 'chart' ? node : null;
  }

  function chartPatch(values: Record<string, unknown>): void {
    const entry = chartNode();
    if (!entry) return;
    patch({ chart: { ...entry.config.chart, ...values } });
  }

  function mappingPatch(values: Record<string, unknown>): void {
    const entry = chartNode();
    if (!entry) return;
    patch({ mapping: { ...entry.config.mapping, ...values } });
  }

  function toggleMappingColumn(name: string): void {
    const entry = chartNode();
    if (!entry) return;
    const selected = entry.config.mapping.selectedColumns;
    mappingPatch({
      selectedColumns: selected.includes(name)
        ? selected.filter((value) => value !== name)
        : [...selected, name]
    });
  }

  function setCondition(index: number, values: Partial<FilterCondition>): void {
    if (node.kind !== 'filter') return;
    const conditions = node.config.conditions.map((condition, position) =>
      position === index ? { ...condition, ...values } : condition
    );
    patch({ conditions });
  }

  function addCondition(): void {
    if (node.kind !== 'filter') return;
    patch({
      conditions: [
        ...node.config.conditions,
        { column: headers[0] ?? '', op: 'notEmpty', value: '', value2: '' }
      ]
    });
  }

  function removeCondition(index: number): void {
    if (node.kind !== 'filter') return;
    patch({ conditions: node.config.conditions.filter((_, position) => position !== index) });
  }

  function toggleStat(statistic: AggregateStatistic): void {
    if (node.kind !== 'aggregate') return;
    const stats = node.config.stats.includes(statistic)
      ? node.config.stats.filter((value) => value !== statistic)
      : [...node.config.stats, statistic];
    patch({ stats });
  }

  function togglePredictor(name: string): void {
    const entry = chartNode();
    if (!entry) return;
    const list = entry.config.mapping.predictorColumns;
    mappingPatch({
      predictorColumns: list.includes(name) ? list.filter((value) => value !== name) : [...list, name]
    });
  }

  function toggleCovariate(name: string): void {
    const entry = chartNode();
    if (!entry) return;
    const list = entry.config.covariates;
    patch({ covariates: list.includes(name) ? list.filter((value) => value !== name) : [...list, name] });
  }
</script>

<div class="ginspector" data-testid="data-graph-inspector">
  <header>
    <input
      class="pix-input ginspector-title"
      value={node.title}
      placeholder={m.dataGraphNodeTitlePlaceholder()}
      data-testid="data-graph-node-title"
      oninput={(event) => ontitle(cell(event))}
    />
    <button type="button" class="ginspector-delete" title={m.dataGraphDelete()} onclick={ondelete}>✕</button>
  </header>

  {#if error}
    <p class="ginspector-error">{error}</p>
  {/if}

  {#if node.kind === 'source'}
    <p class="ginspector-hint">{m.dataGraphSourceHint()}</p>
    <div class="ginspector-field">
      <span>{m.dataGraphColumns()}</span>
      <div class="ginspector-checks">
        {#each headers as header, index (header + index)}
          <label class="ginspector-check">
            <input
              type="checkbox"
              checked={node.config.columns.length === 0 || node.config.columns.includes(index)}
              onchange={() => {
                const current = node.config.columns.length === 0
                  ? headers.map((_, position) => position)
                  : node.config.columns;
                const next = current.includes(index)
                  ? current.filter((value) => value !== index)
                  : [...current, index].sort((a, b) => a - b);
                patch({ columns: next.length === headers.length ? [] : next });
              }}
            />
            <span>{header}</span>
          </label>
        {/each}
      </div>
    </div>
    <div class="ginspector-row">
      <label class="ginspector-field">
        <span>{m.dataGraphOffset()}</span>
        <input
          class="pix-input"
          type="number"
          min="0"
          value={node.config.offset}
          oninput={(event) => patch({ offset: Number(cell(event)) || 0 })}
        />
      </label>
      <label class="ginspector-field">
        <span>{m.dataGraphLimit()}</span>
        <input
          class="pix-input"
          type="number"
          min="0"
          value={node.config.limit}
          oninput={(event) => patch({ limit: Number(cell(event)) || 0 })}
        />
      </label>
    </div>
  {:else if node.kind === 'filter'}
    <label class="ginspector-field">
      <span>{m.dataGraphMode()}</span>
      <select
        class="pix-input"
        value={node.config.mode}
        onchange={(event) => patch({ mode: cell(event) === 'any' ? 'any' : 'all' })}
      >
        <option value="all">{m.dataGraphAll()}</option>
        <option value="any">{m.dataGraphAny()}</option>
      </select>
    </label>
    {#each node.config.conditions as condition, index (index)}
      <div class="ginspector-condition" data-testid="data-graph-condition">
        <select
          class="pix-input ginspector-condition-column"
          value={condition.column}
          onchange={(event) => setCondition(index, { column: cell(event) })}
        >
          <option value="">—</option>
          {#each headers as header (header)}
            <option value={header}>{header}</option>
          {/each}
        </select>
        <select
          class="pix-input ginspector-condition-op"
          value={condition.op}
          onchange={(event) => setCondition(index, { op: cell(event) as FilterOperator })}
        >
          {#each filterOps as option (option.id)}
            <option value={option.id}>{option.label}</option>
          {/each}
        </select>
        <button
          type="button"
          class="ginspector-mini ginspector-condition-remove"
          title={m.dataGraphDelete()}
          onclick={() => removeCondition(index)}>✕</button
        >
        {#if !['empty', 'notEmpty'].includes(condition.op)}
          <input
            class="pix-input ginspector-condition-value"
            value={condition.value}
            placeholder={m.dataGraphConditionValue()}
            oninput={(event) => setCondition(index, { value: cell(event) })}
          />
        {/if}
        {#if condition.op === 'between'}
          <input
            class="pix-input ginspector-condition-value2"
            value={condition.value2}
            placeholder={m.dataGraphConditionValue2()}
            oninput={(event) => setCondition(index, { value2: cell(event) })}
          />
        {/if}
      </div>
    {/each}
    <button type="button" class="pix-btn ginspector-add" onclick={addCondition}>
      {m.dataGraphAddCondition()}
    </button>
  {:else if node.kind === 'compute'}
    <label class="ginspector-field">
      <span>{m.dataGraphColumnName()}</span>
      <input class="pix-input" value={node.config.name} oninput={(event) => patch({ name: cell(event) })} />
    </label>
    <label class="ginspector-field">
      <span>{m.dataGraphExpression()}</span>
      <textarea
        class="pix-input ginspector-script"
        rows="3"
        data-testid="data-graph-expression"
        value={node.config.expression}
        placeholder="(value - background) / 2"
        oninput={(event) => patch({ expression: cell(event) })}
      ></textarea>
    </label>
    <label class="ginspector-check">
      <input
        type="checkbox"
        checked={node.config.overwrite}
        onchange={(event) => patch({ overwrite: (event.currentTarget as HTMLInputElement).checked })}
      />
      <span>{m.dataGraphOverwrite()}</span>
    </label>
    <p class="ginspector-hint">{m.dataGraphExpressionHint()}</p>
  {:else if node.kind === 'transform'}
    <label class="ginspector-field">
      <span>{m.dataGraphColumns()}</span>
      <select class="pix-input" value={node.config.column} onchange={(event) => patch({ column: cell(event) })}>
        <option value="">—</option>
        {#each headers as header (header)}
          <option value={header}>{header}</option>
        {/each}
      </select>
    </label>
    <label class="ginspector-field">
      <span>{m.dataGraphTransformOp()}</span>
      <select class="pix-input" value={node.config.op} onchange={(event) => patch({ op: cell(event) as TransformOperation })}>
        {#each transformOps as option (option.id)}
          <option value={option.id}>{option.label}</option>
        {/each}
      </select>
    </label>
    <label class="ginspector-field">
      <span>{m.dataGraphGroupBy()}</span>
      <select class="pix-input" value={node.config.groupBy} onchange={(event) => patch({ groupBy: cell(event) })}>
        <option value="">{m.dataCorrectionNone()}</option>
        {#each headers as header (header)}
          <option value={header}>{header}</option>
        {/each}
      </select>
    </label>
    <div class="ginspector-row">
      <label class="ginspector-field">
        <span>{m.dataGraphOutput()}</span>
        <select class="pix-input" value={node.config.output} onchange={(event) => patch({ output: cell(event) === 'new' ? 'new' : 'replace' })}>
          <option value="replace">{m.dataGraphReplace()}</option>
          <option value="new">{m.dataGraphNewColumn()}</option>
        </select>
      </label>
      {#if node.config.output === 'new'}
        <label class="ginspector-field">
          <span>{m.dataGraphColumnName()}</span>
          <input class="pix-input" value={node.config.name} oninput={(event) => patch({ name: cell(event) })} />
        </label>
      {/if}
    </div>
  {:else if node.kind === 'aggregate'}
    <label class="ginspector-field">
      <span>{m.dataGraphGroupColumn()}</span>
      <select class="pix-input" value={node.config.groupColumn} onchange={(event) => patch({ groupColumn: cell(event) })}>
        <option value="">—</option>
        {#each headers as header (header)}
          <option value={header}>{header}</option>
        {/each}
      </select>
    </label>
    <label class="ginspector-field">
      <span>{m.dataGraphSeriesColumn()}</span>
      <select class="pix-input" value={node.config.seriesColumn} onchange={(event) => patch({ seriesColumn: cell(event) })}>
        <option value="">—</option>
        {#each headers as header (header)}
          <option value={header}>{header}</option>
        {/each}
      </select>
    </label>
    <label class="ginspector-field">
      <span>{m.dataGraphValueColumn()}</span>
      <select class="pix-input" value={node.config.valueColumn} onchange={(event) => patch({ valueColumn: cell(event) })}>
        <option value="">—</option>
        {#each headers as header (header)}
          <option value={header}>{header}</option>
        {/each}
      </select>
    </label>
    <div class="ginspector-field">
      <span>{m.dataGraphStats()}</span>
      <div class="ginspector-checks">
        {#each allStats as statistic (statistic)}
          <label class="ginspector-check">
            <input
              type="checkbox"
              checked={node.config.stats.includes(statistic)}
              onchange={() => toggleStat(statistic)}
            />
            <span>{statistic}</span>
          </label>
        {/each}
      </div>
    </div>
  {:else if node.kind === 'contingency'}
    <label class="ginspector-field">
      <span>{m.dataGraphRowColumn()}</span>
      <select class="pix-input" value={node.config.rowColumn} onchange={(event) => patch({ rowColumn: cell(event) })}>
        <option value="">—</option>
        {#each headers as header (header)}
          <option value={header}>{header}</option>
        {/each}
      </select>
    </label>
    <label class="ginspector-field">
      <span>{m.dataGraphColumnColumn()}</span>
      <select class="pix-input" value={node.config.columnColumn} onchange={(event) => patch({ columnColumn: cell(event) })}>
        <option value="">—</option>
        {#each headers as header (header)}
          <option value={header}>{header}</option>
        {/each}
      </select>
    </label>
    <label class="ginspector-check">
      <input type="checkbox" checked={node.config.correction} onchange={(event) => patch({ correction: (event.currentTarget as HTMLInputElement).checked })} />
      <span>{m.dataGraphYates()}</span>
    </label>
    <label class="ginspector-check">
      <input type="checkbox" checked={node.config.exact} onchange={(event) => patch({ exact: (event.currentTarget as HTMLInputElement).checked })} />
      <span>{m.dataGraphExact()}</span>
    </label>
    <label class="ginspector-check">
      <input type="checkbox" checked={node.config.paired} onchange={(event) => patch({ paired: (event.currentTarget as HTMLInputElement).checked })} />
      <span>{m.dataGraphPaired()}</span>
    </label>
    {#if output?.kind === 'table' && output.contingency}
      <div class="ginspector-table-wrap">
        <table class="ginspector-table">
          <thead>
            <tr>
              <th></th>
              {#each output.contingency.columnLabels as label, index (index)}
                <th>{label}</th>
              {/each}
              <th>Σ</th>
            </tr>
          </thead>
          <tbody>
            {#each output.contingency.rowLabels as label, row (row)}
              <tr>
                <th>{label}</th>
                {#each output.contingency.columnLabels as _, column (column)}
                  <td title={`expected ${output.contingency.expected[row]?.[column]?.toFixed(2) ?? '—'}`}>
                    {output.contingency.counts[row]?.[column] ?? 0}
                  </td>
                {/each}
                <td>{output.contingency.rowTotals[row] ?? 0}</td>
              </tr>
            {/each}
            <tr>
              <th>Σ</th>
              {#each output.contingency.columnTotals as total, index (index)}
                <td>{total}</td>
              {/each}
              <td>{output.contingency.total}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <dl class="ginspector-facts" data-testid="data-graph-contingency">
        {#if output.contingency.chiSquare}
          <dt>χ²</dt>
          <dd>{output.contingency.chiSquare.statistic.toFixed(3)} · p {output.contingency.chiSquare.p.toFixed(4)}</dd>
        {/if}
        {#if output.contingency.chiSquareYates}
          <dt>χ² Yates</dt>
          <dd>{output.contingency.chiSquareYates.statistic.toFixed(3)} · p {output.contingency.chiSquareYates.p.toFixed(4)}</dd>
        {/if}
        {#if output.contingency.fisher}
          <dt>Fisher</dt>
          <dd>p {output.contingency.fisher.p.toFixed(4)} · OR {output.contingency.fisher.oddsRatio.toFixed(3)}</dd>
        {/if}
        {#if output.contingency.mcnemar}
          <dt>McNemar</dt>
          <dd>χ² {output.contingency.mcnemar.statistic.toFixed(3)} · p {output.contingency.mcnemar.p.toFixed(4)}</dd>
        {/if}
        {#if output.contingency.mcnemarExactP !== null}
          <dt>McNemar exact</dt>
          <dd>p {output.contingency.mcnemarExactP.toFixed(4)}</dd>
        {/if}
        {#if output.contingency.cramersV !== null}
          <dt>Cramér's V</dt>
          <dd>{output.contingency.cramersV.toFixed(3)}</dd>
        {/if}
        {#if output.contingency.riskRatio}
          <dt>RR</dt>
          <dd>{output.contingency.riskRatio.estimate.toFixed(3)} ({output.contingency.riskRatio.ciLow.toFixed(3)}–{output.contingency.riskRatio.ciHigh.toFixed(3)})</dd>
        {/if}
        {#if output.contingency.oddsRatio}
          <dt>OR</dt>
          <dd>{output.contingency.oddsRatio.estimate.toFixed(3)} ({output.contingency.oddsRatio.ciLow.toFixed(3)}–{output.contingency.oddsRatio.ciHigh.toFixed(3)})</dd>
        {/if}
      </dl>
    {/if}
  {:else if node.kind === 'script'}
    <p class="ginspector-hint">{m.dataGraphScriptHint()}</p>
    <textarea
      class="pix-input ginspector-script"
      rows="12"
      spellcheck="false"
      data-testid="data-graph-script"
      value={node.config.script}
      oninput={(event) => patch({ script: cell(event) })}
    ></textarea>
    {#if output?.kind === 'table' && output.log?.length}
      <pre class="ginspector-logs">{output.log.join('\n')}</pre>
    {/if}
  {:else if node.kind === 'chart'}
    <label class="ginspector-field">
      <span>{m.dataChartType()}</span>
      <select
        class="pix-input"
        data-testid="data-graph-chart-kind"
        value={node.config.chart.kind}
        onchange={(event) => chartPatch({ kind: cell(event) as DataChartKind })}
      >
        {#each chartKinds as kind (kind.id)}
          <option value={kind.id}>{kind.label}</option>
        {/each}
      </select>
    </label>
    <div class="ginspector-row">
      <label class="ginspector-field">
        <span>{m.dataErrorBars()}</span>
        <select class="pix-input" value={node.config.chart.error} onchange={(event) => chartPatch({ error: cell(event) as DataErrorBar })}>
          <option value="sem">SEM</option>
          <option value="sd">SD</option>
          <option value="ci95">95% CI</option>
          <option value="none">{m.dataErrorNone()}</option>
        </select>
      </label>
      <label class="ginspector-field">
        <span>{m.dataGraphLegend()}</span>
        <select
          class="pix-input"
          value={node.config.chart.legendPosition}
          onchange={(event) => chartPatch({ legendPosition: cell(event) })}
        >
          <option value="right">{m.dataGraphLegendRight()}</option>
          <option value="top">{m.dataGraphLegendTop()}</option>
          <option value="bottom">{m.dataGraphLegendBottom()}</option>
          <option value="none">{m.dataGraphLegendNone()}</option>
        </select>
      </label>
    </div>
    <label class="ginspector-field">
      <span>{m.dataPalette()}</span>
      <select class="pix-input" value={node.config.chart.palette} onchange={(event) => chartPatch({ palette: cell(event) })}>
        {#each PALETTES as palette (palette.id)}
          <option value={palette.id}>{palette.label}</option>
        {/each}
      </select>
    </label>
    <div class="ginspector-checks">
      <label class="ginspector-check">
        <input type="checkbox" checked={node.config.chart.showPoints} onchange={() => chartPatch({ showPoints: !node.config.chart.showPoints })} />
        <span>{m.dataShowPoints()}</span>
      </label>
      <label class="ginspector-check">
        <input type="checkbox" checked={node.config.chart.showFit} onchange={() => chartPatch({ showFit: !node.config.chart.showFit })} />
        <span>{m.dataShowFit()}</span>
      </label>
      <label class="ginspector-check">
        <input type="checkbox" checked={node.config.chart.showCiBand} onchange={() => chartPatch({ showCiBand: !node.config.chart.showCiBand })} />
        <span>{m.dataShowBand()}</span>
      </label>
      <label class="ginspector-check">
        <input type="checkbox" checked={node.config.chart.showGrid} onchange={() => chartPatch({ showGrid: !node.config.chart.showGrid })} />
        <span>{m.dataShowGrid()}</span>
      </label>
    </div>
    <label class="ginspector-field">
      <span>{m.dataGraphMapping()}</span>
      <select
        class="pix-input"
        value={node.config.mapping.mode}
        onchange={(event) => mappingPatch({ mode: cell(event) as DataMode })}
      >
        <option value="long">{m.dataModeLong()}</option>
        <option value="wide">{m.dataModeWide()}</option>
        <option value="paired">{m.dataModePaired()}</option>
      </select>
    </label>
    {#if node.config.mapping.mode === 'wide'}
      <div class="ginspector-checks">
        {#each headers as header (header)}
          <label class="ginspector-check">
            <input
              type="checkbox"
              checked={node.config.mapping.selectedColumns.includes(header)}
              onchange={() => toggleMappingColumn(header)}
            />
            <span>{header}</span>
          </label>
        {/each}
      </div>
    {:else if node.config.mapping.mode === 'paired'}
      <div class="ginspector-row">
        <label class="ginspector-field">
          <span>A</span>
          <select class="pix-input" value={node.config.mapping.pairedA} onchange={(event) => mappingPatch({ pairedA: cell(event) })}>
            <option value="">—</option>
            {#each headers as header (header)}
              <option value={header}>{header}</option>
            {/each}
          </select>
        </label>
        <label class="ginspector-field">
          <span>B</span>
          <select class="pix-input" value={node.config.mapping.pairedB} onchange={(event) => mappingPatch({ pairedB: cell(event) })}>
            <option value="">—</option>
            {#each headers as header (header)}
              <option value={header}>{header}</option>
            {/each}
          </select>
        </label>
      </div>
    {:else}
      <div class="ginspector-row">
        <label class="ginspector-field">
          <span>{m.dataGraphValueColumn()}</span>
          <select class="pix-input" value={node.config.mapping.valueColumn} onchange={(event) => mappingPatch({ valueColumn: cell(event) })}>
            <option value="">—</option>
            {#each headers as header (header)}
              <option value={header}>{header}</option>
            {/each}
          </select>
        </label>
        <label class="ginspector-field">
          <span>{m.dataGraphGroupColumn()}</span>
          <select class="pix-input" value={node.config.mapping.groupColumn} onchange={(event) => mappingPatch({ groupColumn: cell(event) })}>
            <option value="">—</option>
            {#each headers as header (header)}
              <option value={header}>{header}</option>
            {/each}
          </select>
        </label>
      </div>
      <label class="ginspector-field">
        <span>X</span>
        <select class="pix-input" value={node.config.mapping.xColumn} onchange={(event) => mappingPatch({ xColumn: cell(event) })}>
          <option value="">—</option>
          {#each headers as header (header)}
            <option value={header}>{header}</option>
          {/each}
        </select>
      </label>
    {/if}
    <div class="ginspector-row">
      <label class="ginspector-field">
        <span>{m.dataAlpha()}</span>
        <input
          class="pix-input"
          type="number"
          min="0.001"
          max="0.5"
          step="0.001"
          value={node.config.tests.alpha}
          oninput={(event) => patch({ tests: { ...node.config.tests, alpha: Number(cell(event)) || 0.05 } })}
        />
      </label>
      <label class="ginspector-field">
        <span>{m.dataCorrection()}</span>
        <select
          class="pix-input"
          value={node.config.tests.correction}
          onchange={(event) => patch({ tests: { ...node.config.tests, correction: cell(event) as DataCorrection } })}
        >
          <option value="holm">{m.dataCorrectionHolm()}</option>
          <option value="bonferroni">{m.dataPosthocBonferroni()}</option>
          <option value="sidak">{m.dataPosthocSidak()}</option>
          <option value="fdr">FDR</option>
          <option value="none">{m.dataCorrectionNone()}</option>
        </select>
      </label>
    </div>
    <details class="ginspector-advanced">
      <summary>{m.dataGraphAdvanced()}</summary>
      <label class="ginspector-field">
        <span>{m.dataGraphEventColumn()}</span>
        <select class="pix-input" value={node.config.mapping.eventColumn} onchange={(event) => mappingPatch({ eventColumn: cell(event) })}>
          <option value="">—</option>
          {#each headers as header (header)}
            <option value={header}>{header}</option>
          {/each}
        </select>
      </label>
      <label class="ginspector-field">
        <span>{m.dataGraphTruthColumn()}</span>
        <select class="pix-input" value={node.config.mapping.truthColumn} onchange={(event) => mappingPatch({ truthColumn: cell(event) })}>
          <option value="">—</option>
          {#each headers as header (header)}
            <option value={header}>{header}</option>
          {/each}
        </select>
      </label>
      <div class="ginspector-field">
        <span>{m.dataGraphPredictors()}</span>
        <div class="ginspector-checks">
          {#each headers as header (header)}
            <label class="ginspector-check">
              <input
                type="checkbox"
                checked={node.config.mapping.predictorColumns.includes(header)}
                onchange={() => togglePredictor(header)}
              />
              <span>{header}</span>
            </label>
          {/each}
        </div>
      </div>
      <div class="ginspector-field">
        <span>{m.dataGraphCovariates()}</span>
        <div class="ginspector-checks">
          {#each headers as header (header)}
            <label class="ginspector-check">
              <input
                type="checkbox"
                checked={node.config.covariates.includes(header)}
                onchange={() => toggleCovariate(header)}
              />
              <span>{header}</span>
            </label>
          {/each}
        </div>
      </div>
    </details>
  {:else if node.kind === 'panel'}
    <label class="ginspector-field">
      <span>{m.dataGraphPanelColumns()}</span>
      <input
        class="pix-input"
        type="number"
        min="1"
        max="4"
        value={node.config.columns}
        oninput={(event) => patch({ columns: Math.min(4, Math.max(1, Number(cell(event)) || 1)) })}
      />
    </label>
    <label class="ginspector-field">
      <span>{m.dataGraphPanelGap()}</span>
      <input
        class="pix-input"
        type="number"
        min="0"
        max="64"
        value={node.config.gap}
        oninput={(event) => patch({ gap: Math.min(64, Math.max(0, Number(cell(event)) || 0)) })}
      />
    </label>
    <label class="ginspector-check">
      <input type="checkbox" checked={node.config.titles} onchange={(event) => patch({ titles: (event.currentTarget as HTMLInputElement).checked })} />
      <span>{m.dataGraphPanelTitles()}</span>
    </label>
  {/if}

  {#if output?.warnings.length}
    <ul class="ginspector-warnings">
      {#each output.warnings as warning (warning)}
        <li>{warning}</li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .ginspector {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px;
    overflow-x: hidden;
    overflow-y: auto;
    height: 100%;
    min-height: 0;
    box-sizing: border-box;
    border-left: 1px solid var(--pix-border, #2d3442);
    background: var(--pix-panel, #171b23);
  }
  header {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .ginspector-title {
    flex: 1;
    min-width: 0;
    font-weight: 600;
  }
  .ginspector-delete,
  .ginspector-mini {
    flex: 0 0 auto;
    border: 1px solid var(--pix-border, #2d3442);
    background: transparent;
    color: var(--pix-muted, #8b94a7);
    border-radius: 6px;
    cursor: pointer;
    padding: 2px 7px;
  }
  .ginspector-delete:hover,
  .ginspector-mini:hover {
    color: #ff8d85;
    border-color: #e5534b;
  }
  .ginspector-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 11.5px;
    color: var(--pix-muted, #8b94a7);
    flex: 1;
    min-width: 0;
  }
  .ginspector-row {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .ginspector-condition {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 92px 24px;
    gap: 4px;
    align-items: center;
    padding: 6px;
    border: 1px solid var(--pix-border, #2d3442);
    border-radius: 6px;
    background: var(--pix-bg, #0e1117);
  }
  .ginspector-condition-column {
    grid-column: 1;
    grid-row: 1;
  }
  .ginspector-condition-op {
    grid-column: 2;
    grid-row: 1;
  }
  .ginspector-condition-remove {
    grid-column: 3;
    grid-row: 1;
    padding: 2px 0;
  }
  .ginspector-condition-value,
  .ginspector-condition-value2 {
    grid-column: 1 / span 2;
  }
  .ginspector-condition-value {
    grid-row: 2;
  }
  .ginspector-condition-value2 {
    grid-row: 3;
  }
  .ginspector-checks {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
  }
  .ginspector-check {
    display: flex;
    gap: 5px;
    align-items: center;
    font-size: 11.5px;
    color: var(--pix-text, #e6e9ef);
  }
  .ginspector-script {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
    resize: vertical;
  }
  .ginspector-hint {
    margin: 0;
    font-size: 11px;
    color: var(--pix-muted, #8b94a7);
    line-height: 1.45;
  }
  .ginspector-error {
    margin: 0;
    color: #ff8d85;
    font-size: 12px;
  }
  .ginspector-table-wrap {
    overflow-x: auto;
  }
  .ginspector-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
  }
  .ginspector-table th,
  .ginspector-table td {
    border: 1px solid var(--pix-border, #2d3442);
    padding: 2px 6px;
    text-align: right;
    white-space: nowrap;
  }
  .ginspector-table thead th,
  .ginspector-table tbody th {
    color: var(--pix-muted, #8b94a7);
    font-weight: 500;
    text-align: left;
  }
  .ginspector-table tbody tr:last-child td {
    color: var(--pix-muted, #8b94a7);
  }
  .ginspector-facts {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 2px 10px;
    margin: 0;
    font-size: 12px;
  }
  .ginspector-facts dt {
    color: var(--pix-muted, #8b94a7);
  }
  .ginspector-facts dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  .ginspector-logs {
    margin: 0;
    max-height: 120px;
    overflow: auto;
    font-size: 11px;
    background: var(--pix-bg, #0e1117);
    border-radius: 6px;
    padding: 6px;
  }
  .ginspector-advanced summary {
    cursor: pointer;
    font-size: 12px;
    color: var(--pix-muted, #8b94a7);
  }
  .ginspector-advanced[open] {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .ginspector-warnings {
    margin: 0;
    padding-left: 16px;
    font-size: 11px;
    color: #e3b341;
  }
  .ginspector-add {
    align-self: flex-start;
  }
</style>