// Project-only save destination. Every route that saves the open project goes
// through the store, so the store asks here first; the dialog in the root
// layout answers. Tool exports keep their plain system save dialog.

export type ProjectSaveChoice = 'local' | 'server' | 'cancel';

export interface PendingProjectSave {
  name: string;
  data: Uint8Array;
  resolve(choice: ProjectSaveChoice): void;
}

export const projectSaveState = $state<{
  enabled: boolean;
  pending: PendingProjectSave | null;
}>({ enabled: false, pending: null });

export function setProjectSaveServerEnabled(value: boolean): void {
  projectSaveState.enabled = value;
}

export function requestProjectSaveTarget(
  name: string,
  data: Uint8Array,
): Promise<ProjectSaveChoice> {
  if (!projectSaveState.enabled) return Promise.resolve('local');
  if (projectSaveState.pending) return Promise.resolve('local');
  return new Promise((resolve) => {
    projectSaveState.pending = { name, data, resolve };
  });
}

export function resolveProjectSaveTarget(choice: ProjectSaveChoice): void {
  const pending = projectSaveState.pending;
  projectSaveState.pending = null;
  pending?.resolve(choice);
}
