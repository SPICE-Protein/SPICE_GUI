/// <reference lib="webworker" />

// Lua table script worker. One fresh Lua 5.4 VM per run, with the same library
// surface as the sequence scripting panel: base, coroutine, table, string,
// utf8 and math. `io`, `os`, `package` and `debug` are never opened and the
// file loaders are removed, so a script can transform the table it was given
// and nothing else. The document stores the script; inputs arrive per run.
import { LuaFactory, LuaLibraries } from 'wasmoon';
import glueWasmUrl from 'wasmoon/dist/glue.wasm?url';
import { sanitizeScriptTable, uniqueHeaders, type ScriptRunRequest, type ScriptRunResponse } from './scriptTable';

const MAX_MEMORY_BYTES = 64 * 1024 * 1024;
const MAX_LOGS = 200;

function errorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.length > 4000 ? `${text.slice(0, 4000)}…` : text;
}

function post(message: ScriptRunResponse) {
  self.postMessage(message);
}

async function run(request: ScriptRunRequest) {
  const logs: string[] = [];
  const log = (text: string) => {
    if (logs.length < MAX_LOGS) logs.push(text);
  };
  const factory = new LuaFactory(glueWasmUrl);
  let engine: Awaited<ReturnType<LuaFactory['createEngine']>> | null = null;

  try {
    engine = await factory.createEngine({
      openStandardLibs: false,
      enableProxy: false,
      traceAllocations: true
    });
    for (const library of [
      LuaLibraries.Base,
      LuaLibraries.Coroutine,
      LuaLibraries.Table,
      LuaLibraries.String,
      LuaLibraries.UTF8,
      LuaLibraries.Math
    ]) {
      engine.global.loadLibrary(library);
    }
    engine.global.setMemoryMax(MAX_MEMORY_BYTES);
    await engine.doString(
      'dofile = nil; loadfile = nil; require = nil; package = nil; io = nil; os = nil; debug = nil; collectgarbage = nil'
    );

    engine.global.set('print', (...parts: unknown[]) => {
      log(parts.map((part) => String(part)).join('\t'));
    });
    engine.global.set('headers', request.headers.slice());
    engine.global.set('rows', request.rows.map((row) => row.slice()));
    engine.global.set('num', (value: unknown) => {
      if (typeof value === 'number') return Number.isFinite(value) ? value : null;
      if (typeof value === 'string' && value.trim()) {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
      }
      return null;
    });
    engine.global.set('isblank', (value: unknown) => value === null || value === undefined || String(value).trim() === '');

    const returned = await engine.doString(request.script);
    const { table, error } = sanitizeScriptTable(returned, request.headers);
    if (!table) {
      post({ id: request.id, ok: false, error, logs });
      return;
    }
    post({ id: request.id, ok: true, headers: uniqueHeaders(table.headers), rows: table.rows, logs });
  } catch (error) {
    post({ id: request.id, ok: false, error: errorMessage(error), logs });
  } finally {
    try {
      engine?.global.close();
    } catch {
      // The VM may already be unusable after a Lua error.
    }
  }
}

self.onmessage = (event: MessageEvent<ScriptRunRequest>) => {
  const request = event.data;
  if (!request || typeof request.id !== 'number') return;
  void run(request).catch((error) => {
    post({ id: request.id, ok: false, error: errorMessage(error), logs: [] });
  });
};