import { describe, expect, it } from 'vitest';
import type { DataAnalyzeResult } from '$lib/backend/types';
import { buildBatchDescriptivesCsv, buildBatchTestsCsv } from '$lib/tools/data/export';

function result(overrides: Partial<DataAnalyzeResult> = {}): DataAnalyzeResult {
  return {
    groups: [
      {
        name: 'control',
        n: 3,
        mean: 1.5,
        sd: 0.5,
        sem: 0.288675,
        ci: 1.242,
        median: 1.5,
        q1: 1.25,
        q3: 1.75,
        min: 1,
        max: 2,
        whiskerLow: 1,
        whiskerHigh: 2,
        outliers: []
      }
    ],
    tests: [
      {
        kind: 'kruskal-wallis',
        statistic: 7.2,
        df: 2,
        p: 0.003571,
        n: 9,
        effect: null,
        method: 'exact permutation (1680 assignments)'
      }
    ],
    pairwise: [],
    correlation: null,
    regression: null,
    band: [],
    histogram: null,
    violin: null,
    qq: null,
    matrixCorrelation: null,
    designMatrix: null,
    warnings: [],
    tables: [],
    annotations: [],
    survival: null,
    roc: null,
    bland: null,
    nonlinear: null,
    pca: null,
    clusters: null,
    regressionModels: null,
    ...overrides
  };
}

describe('buildBatchDescriptivesCsv', () => {
  it('writes one row per group with the table name first', () => {
    const csv = buildBatchDescriptivesCsv([
      { name: 'plate-a.csv', result: result() },
      { name: 'plate,b.csv', result: result() }
    ]);
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe('Table,Group,n,Mean,SD,SEM,CI half-width,Median,Q1,Q3,Min,Max');
    expect(lines[1].startsWith('plate-a.csv,control,3,1.5')).toBe(true);
    expect(lines[2].startsWith('"plate,b.csv",control,3,1.5')).toBe(true);
    expect(lines).toHaveLength(3);
  });
});

describe('buildBatchTestsCsv', () => {
  it('keeps the test method that produced the p value', () => {
    const csv = buildBatchTestsCsv([{ name: 'plate-a.csv', result: result() }]);
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe('Table,Test,Statistic,df,p,n,Effect size,Method');
    expect(lines[1]).toContain('kruskal-wallis');
    expect(lines[1]).toContain('exact permutation (1680 assignments)');
  });

  it('leaves the method empty when the test reports none', () => {
    const plain = result({
      tests: [{ kind: 'anova', statistic: 4, df: 2, p: 0.05, n: 9, effect: 0.4 }]
    });
    const csv = buildBatchTestsCsv([{ name: 'plate-a.csv', result: plain }]);
    expect(csv.trim().split('\n')[1].endsWith(',')).toBe(true);
  });
});
