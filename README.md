<p align="center">
  <img src="docs/assets/spice-logo.png" width="96" alt="SPICE GUI icon" />
</p>

<h1 align="center">SPICE GUI</h1>

<p align="center"><strong>Gene editing, protein design and project management in one desktop workbench.</strong></p>

<p align="center">
  <a href="https://github.com/SPICE-Protein/SPICE_GUI/releases/latest"><img src="https://img.shields.io/github/v/release/SPICE-Protein/SPICE_GUI?style=flat-square" alt="Latest release" /></a>
  <a href="https://github.com/SPICE-Protein/SPICE_GUI/actions/workflows/build.yml"><img src="https://github.com/SPICE-Protein/SPICE_GUI/actions/workflows/build.yml/badge.svg" alt="Build" /></a>
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android-lightgrey?style=flat-square" alt="Platforms" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square" alt="License" /></a>
  <a href="https://deepwiki.com/SPICE-Protein/SPICE_GUI"><img src="https://deepwiki.com/badge.svg" alt="Ask DeepWiki"></a>
</p>


![Gene editor with a circular plasmid map and sequence view](docs/images/gene-editor.webp)

SPICE (Sequence-Protein Interaction under Conditional Environments) GUI is a desktop workbench for molecular biology. The gene editor builds and checks constructs, the protein workstation folds sequences and verifies them with all-atom MD, and the project hub keeps every document, experiment and data file in one container. It runs on Windows, macOS, Linux and Android, in seven interface languages.

