import { describe, expect, it } from 'vitest';
import {
  CHART_HEIGHT,
  CHART_WIDTH,
  chartSummaryText,
  renderDataChart,
  type ChartInput,
  type ChartSummaryInput
} from '$lib/tools/data/charts';

function summary(name: string, mean: number, extra: Partial<ChartSummaryInput> = {}): ChartSummaryInput {
  return {
    name,
    n: 3,
    mean,
    sd: 0.4,
    sem: 0.2,
    ci: 0.5,
    median: mean,
    q1: mean - 0.3,
    q3: mean + 0.3,
    whiskerLow: mean - 0.8,
    whiskerHigh: mean + 0.8,
    outliers: [],
    ...extra
  };
}

function input(overrides: Partial<ChartInput> = {}): ChartInput {
  return {
    kind: 'bar',
    groups: [
      { name: 'ctl', values: [1, 2, 3] },
      { name: 'drug', values: [2, 3, 4] }
    ],
    summaries: [summary('ctl', 2), summary('drug', 3)],
    series: null,
    regression: null,
    band: [],
    histogram: null,
    error: 'sem',
    showPoints: false,
    showFit: false,
    showCiBand: false,
    title: '',
    xLabel: '',
    yLabel: '',
    ...overrides
  };
}

const count = (svg: string, pattern: RegExp): number => (svg.match(pattern) ?? []).length;

