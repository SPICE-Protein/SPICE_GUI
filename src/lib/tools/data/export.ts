// Text exports for Data Studio. Statistics always come from the Rust analysis;
// this module only serialises them, so a CSV can never disagree with the UI.
import type { DataAnalyzeResult } from '$lib/backend/types';
import { serializeDataProject } from './storage';
import type { DataProject } from './types';

function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function row(cells: Array<string | number | null | undefined>): string {
  return cells.map(csvCell).join(',');
}

function fixed(value: number | null | undefined, digits = 6): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? ''
    : value.toFixed(digits).replace(/\.?0+$/, '') || '0';
}

/** Slug used in export file names; falls back when the title is empty. */
export function fileBase(project: DataProject, fallback = 'data'): string {
  const base = project.title.trim() || project.source.name.replace(/\.[^.]+$/, '') || fallback;
  return base.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || fallback;
}

export function buildStatsCsv(project: DataProject, result: DataAnalyzeResult): string {
  const lines: string[] = [];
  lines.push(`# Data Studio statistics`);
  lines.push(`# Dataset,${csvCell(project.title || project.source.name || 'table')}`);
  lines.push(`# Exported,${new Date().toISOString()}`);
  lines.push('');

  lines.push('Descriptive statistics');
  lines.push(row(['Group', 'n', 'Mean', 'SD', 'SEM', 'CI half-width', 'Median', 'Q1', 'Q3', 'Min', 'Max']));
  for (const group of result.groups) {
    lines.push(
      row([
        group.name,
        group.n,
        fixed(group.mean),
        fixed(group.sd),
        fixed(group.sem),
        fixed(group.ci),
        fixed(group.median),
        fixed(group.q1),
        fixed(group.q3),
        fixed(group.min),
        fixed(group.max)
      ])
    );
  }
  lines.push('');

  if (result.tests.length) {
    lines.push('Tests');
    lines.push(row(['Test', 'Statistic', 'df', 'p', 'n', 'Effect size']));
    for (const test of result.tests) {
      lines.push(
        row([
          test.kind,
          fixed(test.statistic),
          fixed(test.df),
          fixed(test.p),
          test.n,
          fixed(test.effect)
        ])
      );
    }
    lines.push('');
  }

  if (result.pairwise.length) {
    lines.push('Pairwise comparisons');
    lines.push(
      row([
        'Comparison',
        'n A',
        'n B',
        'Welch p',
        'Welch p (Holm)',
        'Mann-Whitney p',
        'Mann-Whitney p (Holm)'
      ])
    );
    for (const pair of result.pairwise) {
      lines.push(
        row([
          `${pair.a} vs ${pair.b}`,
          pair.nA,
          pair.nB,
          fixed(pair.welchP),
          fixed(pair.welchPAdj),
          fixed(pair.mannP),
          fixed(pair.mannPAdj)
        ])
      );
    }
    lines.push('');
  }

  if (result.correlation) {
    lines.push('Correlation');
    lines.push(row(['n', 'Pearson r', 'Pearson p', 'Spearman rho', 'Spearman p']));
    lines.push(
      row([
        result.correlation.n,
        fixed(result.correlation.pearson),
        fixed(result.correlation.pearsonP),
        fixed(result.correlation.spearman),
        fixed(result.correlation.spearmanP)
      ])
    );
    lines.push('');
  }

  if (result.regression) {
    lines.push('Linear fit');
    lines.push(row(['Slope', 'Intercept', 'R2', 'Slope SE', 'Slope p', 'Slope CI low', 'Slope CI high', 'n']));
    lines.push(
      row([
        fixed(result.regression.slope),
        fixed(result.regression.intercept),
        fixed(result.regression.r2),
        fixed(result.regression.slopeSe),
        fixed(result.regression.slopeP),
        fixed(result.regression.slopeCiLow),
        fixed(result.regression.slopeCiHigh),
        result.regression.n
      ])
    );
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

export interface BatchTable {
  name: string;
  result: DataAnalyzeResult;
}

/** One tidy descriptive table across every table in a batch. */
export function buildBatchDescriptivesCsv(tables: BatchTable[]): string {
  const lines = ['Table,Group,n,Mean,SD,SEM,CI half-width,Median,Q1,Q3,Min,Max'];
  for (const table of tables) {
    for (const group of table.result.groups) {
      lines.push(
        row([
          table.name,
          group.name,
          group.n,
          fixed(group.mean),
          fixed(group.sd),
          fixed(group.sem),
          fixed(group.ci),
          fixed(group.median),
          fixed(group.q1),
          fixed(group.q3),
          fixed(group.min),
          fixed(group.max)
        ])
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

/** One tidy test table across every table in a batch, including the method. */
export function buildBatchTestsCsv(tables: BatchTable[]): string {
  const lines = ['Table,Test,Statistic,df,p,n,Effect size,Method'];
  for (const table of tables) {
    for (const test of table.result.tests) {
      lines.push(
        row([
          table.name,
          test.kind,
          fixed(test.statistic),
          fixed(test.df),
          fixed(test.p),
          test.n,
          fixed(test.effect),
          test.method ?? ''
        ])
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

export function buildProjectJson(project: DataProject): string {
  return serializeDataProject({ ...project, savedAt: new Date().toISOString() });
}
