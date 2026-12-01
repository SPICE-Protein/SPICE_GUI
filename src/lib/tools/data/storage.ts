// Local snapshot for Data Studio. This is a convenience copy for the next
// session; the .spiceproj document (or an exported data.json) is the portable
// record. Large tables can exceed the quota, so saving reports failure instead
// of throwing.

import { normalizeDataProject, type DataProject } from './types';

const SNAPSHOT_KEY = 'spice_data_project_v1';

export function loadDataSnapshot(): DataProject | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    return raw ? normalizeDataProject(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** Returns false when the snapshot could not be stored (usually quota). */
export function saveDataSnapshot(project: DataProject): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(project));
    return true;
  } catch {
    return false;
  }
}

export function clearDataSnapshot(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(SNAPSHOT_KEY);
  } catch {
    /* storage unavailable */
  }
}

export function parseDataProject(text: string): DataProject | null {
  try {
    return normalizeDataProject(JSON.parse(text));
  } catch {
    return null;
  }
}

export function serializeDataProject(project: DataProject): string {
  return JSON.stringify(project, null, 2);
}
