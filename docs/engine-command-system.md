# SPICE Engine Command System

The **SPICE Engine Command System** is a command bar in the Protein Workstation. It sends commands to the same native SPICE Engine instance used by **Step MD**, keeps command history, supports Tab completion, and displays the engine report below the input.

The command session is persistent while the Protein Workstation remains open. Variables, plot selections, watch selections, and command history survive between commands. The engine itself must be built before a command can inspect or modify its state.

> **Desktop only.** The command bar requires the native Tauri backend. In a plain browser or demo mode it reports that the Engine Command System is unavailable; it does not simulate docking or MD results.

## Open and use it

The panel is visible in the left column of **Protein Workstation**, below **SPICE Engine settings**.

1. Import a PDB/mmCIF structure or run **Fold**.
2. Click **Verify** or build the engine from the **MD Engine** pane.
3. Enter a command in the `>` field and press **Enter**.
4. Press **Tab** after a partial command or option to request completion.
5. Use **↑** and **↓** to revisit commands from the current session.
6. Use the reset button to clear the displayed report and docking table. It does not reset the native engine.

The panel reports command logs and, when available, the coordinates returned by the engine. A successful `step` command updates the viewer with the latest Cα coordinates.

## Core simulation commands

```text
status
step
step 20
run 100
pause
resume
reset velocities
reset labels
set temp 300
set dt 0.002
set gamma 1.0
set pressure 1.0
```

`status` reports the current step, simulated time, timestep, potential energy, and kinetic temperature. `step N` performs exactly `N` synchronous engine steps. `run N` is equivalent for a fixed batch; continuous `run`/`resume` behavior is intended for the full TUI and may not be useful in the GUI command bar.

`reset velocities` removes current velocities. `reset labels` clears the time-averaged pseudo-label accumulator. `set temp`, `set dt`, `set gamma`, and `set pressure` modify the active engine state; they do not rewrite the saved environment sliders in the Protein Workstation.

The GUI **Step MD** button remains the preferred path when you want the MD pane, metric bars, landscape, and pinned biophysics monitor to refresh together.

## Measurements, plots, and watches

```text
measure rg temp
measure PotentialEnergyKcal RadiusOfGyration TotalSasa
plot add PotentialEnergyKcal SoluteTemperatureK
plot preset thermo
plot preset structure
plot window 500
plot clear
watch PotentialEnergyKcal TemperatureK
vars
help metrics
```

`measure` returns a one-shot report for the requested metric names. `plot` and `watch` configure the persistent command session; the current GUI displays the resulting report, but it does not provide the full TUI live plot or watch table.

Common metric aliases include:

| Alias | Canonical metric |
|---|---|
| `u`, `energy`, `pe` | `PotentialEnergyKcal` |
| `temp`, `t`, `t_kin` | `TemperatureK` |
| `tsol` | `SoluteTemperatureK` |
| `twat` | `WaterTemperatureK` |
| `rg` | `RadiusOfGyration` |
| `rmsf` | `RmsfCa` |
| `sasa` | `TotalSasa` |
| `hbonds` | `HydrogenBondCount` |
| `step`, `steps` | `StepCount` |
| `time`, `t_ps` | `TimePs` |

Use `help metrics` or Tab completion for the complete catalog, including energy, temperature, pressure, charge, SASA, hydrogen-bond, pocket, step, time, and clamp metrics.

## Pockets and small-molecule docking

Detect pockets on the current built engine:

```text
pockets spacing=1.0 top=3
```

Dock a local ligand into a detected pocket:

```text
dock ligand.pdbqt pocket=1 scoring=vinardo exhaustiveness=8 poses=9
```

An explicit search box can be used instead of a pocket:

```text
dock ligand.pdbqt center=12.0,-4.0,8.5 size=24,24,24 scoring=vina poses=20
```

Useful `dock` options include:

- `pocket=1` — one-based detected pocket index;
- `center=x,y,z` and `size=20` or `size=x,y,z` — explicit search box;
- `scoring=vina|vinardo|ad4`;
- `exhaustiveness=8` and `poses=9`;
- `seed=0` and `vdw_scale=1.0`;
- `flex=true`, `ifd=true`, or `gnina=true` where the installed build supports them;
- `out=poses.cif` and `export=dock_bundle` for output files.

The GUI shows returned small-molecule poses in a table with rank, affinity, inter-molecular score, and intra-molecular score. File-based docking needs a desktop build and a readable local ligand file. Use an absolute path when the file is outside the app's working directory.

## Protein-protein docking

The native engine also exposes BM-style protein-protein docking through `dock_ppi`. First build the current receptor into the Engine, then provide the partner as an mmCIF chain:

```text
dock_ppi /absolute/path/partner.cif chain=B rotations=10000 clusters=30 refine=20 zoom=0 adaptive_sampling=false rec_anm_modes=0 max_conformers=1
```

The current GUI command takes one ligand mmCIF. The receptor is the structure already loaded into the active engine. Important options are:

| Option | Meaning |
|---|---|
| `chain=B` | Ligand chain ID in the partner mmCIF |
| `rotations=10000` | SO(3) rotation budget |
| `clusters=30` | Maximum retained clusters |
| `refine=20` | Physical refinement steps per representative |
| `zoom=0` | Disable local SO(3) zoom for a short smoke test |
| `adaptive_sampling=false` | Use the explicit rotation budget instead of adaptive minimums |
| `active=10,11,12` | Zero-based active receptor residues |
| `rec_anm_modes=0` | Rigid receptor baseline |
| `max_conformers=1` | Maximum receptor conformers |
| `lig_anm_modes=0` | Keep the ligand rigid during the search |
| `out=ppi.cif` | Write a pose mmCIF |
| `export=ppi_bundle` | Write a mmCIF + ChimeraX export bundle |
| `dump=features.jsonl` | Write retained pose features for analysis |

For a bound-bound smoke test, start with `rec_anm_modes=0`, `lig_anm_modes=0`, `adaptive_sampling=false`, `zoom=0`, and a small rotation budget. Increase the rotation budget before adding receptor flexibility. Adaptive sampling can raise a nominally small rotation request to a larger minimum, so disable it when you need a bounded integration test.

The report contains the receptor/ligand atom counts, selected route, number of clusters, and per-cluster physical scores. The GUI displays the first returned poses in the **Docking poses** table when the command produces pose summaries.

## Session commands and limitations

The command parser also accepts `let`, `vars`, `env`, `info`, `help`, `plot`, `watch`, trajectory commands, checkpoint commands, and distance restraints. Some of these are primarily TUI/`.secs` features: the GUI command bar returns their report, but it does not expose a full terminal dashboard or interactive trajectory browser.

The command session is not saved as part of a `.spicep` export by the current GUI. Exported protein state preserves the MD payload documented in [Dynamics Trajectory Panel](panels/protein/md.md), not command history, variables, plot configuration, or watch configuration. A command that writes `out=` or `export=` files may create them on disk, but the GUI does not automatically attach those files to the current project.

A command error is shown in red in the panel. Typical causes are:

- the engine has not been built;
- the command requires a local file that cannot be read;
- the requested mmCIF chain does not exist;
- a docking or inference feature is unavailable in the current native build;
- a long docking search exceeded the patience of the current UI session.

For the underlying command language and `.secs` scripting reference, see the [SPICE Engine TUI and command reference](https://github.com/SPICE-Protein/spice_engine/blob/main/docs/tui_and_secs.md). For PPI sampling and scoring details, see the [SPICE Engine docking guide](https://github.com/SPICE-Protein/spice_engine/blob/main/docs/docking.md).
