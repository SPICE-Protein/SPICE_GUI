#!/usr/bin/env node
// Download the NCBI AMRFinderPlus reference catalogue for the release build.
//
// The settings screen can sync at runtime, but a lab network often cannot reach
// ftp.ncbi.nlm.nih.gov, and reqwest reports a truncated body as "error decoding
// response body". Bundling a snapshot makes the first screen work offline; a
// later sync still replaces it with a newer copy.
//
// Files land in static/amr-snapshot/ and are embedded by the frontend build.
// The Rust side reads them through Tauri's asset resolver, which works on every
// platform including Android. Failure is not fatal: the build keeps the
// previous snapshot, or the five-record builtin sample when there is none.
//
// NCBI serves this machine at roughly 40 KB/s and AMR_CDS.fa is 11 MB, so a
// single 300 s request is not enough. Downloads stream to `.part` files, resume
// with a Range request, and abort only when the connection genuinely stalls.
import { createWriteStream } from 'node:fs';
import { mkdir, open, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'static', 'amr-snapshot');
// Interrupted downloads stay out of `static/`, or Vite would bundle a `.part`.
const partialDir = join(root, 'build', 'amr-snapshot');
const base = 'https://ftp.ncbi.nlm.nih.gov/pathogen/Antimicrobial_resistance/AMRFinderPlus/database/latest';
const files = {
  version: 'version.txt',
  catalog: 'ReferenceGeneCatalog.txt',
  fasta: 'AMR_CDS.fa',
};
const RESPONSE_MS = 30_000;
const STALL_MS = 90_000;
const force = process.argv.includes('--force');

/** Keep a silent fallback visible in the Actions summary. */
function warn(message) {
  console.warn(message);
  if (process.env.GITHUB_ACTIONS) console.log(`::warning::${message}`);
}

async function size(path) {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
}