Fold inference runs through ONNX Runtime and MD verification through the [SPICE Engine](https://github.com/SPICE-Protein/spice_engine) Rust crate. The folding and mutant workflows are complete on the app side but depend on the SPICE Model, which is still in training; without a checkpoint the app says so instead of inventing a prediction.

## What's inside

| Workspace | What it covers | Manual |
|---|---|---|
| **Protein workbench** | Multi-head fold inference, structure import, all-atom MD verification, stability scans, mutation design, high-throughput screening, mmCIF and `.spicep` export | [Protein](docs/protein-workstation.md) |
| **Gene editor** | Plasmid maps, sequence editing, features and primers, restriction enzymes, ten cloning methods, PCR, CRISPR, protein and RNA panels, NGS, synthetic-biology QC | [Gene](docs/gene-editor.md) |
| **Project hub** | One `.spiceproj` container for workspace documents, journal pages, attachments and Presenter mode; ELN signing | [Projects](docs/project-hub.md) |
| **Lab operations** | Strain, plasmid, primer, reagent and sample inventory, shared lab-wide when a Document Server is connected; protocol templates, runs and run sheets | [Lab](docs/lab-operations.md) |
| **Document server** | Optional connection to an SGDS lab server: shared folders, leased editing, versions, threads, task boards and the lab inventory | [Document server](docs/document-server.md) |
| **Bench tools** | Nine standalone editors for figures and analysis, each a project document with autosave and publication export | [Bench tools](docs/tools/README.md) |
| **AI Co-Pilot** | Chat against any OpenAI-compatible endpoint, with workspace context, approval-gated tools, resumable agent runs, and read-only sub-agent planning | [Co-Pilot](docs/ai-copilot.md) |

<p align="center">
  <img src="docs/images/protein-workbench.webp" width="49%" alt="Protein workstation" />
  <img src="docs/images/project-hub.webp" width="49%" alt="Project hub" />
</p>
<p align="center">
  <img src="docs/images/tools-hub.webp" width="49%" alt="Bench tools" />
  <img src="docs/images/figure-studio.webp" width="49%" alt="Figure Studio" />
</p>

## Download

Installers for Windows (EXE, MSI), macOS on Apple silicon (DMG), Linux (DEB, RPM) and Android (APK) are on the [releases page](https://github.com/SPICE-Protein/SPICE_GUI/releases/latest).

The macOS package is ad-hoc signed rather than notarised. On first launch, open it from the Finder context menu or clear the quarantine flag with `xattr -dr com.apple.quarantine "/Applications/SPICE GUI.app"`.

## Build from source

Prerequisites: Node 22, pnpm, a stable Rust toolchain and the [Tauri v2 system dependencies](https://v2.tauri.app/start/prerequisites/).

```bash
pnpm install
pnpm dev          # browser preview in demo mode → http://localhost:1420
pnpm tauri dev    # desktop app
pnpm tauri build  # installer for the host platform
```

The first Rust build is slow: it compiles the engine, candle and ONNX Runtime. `pnpm dev` runs without Rust, a model or the engine; every Tauri command falls back to a typed local stub, so the whole interface stays navigable.

`pnpm build` fetches the NCBI AMRFinderPlus catalogue (about 13 MB) and embeds it, so biosecurity screening works offline from the first launch. `pnpm amr:snapshot` fetches it on its own, and an offline build falls back to the five-record sample.

Place a SPICE ONNX checkpoint on disk and point **Settings → Model** at it. The model ships separately from this repository. `src-tauri/Cargo.toml` pulls `spice_engine` from GitHub and keeps two mandatory `[patch.crates-io]` entries for the `ewald` and `bio_files` forks, because Cargo does not propagate patches declared by dependencies.

## Documentation

The [user manual](docs/README.md) is task-oriented: one page per workspace, panel and bench tool, with screenshots and stated limits. `pnpm docs:serve` previews it locally; Cloudflare Pages can publish the `docs` directory with no build step.

| Document | Contents |
|---|---|
| [Getting started](docs/getting-started.md) | Install, first launch, languages, models, storage |
| [Laboratory guide](docs/lab-guide.md) | Learning paths by role and the conventions shared across tools |
| [Panel reference](docs/panels/README.md) | One page per Gene Editor panel and Protein Workstation pane |
| [Data and safety](docs/data-and-safety.md) | Where data lives, network use, credentials, ELN signatures, backups |
| [Troubleshooting](docs/troubleshooting.md) | Models, detection, exports, projects, SPD, AI, performance |
| [Documentation index](docs/README.md) | Everything, grouped by workspace |

## Bench tools

Nine utilities share one workflow: paste or import data, adjust the analysis, then export a figure, a table, a project file and a SHA-256-manifested reproducibility bundle. Every tool is also a first-class `SPICE_PROJECT` document.

| Tool | What it does |
|---|---|
| [Gel figure](docs/tools/gel.md) | Straighten, crop and compose gels; lane and band detection with ladder calibration; PNG, TIFF, SVG and PPTX |
| [Western blot](docs/tools/blot.md) | Lane and band densitometry, four background models, loading control, Welch tests |
| [qPCR](docs/tools/qpcr.md) | ΔΔCt and standard-curve analysis, reference targets, QC flags, plate-map import |
| [Plate layout](docs/tools/plate.md) | Seeded layouts from 6 to 384 wells, controls, rule checks, qPCR-ready export |
| [Colony counter](docs/tools/colony.md) | Otsu segmentation, manual correction, CFU/mL with Poisson intervals, blue/white classification |
| [Image annotator](docs/tools/annotate.md) | Multi-panel figures with calibrated scale bars, arrows, text, channel merges and line profiles |
| [Phylogenetic tree](docs/tools/tree.md) | Newick import, phylogram/cladogram/circular layouts, metadata joins, Robinson-Foulds |
| [Figure Studio](docs/tools/figure.md) | Vector figures with shapes, text, arrows, NIH BioArt assets and SVG/PNG/PPTX/PDF export |
| [Data Studio](docs/tools/data.md) | Descriptive statistics, hypothesis tests, regression, clustering, survival, ROC, 26 chart kinds, batch mode |

![Data Studio charting fold change per condition with pairwise significance brackets](docs/images/data-studio.webp)

## Core workspaces

### Protein workbench

- One forward pass reads every trained head: Cα trace, per-position mutation probabilities, design coordinates, environment offset and stability confidence. The distogram is drawn as an expected-distance heatmap and a contact map.
- Import local PDB/mmCIF files, fetch from RCSB or load PDB-REDO structures; ligand sites are annotated against the active pocket.
- Build all-atom systems and step MD with a live energy trace, kinetic temperature, ms/step and a 2D RMSD × Rg landscape. Bias-force injection and ΔT switching help escape local minima.
- Five biophysical metrics track potential fluctuation, radius-of-gyration drift, secondary-structure loss, clashes and surface-charge mismatch. Temperature × pH scans stream into a stability heatmap with a Landau collapse fit.
- Mutation design applies top substitutions from the model, manages a combinatorial cart and screens CSV libraries for GRAVY, charge, pI, helix propensity, disorder and thermostability.
- Export paper-ready PNG through Mol\*, mmCIF with a `_spice` metadata block, and `.spicep` packages that carry sequence, environment, coordinates, simulation history and metrics.

### Gene editor

The gene editor is a derivative of [TeselaGen Open Vector Editor](https://github.com/TeselaGen/openVectorEditor), integrated into the desktop app and extended with the cloning, primer and analysis panels.

- Circular and linear maps with feature arcs, primers, cut-site labels, per-base letters, selection tools and a virtualized sequence view.
- REBASE-synced enzyme catalog with Dam/Dcm/EcoKI blocking, nine cut-set presets, NEB buffer activity and custom enzyme sets.
- Ten cloning methods with pre-flight validation and junction schematics, Rust Golden Gate assembly and Cre-loxP / FLP-FRT scenes.
- Primer design with nearest-neighbor Tm, hairpin and dimer checks, 5′ modifications, three PCR simulations and an order-sheet export.
- Analysis panels for virtual gels, protein properties and structure, RNA folding, genomics, NGS, codon optimization, CRISPR guides and donors, and reaction calculators.
- Import GenBank, EMBL, FASTA, FASTQ, SnapGene `.dna`, Sanger `.ab1`/`.scf` and annotation tracks; export the same formats, with 100-step undo and crash recovery.
- The ELN signs notebook pages against the verified ORCID identity and writes a 21 CFR Part 11-style report.

### Project hub

- A `.spiceproj` file embeds gene, protein and bench-tool documents in full, alongside a multi-page Markdown journal with categories and tags.
- On disk it is the SPJB binary container, roughly 4× smaller than gzip-JSON with byte-identical float32 restore. Older JSON projects still open.
- Attachments up to 20 MiB live inside the project with in-app previews; tool previews can be inserted into a journal page as captioned images.
- Capture-and-carry handoff moves a workspace or bench tool into the project or opens an embedded document with a live write-back banner.
- Presenter mode turns any journal page into slides by headings and `---` rules, with speaker notes, presenter and audience views, a timer and keyboard navigation.

### Lab operations and the document server

Lab Operations records strains, plasmids, primers, reagents and samples, plus protocol templates and the runs executed from them. Both inventory and protocols export as portable JSON. With a Document Server connected, **Share on server** turns the inventory into one lab-wide list that every account reads and edits from the desktop or the server website. See the [Lab manual](docs/lab-operations.md).

![Lab inventory with freezer locations, stock controls and the Share on server switch](docs/images/lab-inventory.webp)

The optional Document Server workspace connects SPICE GUI to a [SGDS](https://github.com/SPICE-Protein/GUI_Document_Server) lab server. Files stay on the server; the desktop app reads metadata and bytes through an API token. Editing takes a lease, saving writes a new version, and another user sees who holds the file. The workspace also carries the library's threads and task boards, and the server website adds the same boards plus the shared inventory. See the [Document Server manual](docs/document-server.md).

## AI Co-Pilot and SPD

The Co-Pilot chats against any OpenAI-compatible endpoint, with the open sequence, environment and metrics injected as context. Replies carrying `json` mutation arrays or `dna` blocks import into the editors after review. The bundled calculators are labeled heuristics, not engine calls.

[SPD](https://d.spicebio.top) publishing uses a Universal API Token minted after ORCID login. The publish chain is `(protein | construct | variant) → sequence → fold`; folds carry their simulation environment and model identity, and republishing is idempotent. Only summary records leave the app.

## Architecture

```
┌──────────────────────────────────────────────────────┐
│ SvelteKit (Svelte 5 runes) + svelte-multistyle-ui     │
│ routes: welcome · /protein · /gene · /project · /lab │
│         /documents · /tools · /settings              │
│ lib: backend (invoke wrappers + browser demo mode)   │
│      gene/ cloning components · project/ SPICE_      │
│      PROJECT · tools/ bench editors · sgds/ client · │
│      spd/ client · viewer/ Mol* · identity/ ORCID ·  │
│      i18n Paraglide                                  │
└───────────────────────┬──────────────────────────────┘
                        │ Tauri IPC (invoke)
┌───────────────────────▼──────────────────────────────┐
│ src-tauri (Rust)                                     │
│  onnx.rs     ort inference · tokenize · post-process │
│  spice.rs    SPICE Engine build/step/scan/metrics    │
│  net.rs      SPD and SGDS HTTP bridge (no CORS)      │
│  cloning.rs  Smith–Waterman annotator · UniVec sync  │
│  files.rs    native save dialogs                     │
└──────────────────────────────────────────────────────┘
```

## Development

```bash
pnpm check                    # svelte-kit sync + svelte-check (0 errors required)
pnpm test                     # Vitest algorithm and interchange suite
pnpm ai:eval                  # live-model agent eval (needs SPICE_AI_ENDPOINT + SPICE_AI_MODEL)
pnpm build                    # static frontend build
pnpm i18n                     # recompile Paraglide catalogs after editing messages
cd src-tauri && cargo check   # Rust backend
```

All visible strings go through Paraglide (`project.inlang/messages/{zh,en,ja,ko,de,nl,sv}.json`, Chinese as the source catalog). Rust emits `i18n:key::args` codes that the frontend resolves; hardcoded UI strings fail review.

```
src/routes/           eight areas (welcome, protein, gene, project, lab, documents, tools, settings)
src/lib/backend/      typed invoke wrappers, browser fallbacks, mmCIF export, demo mode
src/lib/gene/         cloning UI components (maps, primers, gels, CRISPR, QC)
src/lib/project/      SPICE_PROJECT store, .spiceproj container, Presenter mode
src/lib/sgds/         Document Server client, file browser, threads, save dialog
src/lib/tools/        nine bench editors plus shared project/batch/sample helpers
src/lib/repro/        ZIP writer, SHA-256 manifest, reproducible bundle builder
src/lib/spd/          SPD client (transport switch, publish chain, graph DSL)
src/lib/viewer/       Mol* wrapper and view settings
src/lib/identity/     ORCID profile and ELN signing identity
src/lib/paraglide/    compiled i18n catalogs (generated — edit project.inlang instead)
project.inlang/       message source and plugin config
tests/                Vitest suites for scientific math and interop formats
scripts/              logo sync, Android landscape patch, UniVec fetch
src-tauri/            Rust backend (see architecture), Tauri config, capabilities
.github/workflows/    algorithm tests + multi-platform CI with optional signing
```

## Acknowledgments

The gene and cloning workbench is a derivative work built on [TeselaGen Open Vector Editor](https://github.com/TeselaGen/openVectorEditor) (MIT).

## License

Apache-2.0 — see [LICENSE](LICENSE).