describe('renderDataChart', () => {
  it('emits a self-contained 900x480 SVG with no page classes', () => {
    const svg = renderDataChart(input()).svg;
    expect(svg.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" width="${CHART_WIDTH}" height="${CHART_HEIGHT}"`)).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg).not.toContain('class=');
    expect(svg).not.toContain('var(--');
  });

  it('draws one bar per summary and respects the error-bar switch', () => {
    const withoutErrors = renderDataChart(input({ error: 'none' })).svg;
    const withErrors = renderDataChart(input({ error: 'sem' })).svg;
    expect(count(withoutErrors, /<rect /g)).toBe(2);
    // Error bars use the text colour; grid and axis lines do not.
    expect(count(withoutErrors, /stroke="#1a1f2b" stroke-width="1.2"/g)).toBe(0);
    expect(count(withErrors, /stroke="#1a1f2b" stroke-width="1.2"/g)).toBe(6);
  });

  it('draws deterministic jittered points when showPoints is on', () => {
    const first = renderDataChart(input({ showPoints: true })).svg;
    const second = renderDataChart(input({ showPoints: true })).svg;
    expect(first).toBe(second);
    expect(count(first, /<circle /g)).toBe(6);
  });

  it('draws boxes, whisker caps and outliers', () => {
    const svg = renderDataChart(
      input({
        kind: 'box',
        summaries: [summary('ctl', 2, { outliers: [9] }), summary('drug', 3)]
      })
    ).svg;
    expect(count(svg, /<rect /g)).toBe(2);
    expect(count(svg, /<circle /g)).toBe(1);
  });

  it('draws the fit line and the confidence band for scatter charts', () => {
    const base = input({
      kind: 'scatter',
      series: [
        { name: 'ctl', points: [{ x: 0, y: 1 }, { x: 1, y: 2 }] },
        { name: 'drug', points: [{ x: 0, y: 2 }, { x: 1, y: 3 }, { x: 2, y: 4 }] }
      ],
      regression: { slope: 1, intercept: 1, xMin: 0, xMax: 2 },
      band: [
        { x: 0, y: 1, low: 0.5, high: 1.5 },
        { x: 1, y: 2, low: 1.5, high: 2.5 },
        { x: 2, y: 3, low: 2.5, high: 3.5 }
      ]
    });
    const plain = renderDataChart({ ...base, showFit: false, showCiBand: false }).svg;
    const full = renderDataChart({ ...base, showFit: true, showCiBand: true }).svg;
    expect(count(full, /<circle /g)).toBe(5);
    expect(plain).not.toContain('<polygon');
    expect(full).toContain('<polygon');
    expect(count(full, /<line /g)).toBe(count(plain, /<line /g) + 1);
    // Two series get a legend swatch each.
    expect(count(full, /<rect /g)).toBe(2);
  });

  it('connects sorted points in line charts', () => {
    const svg = renderDataChart(
      input({
        kind: 'line',
        series: [{ name: 'run', points: [{ x: 2, y: 3 }, { x: 0, y: 1 }, { x: 1, y: 2 }] }]
      })
    ).svg;
    expect(count(svg, /<path /g)).toBe(1);
    expect(svg).toContain('M');
    expect(count(svg, /<circle /g)).toBe(3);
  });

  it('draws histogram bars only for non-empty bins', () => {
    const svg = renderDataChart(
      input({
        kind: 'histogram',
        histogram: { edges: [0, 1, 2, 3], series: [{ name: 'ctl', counts: [2, 0, 1] }] },
        xLabel: '',
        yLabel: ''
      })
    ).svg;
    expect(count(svg, /<rect /g)).toBe(2);
    expect(svg).toContain('Value');
    expect(svg).toContain('Count');
  });

  it('falls back to an empty frame instead of throwing', () => {
    const bar = renderDataChart(input({ groups: [], summaries: [] }));
    expect(bar.svg.startsWith('<svg')).toBe(true);
    const scatter = renderDataChart(input({ kind: 'scatter', series: null }));
    expect(scatter.svg).toContain('<rect');
    const histogram = renderDataChart(input({ kind: 'histogram', histogram: null }));
    expect(histogram.svg.startsWith('<svg')).toBe(true);
  });

  it('escapes titles and axis labels', () => {
    const svg = renderDataChart(input({ title: 'a < b & "c"', yLabel: 'x > y' })).svg;
    expect(svg).toContain('a &lt; b &amp; &quot;c&quot;');
    expect(svg).toContain('x &gt; y');
  });
});

describe('renderDataChart chart families', () => {
  const densities = [
    { name: 'ctl', points: [{ x: 1, y: 0 }, { x: 2, y: 1 }, { x: 3, y: 0 }] },
    { name: 'drug', points: [{ x: 2, y: 0 }, { x: 3, y: 1 }, { x: 4, y: 0 }] }
  ];

  it('uses the selected journal palette and falls back to it for group colours', () => {
    const npg = renderDataChart(input({ palette: 'npg' })).svg;
    const jama = renderDataChart(input({ palette: 'jama' })).svg;
    expect(npg).toContain('#E64B35');
    expect(jama).toContain('#374E55');
    expect(npg).not.toBe(jama);
  });

  it('draws significance brackets with stars, p values or both', () => {
    const annotations = [
      { a: 0, b: 1, aLabel: 'ctl', bLabel: 'drug', p: 0.012, stars: '*', method: 'Welch' }
    ];
    const stars = renderDataChart(input({ annotations, brackets: 'all' })).svg;
    const withP = renderDataChart(input({ annotations, brackets: 'all', bracketStyle: 'p' })).svg;
    const both = renderDataChart(input({ annotations, brackets: 'all', bracketStyle: 'both' })).svg;
    const off = renderDataChart(input({ annotations, brackets: 'none' })).svg;
    expect(stars).toContain('>*</text>');
    expect(withP).toContain('p = 0.012');
    expect(both).toContain('* 0.012');
    expect(off).not.toContain('>*</text>');
  });

  it('skips non-significant brackets unless showNs is on', () => {
    const annotations = [
      { a: 0, b: 1, aLabel: 'ctl', bLabel: 'drug', p: 0.4, stars: 'ns', method: 'Welch' }
    ];
    const auto = renderDataChart(input({ annotations })).svg;
    const shown = renderDataChart(input({ annotations, showNs: true })).svg;
    expect(auto).not.toContain('>ns</text>');
    expect(shown).toContain('>ns</text>');
  });

  it('draws violin densities, raincloud points and strip marks', () => {
    const violin = renderDataChart(input({ kind: 'violin', violin: densities })).svg;
    const raincloud = renderDataChart(input({ kind: 'raincloud', violin: densities, showPoints: true })).svg;
    const strip = renderDataChart(input({ kind: 'strip' })).svg;
    expect(count(violin, /<polygon /g)).toBe(2);
    expect(count(raincloud, /<polygon /g)).toBe(2);
    expect(count(raincloud, /<circle /g)).toBe(6);
    expect(count(strip, /<circle /g)).toBe(6);
  });

  it('draws survival steps with censoring ticks and the log-rank p', () => {
    const svg = renderDataChart(
      input({
        kind: 'survival',
        survival: {
          groups: [
            { name: 'ctl', n: 5, events: 3, median: 4, steps: [{ time: 1, survival: 0.8, low: 0.6, high: 1 }, { time: 3, survival: 0.5, low: 0.2, high: 0.8 }], censored: [2] },
            { name: 'drug', n: 5, events: 1, median: null, steps: [{ time: 2, survival: 0.9, low: 0.7, high: 1 }], censored: [] }
          ],
          tests: [{ kind: 'log-rank', statistic: 1.4, df: 1, p: 0.24 }]
        }
      })
    ).svg;
    expect(count(svg, /<path /g)).toBe(2);
    expect(svg).toContain('log-rank');
    expect(svg).toContain('p = 0.240');
  });

  it('draws ROC curves and Bland–Altman limits', () => {
    const roc = renderDataChart(
      input({
        kind: 'roc',
        roc: [
          {
            name: 'score',
            n: 10,
            positives: 5,
            auc: 0.82,
            se: 0.07,
            ciLow: 0.68,
            ciHigh: 0.96,
            points: [{ fpr: 0, tpr: 0 }, { fpr: 0.2, tpr: 0.6 }, { fpr: 1, tpr: 1 }],
            cutoffs: []
          }
        ]
      })
    ).svg;
    expect(roc).toContain('AUC 0.82');
    const bland = renderDataChart(
      input({
        kind: 'blandAltman',
        bland: {
          n: 3,
          bias: 0.5,
          sd: 0.2,
          lower: 0.1,
          upper: 0.9,
          points: [
            { mean: 1, diff: 0.4, label: '' },
            { mean: 2, diff: 0.6, label: '' },
            { mean: 3, diff: 0.5, label: '' }
          ]
        }
      })
    ).svg;
    expect(count(bland, /stroke-dasharray="4 3"/g)).toBe(2);
    expect(count(bland, /<circle /g)).toBe(3);
  });

  it('draws the dose–response fit and the ED50 marker', () => {
    const svg = renderDataChart(
      input({
        kind: 'doseResponse',
        series: [{ name: 'drug', points: [{ x: 0.1, y: 1 }, { x: 1, y: 5 }, { x: 10, y: 9 }] }],
        nonlinear: {
          model: '4pl',
          fits: [
            {
              name: 'drug',
              model: '4pl',
              curve: [{ x: 0.1, y: 1 }, { x: 1, y: 5 }, { x: 10, y: 9 }],
              ed50: 1.2,
              r2: 0.99,
              params: [{ name: 'EC50', estimate: 1.2, se: 0.1 }]
            }
          ]
        }
      })
    ).svg;
    expect(svg).toContain('ED50');
    expect(count(svg, /<path /g)).toBe(1);
  });

  it('draws PCA biplot arrows, scree bars, heatmap cells and dendrograms', () => {
    const pca = {
      names: ['A', 'B'],
      explained: [0.6, 0.25, 0.1],
      cumulative: [0.6, 0.85, 0.95],
      loadings: [
        [0.8, 0.2],
        [-0.5, 0.7]
      ],
      scores: [
        [1, 2],
        [-1, -2],
        [0.5, -0.5]
      ]
    };
    const biplot = renderDataChart(input({ kind: 'pcaBiplot', pca })).svg;
    const scree = renderDataChart(input({ kind: 'pcaScree', pca, showValues: true })).svg;
    expect(count(biplot, /<circle /g)).toBe(3);
    expect(biplot).toContain('PC1 60.0%');
    expect(count(scree, /<rect /g)).toBe(3);
    expect(scree).toContain('60.0%');

    const dendrogram = renderDataChart(
      input({
        kind: 'dendrogram',
        clusters: {
          k: 2,
          names: ['x', 'y'],
          centroids: [],
          assignments: [0, 1],
          silhouette: 0.62,
          dendrogram: [
            { a: 0, b: 1, distance: 1, size: 2 },
            { a: 2, b: 3, distance: 2, size: 3 }
          ]
        }
      })
    ).svg;
    expect(count(dendrogram, /<path /g)).toBe(2);
    expect(dendrogram).toContain('silhouette 0.620');

    const heatmap = renderDataChart(
      input({
        kind: 'heatmap',
        matrix: { names: ['a', 'b'], rows: [[1, 2], [3, 4]], labels: ['', ''] }
      })
    ).svg;
    expect(count(heatmap, /<rect /g)).toBe(4);
  });

  it('draws the correlation matrix and Q–Q points', () => {
    const correlation = renderDataChart(
      input({
        kind: 'correlation',
        matrix: { names: ['a', 'b'], rows: [[1, 2]], labels: [''] },
        matrixCorrelation: [
          [1, 0.5],
          [0.5, 1]
        ]
      })
    ).svg;
    expect(count(correlation, /<rect /g)).toBe(4);

    const qq = renderDataChart(
      input({
        kind: 'qq',
        qq: [
          { x: -1.2, y: 0.8 },
          { x: 0, y: 1.1 },
          { x: 1.2, y: 2.4 }
        ]
      })
    ).svg;
    expect(count(qq, /<circle /g)).toBe(3);
    expect(qq).toContain('Theoretical quantile');
  });

  it('draws ECDF steps and grouped and stacked design bars', () => {
    const ecdf = renderDataChart(input({ kind: 'ecdf' })).svg;
    expect(count(ecdf, /<path /g)).toBe(2);
    const design = input({
      kind: 'groupedBar',
      designMatrix: { factorA: ['wt', 'mut'], factorB: ['0h', '24h'], means: [[1, 2], [3, 4]] }
    });
    const grouped = renderDataChart(design).svg;
    const stacked = renderDataChart({ ...design, kind: 'stackedBar' }).svg;
    expect(count(grouped, /<rect /g)).toBe(6);
    expect(count(stacked, /<rect /g)).toBe(6);
  });
});

describe('chartSummaryText', () => {
  it('names the plotted quantity', () => {
    expect(
      chartSummaryText(
        input({
          kind: 'scatter',
          series: [{ name: 'a', points: [{ x: 0, y: 1 }, { x: 1, y: 2 }] }]
        })
      )
    ).toContain('2');
    expect(chartSummaryText(input())).toContain('2');
  });
});
