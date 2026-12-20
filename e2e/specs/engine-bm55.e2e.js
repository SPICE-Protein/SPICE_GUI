// SPICE Engine integration smoke using a real BM5.5 bound-bound complex.
// The receptor is imported into the GUI engine; dock_ppi then consumes the
// matching chain from the BM5.5 bound complex mmCIF through the command system.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  expectTestId,
  goNav,
  resetApp,
  uploadTo,
} from '../helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => path.join(here, '..', 'fixtures', name);
const receptor = fixture('bm55-2OOB-receptor-bound.pdb');
const complex = fixture('bm55-2OOB-ligand-bound.cif');

async function openProtein() {
  await resetApp();
  await browser.setTimeout({ script: 180000 });
  await goNav('protein');
  await expectTestId('protein-workbench');

  const dismiss = await $('//button[normalize-space(.)="Dismiss"]');
  if (await dismiss.isExisting()) await dismiss.click();
}

async function runCommand(line) {
  const input = await $('input[aria-label="SPICE Engine command"]');
  await input.waitForDisplayed({ timeout: 10000 });
  await input.setValue(line);
  await browser.keys('Enter');
  return input;
}

async function invokeCommand(line) {
  return browser.execute(async (command) => {
    const invoke = window.__TAURI__?.core?.invoke ?? window.__TAURI_INTERNALS__?.invoke;
    if (!invoke) return { ok: false, error: 'tauri invoke unavailable' };
    try {
      return { ok: true, data: await invoke('engine_command', { line: command }) };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  }, line);
}

async function commandOutput() {
  return $('.command-output');
}

async function buildNativeEngine() {
  const pdb = readFileSync(receptor, 'utf8');
  const seq = await browser.execute(
    () => document.querySelector('textarea')?.value ?? '',
  );
  const result = await browser.execute(async ({ seq: inputSeq, pdb: pdbText }) => {
    const invoke = window.__TAURI__?.core?.invoke ?? window.__TAURI_INTERNALS__?.invoke;
    if (!invoke) return { ok: false, error: 'tauri invoke unavailable' };
    try {
      const data = await invoke('engine_build', {
        request: {
          seq: inputSeq,
          env: { ph: 7, tempK: 310, pressureBar: 1, ionicStrengthM: 0 },
          coords: null,
          pdb: pdbText,
          relaxIters: 0,
          strict: false,
          equilibrate: false,
          customProtonation: null,
        },
      });
      return { ok: true, length: data.length, seq: data.seq, buildMs: data.buildMs };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  }, { seq, pdb });

  expect(result.ok).toBe(true);
  expect(result.length).toBe(44);
  expect(result.seq).toHaveLength(44);
  return result;
}

describe('SPICE Engine BM5.5 bound-bound smoke', function () {
  this.timeout(300000);
  it('builds a bound receptor and runs dock_ppi against the bound partner', async () => {
    await openProtein();

    await uploadTo('protein-pdb-input', receptor);
    const body = await browser.execute(() => document.body.innerText);
    expect(body).toContain('bm55-2OOB-receptor-bound.pdb');

    // Use zero relaxation for this integration smoke. The IPC call still goes
    // through the real Rust engine and the current spice_engine crate.
    const built = await buildNativeEngine();
    expect(built.buildMs).toBeGreaterThan(0);

    const builtState = await browser.execute(() => ({
      commandInput: document.querySelector('input[aria-label="SPICE Engine command"]') !== null,
    }));
    expect(builtState.commandInput).toBe(true);

    // The app runs with the repository's current working directory, so use an
    // absolute fixture path. The generated 2OOB ligand fixture uses chain B.
    const command = `dock_ppi ${complex} chain=B rotations=100 clusters=3 refine=0 zoom=0 adaptive_sampling=false rec_anm_modes=0 max_conformers=1`;
    const response = await invokeCommand(command);
    if (!response.ok) throw new Error(response.error);
    expect(response.ok).toBe(true);
    const report = response.data.report;
    const text = (report.logs ?? []).join('\n');
    expect(text).toContain('chain=B');
    expect(text).toMatch(/PPI docking complete:\s*[1-9]\d* cluster\(s\)/);
  });

  it('runs the command system after a real BM5.5 build', async () => {
    await openProtein();
    await uploadTo('protein-pdb-input', receptor);

    const built = await buildNativeEngine();
    expect(built.length).toBe(44);

    await runCommand('status');
    const output = await commandOutput();
    await output.waitForDisplayed({ timeout: 20000 });
    await browser.waitUntil(
      async () => (await output.getText()).includes('step='),
      { timeout: 20000, timeoutMsg: 'Engine Command System status did not return' },
    );
    expect(await output.getText()).toContain('T_kin=');
  });
});