/** `fetch` aborts the body too, so bound only the wait for response headers. */
async function request(url, init = {}) {
  const pending = fetch(url, init);
  pending.catch(() => {});
  let timer;
  try {
    return await Promise.race([
      pending,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no response from ${url}`)), RESPONSE_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function remoteSize(url) {
  try {
    const response = await request(url, { method: 'HEAD' });
    return response.ok ? Number(response.headers.get('content-length') ?? 0) : 0;
  } catch {
    return 0;
  }
}

async function fetchText(url) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await request(url);
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
      return await response.text();
    } catch (error) {
      if (attempt >= 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

/** This network drops connections often; a second pass resumes from `.part`. */
async function downloadWithRetry(name, url, expected) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await download(name, url, expected);
    } catch (error) {
      if (attempt >= 2) throw error;
      console.warn(`amr-snapshot: ${name} attempt ${attempt + 1} failed: ${error.message}`);
    }
  }
}

/**
 * Keep whatever arrived last time, ask only for the remainder, and rename once
 * the byte count matches the length the server announced.
 */
async function download(name, url, expected) {
  const target = join(dir, name);
  const partial = join(partialDir, `${name}.part`);

  if (!force && expected > 0 && (await size(target)) === expected) {
    return target;
  }
  if (force) await writeFile(partial, '');

  const have = await size(partial);
  const response = await request(url, {
    headers: have > 0 ? { Range: `bytes=${have}-` } : {},
  });

  if (response.status === 416) {
    const total = Number(response.headers.get('content-range')?.split('/')[1] ?? 0);
    if (total > 0 && have === total) {
      await rename(partial, target);
      return target;
    }
    throw new Error(`${name}: range not satisfiable at ${have} bytes`);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);

  // A server that ignores Range sends the whole file; start over.
  const appending = response.status === 206 && have > 0;
  if (!appending) await writeFile(partial, '');

  const announced = Number(response.headers.get('content-length') ?? 0);
  const total = appending ? have + announced : announced;
  let received = appending ? have : 0;
  let reported = 0;

  const source = Readable.fromWeb(response.body);
  let stall;
  const touch = () => {
    clearTimeout(stall);
    stall = setTimeout(
      () => source.destroy(new Error(`${name}: no data for ${Math.round(STALL_MS / 1000)} s`)),
      STALL_MS,
    );
  };
  touch();
  source.on('data', (chunk) => {
    received += chunk.length;
    touch();
    if (total > 0 && received / total >= (reported + 20) / 100) {
      reported = Math.min(100, Math.floor((received / total) * 100));
      console.log(`amr-snapshot: ${name} ${reported}%`);
    }
  });

  const sink = appending
    ? createWriteStream(partial, { flags: 'a' })
    : createWriteStream(partial);
  try {
    await pipeline(source, sink);
  } finally {
    clearTimeout(stall);
  }

  if (total > 0 && received !== total) {
    throw new Error(`${name}: got ${received} of ${total} bytes`);
  }
  await rename(partial, target);
  return target;
}

async function present(path, minimum = 1) {
  return (await size(path)) >= minimum;
}

async function main() {
  await mkdir(dir, { recursive: true });
  await mkdir(partialDir, { recursive: true });

  let builtAt = 0;
  try {
    builtAt = Number((await readFile(join(dir, 'built.txt'), 'utf8')).trim()) || 0;
  } catch {
    // No marker: fall through to the version check.
  }
  const ageDays = builtAt ? (Date.now() / 1000 - builtAt) / 86_400 : Infinity;
  // NCBI releases monthly; a weekly check keeps ordinary builds offline-safe.
  if (!force && ageDays < 7 && (await present(join(dir, files.version)))) {
    const version = (await readFile(join(dir, files.version), 'utf8')).trim();
    console.log(`amr-snapshot: ${version} is ${Math.floor(ageDays)} days old`);
    return;
  }

  let remoteVersion = '';
  try {
    remoteVersion = (await fetchText(`${base}/${files.version}`)).trim();
  } catch (error) {
    console.warn(`amr-snapshot: version check failed: ${error.message}`);
  }

  const versionPath = join(dir, files.version);
  const localVersion = (await present(versionPath)) ? (await readFile(versionPath, 'utf8')).trim() : '';
  const complete =
    (await present(join(dir, files.catalog), 1_000_000)) &&
    (await present(join(dir, files.fasta), 1_000_000)) &&
    localVersion.length > 0;

  if (!force && complete && (!remoteVersion || remoteVersion === localVersion)) {
    console.log(`amr-snapshot: ${localVersion} already present`);
    return;
  }

  try {
    console.log(`amr-snapshot: downloading ${remoteVersion || 'latest'}`);
    const catalogUrl = `${base}/${files.catalog}`;
    const fastaUrl = `${base}/${files.fasta}`;
    const [catalogSize, fastaSize] = await Promise.all([
      remoteSize(catalogUrl),
      remoteSize(fastaUrl),
    ]);
    // Sequential: NCBI throttles per connection, so two streams halve both.
    const catalogPath = await downloadWithRetry(files.catalog, catalogUrl, catalogSize);
    const fastaPath = await downloadWithRetry(files.fasta, fastaUrl, fastaSize);

    if (!(await readFile(catalogPath, 'utf8')).startsWith('allele\t')) {
      throw new Error('ReferenceGeneCatalog.txt has an unexpected header');
    }
    const fasta = await open(fastaPath, 'r');
    try {
      const first = Buffer.alloc(1);
      await fasta.read(first, 0, 1, 0);
      if (first.toString() !== '>') throw new Error('AMR_CDS.fa has an unexpected header');
    } finally {
      await fasta.close();
    }

    await writeFile(versionPath, `${remoteVersion || 'unknown'}\n`);
    await writeFile(join(dir, 'built.txt'), `${Math.floor(Date.now() / 1000)}\n`);
    console.log(
      `amr-snapshot: ${remoteVersion || 'unknown'} (${Math.round((await size(fastaPath)) / 1e6)} MB FASTA)`,
    );
  } catch (error) {
    warn(`amr-snapshot: download failed: ${error.message}`);
    if (complete) warn('amr-snapshot: keeping the previous snapshot');
    else warn('amr-snapshot: building without a bundled catalogue; the builtin sample stays in use');
  }
}

await main();
