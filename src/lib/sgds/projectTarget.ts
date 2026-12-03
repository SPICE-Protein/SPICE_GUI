// Remembers which SGDS document backs a project. Without this, every restart
// would forget the remote target and the next save would upload a duplicate.
import type { SgdsDocument } from './types';

const KEY = 'spice_sgds_projects';

export interface RemoteProjectTarget {
  projectId: string;
  documentId: string;
  libraryId: string;
  name: string;
  version: number;
}

function readMap(): Record<string, RemoteProjectTarget> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeMap(map: Record<string, RemoteProjectTarget>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(KEY, JSON.stringify(map));
  } catch {
    // Quota errors only cost the target hint; the file itself is on the server.
  }
}

export function loadRemoteProject(projectId: string): RemoteProjectTarget | null {
  if (!projectId) return null;
  return readMap()[projectId] ?? null;
}

export function storeRemoteProject(target: RemoteProjectTarget): void {
  const map = readMap();
  map[target.projectId] = target;
  writeMap(map);
}

export function clearRemoteProject(projectId: string): void {
  if (!projectId) return;
  const map = readMap();
  delete map[projectId];
  writeMap(map);
}

export function targetFromDocument(
  projectId: string,
  document: SgdsDocument,
): RemoteProjectTarget {
  return {
    projectId,
    documentId: document.id,
    libraryId: document.library_id,
    name: document.name,
    version: document.version,
  };
}
