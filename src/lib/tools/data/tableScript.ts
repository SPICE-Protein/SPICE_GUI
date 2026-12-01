// Client for the Lua table worker. A run that exceeds its budget kills the
// worker and reports the timeout, so a runaway loop cannot freeze the editor.
import type { ScriptRunRequest, ScriptRunResponse } from './scriptTable';
import type { DataTable } from './types';

export interface ScriptOutcome {
  ok: boolean;
  table?: DataTable;
  logs: string[];
  error?: string;
}

const TIMEOUT_MS = 20_000;

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<
  number,
  { resolve: (outcome: ScriptOutcome) => void; timer: ReturnType<typeof setTimeout> }
>();

function ensureWorker(): Worker | null {
  if (worker) return worker;
  if (typeof Worker === 'undefined') return null;
  try {
    worker = new Worker(new URL('./tableScript.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<ScriptRunResponse>) => {
      const response = event.data;
      const entry = pending.get(response.id);
      if (!entry) return;
      pending.delete(response.id);
      clearTimeout(entry.timer);
      entry.resolve(
        response.ok
          ? {
              ok: true,
              table: { headers: response.headers ?? [], rows: response.rows ?? [] },
              logs: response.logs ?? []
            }
          : { ok: false, logs: response.logs ?? [], error: response.error ?? 'script failed' }
      );
    };
    worker.onerror = (event) => {
      resetWorker();
      const message = event.message || 'script worker crashed';
      for (const [id, entry] of pending) {
        pending.delete(id);
        clearTimeout(entry.timer);
        entry.resolve({ ok: false, logs: [], error: message });
      }
    };
    return worker;
  } catch {
    return null;
  }
}

function resetWorker(): void {
  try {
    worker?.terminate();
  } catch {
    // already gone
  }
  worker = null;
}

/** Run a table script. The worker is created on first use. */
export async function runTableScript(script: string, table: DataTable): Promise<ScriptOutcome> {
  const instance = ensureWorker();
  if (!instance) {
    return { ok: false, logs: [], error: 'script worker is unavailable in this environment' };
  }
  const id = nextId++;
  const request: ScriptRunRequest = {
    id,
    script,
    headers: table.headers.slice(),
    rows: table.rows.map((row) => row.slice())
  };
  return new Promise<ScriptOutcome>((resolve) => {
    const timer = setTimeout(() => {
      resetWorker();
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      entry.resolve({ ok: false, logs: [], error: `script exceeded ${TIMEOUT_MS / 1000} s` });
    }, TIMEOUT_MS);
    pending.set(id, { resolve, timer });
    try {
      instance.postMessage(request);
    } catch (error) {
      pending.delete(id);
      clearTimeout(timer);
      resolve({ ok: false, logs: [], error: String(error) });
    }
  });
}

/** Stop the worker (used when the editor unmounts). */
export function stopTableScript(): void {
  resetWorker();
  for (const [id, entry] of pending) {
    pending.delete(id);
    clearTimeout(entry.timer);
    entry.resolve({ ok: false, logs: [], error: 'script cancelled' });
  }
}