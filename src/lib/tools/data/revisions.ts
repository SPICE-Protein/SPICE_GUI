// Local revision history for Data Studio.
//
// A revision is a compact snapshot of everything that reproduces the numbers
// (table, mapping, settings) without the audit trail or earlier revisions, so
// history cannot grow quadratically. Snapshots live only in the project file.
import { normalizeDataProject, type DataProject, type DataRevision } from './types';

/** Snapshots are capped so history cannot exhaust local storage. */
export const MAX_REVISIONS = 12;
export const MAX_HISTORY_BYTES = 8_000_000;

function hash(text: string): string {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return (value >>> 0).toString(36);
}

/** The part of a project a revision stores: everything that changes numbers. */
export function snapshotOf(project: DataProject): string {
  return JSON.stringify({
    title: project.title,
    caption: project.caption,
    source: project.source,
    table: project.table,
    view: project.view,
    chart: project.chart,
    tests: project.tests,
    analysis: project.analysis
  });
}

export function makeRevision(project: DataProject, note: string): DataRevision {
  const snapshot = snapshotOf(project);
  return {
    id: `${Date.now().toString(36)}-${hash(snapshot)}`,
    at: new Date().toISOString(),
    note: note.trim(),
    snapshot
  };
}

/**
 * Append a revision, dropping the oldest entries until the history fits its
 * count and byte budgets. A revision identical to the newest one is skipped.
 */
export function appendRevision(project: DataProject, revision: DataRevision): boolean {
  const newest = project.revisions[project.revisions.length - 1];
  // Re-saving the same content with the same note is a no-op; a new note on
  // unchanged content is still worth recording.
  if (newest && newest.snapshot === revision.snapshot && newest.note === revision.note) return false;
  project.revisions.push(revision);
  let bytes = project.revisions.reduce((sum, entry) => sum + entry.snapshot.length, 0);
  while (project.revisions.length > MAX_REVISIONS || (bytes > MAX_HISTORY_BYTES && project.revisions.length > 1)) {
    const removed = project.revisions.shift();
    bytes -= removed ? removed.snapshot.length : 0;
  }
  return true;
}

/** Rebuild a project from a revision, keeping the audit trail and history. */
export function restoreRevision(project: DataProject, revision: DataRevision): DataProject | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(revision.snapshot);
  } catch {
    return null;
  }
  const restored = normalizeDataProject({
    format: 'SPICE_DATA',
    version: 2,
    ...(parsed as Record<string, unknown>),
    audit: project.audit,
    revisions: project.revisions
  });
  if (!restored) return null;
  restored.audit.push({
    at: new Date().toISOString(),
    action: 'restore',
    detail: `${revision.at}${revision.note ? ` · ${revision.note}` : ''}`
  });
  return restored;
}

export interface RevisionDiffRow {
  field: string;
  before: string;
  after: string;
}

function fieldChanges(
  rows: RevisionDiffRow[],
  label: string,
  before: unknown,
  after: unknown
): void {
  const left = JSON.stringify(before ?? null);
  const right = JSON.stringify(after ?? null);
  if (left !== right) rows.push({ field: label, before: left, after: right });
}

/** Structural difference between a stored snapshot and the current project. */
export function diffProject(project: DataProject, snapshot: string): RevisionDiffRow[] {
  let parsed: DataProject | null = null;
  try {
    parsed = normalizeDataProject({
      format: 'SPICE_DATA',
      version: 2,
      ...(JSON.parse(snapshot) as Record<string, unknown>)
    });
  } catch {
    return [{ field: 'snapshot', before: 'unreadable', after: 'current' }];
  }
  if (!parsed) return [{ field: 'snapshot', before: 'unreadable', after: 'current' }];

  const rows: RevisionDiffRow[] = [];
  fieldChanges(rows, 'title', parsed.title, project.title);
  fieldChanges(rows, 'source', parsed.source.name, project.source.name);
  fieldChanges(rows, 'rows', parsed.table.rows.length, project.table.rows.length);
  fieldChanges(rows, 'columns', parsed.table.headers.length, project.table.headers.length);
  fieldChanges(rows, 'headers', parsed.table.headers, project.table.headers);
  fieldChanges(rows, 'mode', parsed.view.mode, project.view.mode);
  fieldChanges(rows, 'valueColumn', parsed.view.valueColumn, project.view.valueColumn);
  fieldChanges(rows, 'groupColumn', parsed.view.groupColumn, project.view.groupColumn);
  fieldChanges(rows, 'xColumn', parsed.view.xColumn, project.view.xColumn);
  fieldChanges(rows, 'selectedColumns', parsed.view.selectedColumns, project.view.selectedColumns);
  fieldChanges(rows, 'paired', [parsed.view.pairedA, parsed.view.pairedB], [project.view.pairedA, project.view.pairedB]);
  fieldChanges(rows, 'chart', parsed.chart.kind, project.chart.kind);
  fieldChanges(rows, 'palette', parsed.chart.palette, project.chart.palette);
  fieldChanges(rows, 'error bars', parsed.chart.error, project.chart.error);
  fieldChanges(rows, 'alpha', parsed.tests.alpha, project.tests.alpha);
  fieldChanges(rows, 'correction', parsed.tests.correction, project.tests.correction);
  fieldChanges(rows, 'post-hoc', parsed.tests.posthoc, project.tests.posthoc);
  fieldChanges(rows, 'design', parsed.analysis.design, project.analysis.design);
  fieldChanges(rows, 'curve', parsed.analysis.nonlinearModel, project.analysis.nonlinearModel);
  fieldChanges(rows, 'unknowns', parsed.analysis.unknowns, project.analysis.unknowns);
  fieldChanges(rows, 'regression', parsed.analysis.regressionMode, project.analysis.regressionMode);
  fieldChanges(rows, 'clusters', parsed.analysis.clusters, project.analysis.clusters);
  return rows;
}
