// Project-document helpers for Data Studio. The stored payload is the same
// SPICE_DATA object as a standalone data.json, so opening one is a plain
// validate-and-apply.
import { normalizeDataProject, type DataProject } from './types';

export const DATA_PROJECT_KIND = 'data' as const;

export function sanitizeDataProject(payload: unknown): DataProject | null {
  return normalizeDataProject(payload);
}

export function dataDocName(project: DataProject, fallback: string): string {
  return project.title.trim() || project.source.name.trim() || fallback;
}

export interface DataDocCounts {
  rows: number;
  columns: number;
}

export function dataDocCounts(project: DataProject): DataDocCounts {
  return { rows: project.table.rows.length, columns: project.table.headers.length };
}
