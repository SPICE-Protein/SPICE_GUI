# Data Studio

Data Studio turns a pasted or imported table into descriptive statistics, group tests, survival and diagnostic analyses, a print-ready chart, and an auditable project document. Every number comes from the same table, and the table is never rewritten.

## 1. When to use it

Use it for the tables that sit behind a figure in a paper: fold changes per replicate, absorbances by condition, a dose–response series, time-to-event data, a calibration curve, a score with a binary truth label. For instrument-specific analysis use the tool that owns the file — qPCR, western blot, gel, or plate. For assembling several panels into a figure, send the chart to Figure Studio.

## 2. Input

Paste CSV or TSV text into `Paste CSV or TSV; the first row is the header`, or choose a `.csv`, `.tsv`, `.txt`, `.xlsx`, `.xlsm`, `.xls`, or `.ods` file. A workbook with several sheets shows a sheet picker before the table is loaded. The delimiter is detected from the first line. Quoted fields, doubled quotes, CRLF, a byte-order mark, and comma decimals (when the delimiter is not a comma) are handled. Positive and negative infinities in numeric cells are rejected as missing rather than poisoning a mean.

Tables are accepted up to 250 000 rows and 512 columns; anything beyond that is truncated and reported. Empty cells and the usual missing markers (`NA`, `n/a`, `NaN`, `-`, `none`, `n.d.`, `not detected`) are treated as missing. Missing cells are excluded and counted; they are never replaced. Cells that cannot be read as numbers are highlighted in the `Data` tab.

Selecting several files at once loads them as a batch, and a workbook with more than one sheet offers `Process all N sheets`. The batch applies the current mapping and test settings to every table without replacing the open document; see [Batch and scripting](#9-batch-and-scripting).

Two examples are built in: grouped replicates and an x–y calibration.

## 3. Column mapping

`Columns` decides how the table becomes groups:

- `Long`: one numeric column holds the values; an optional second column holds the group label. Without a group column the whole column is one group.
- `Wide`: every selected numeric column is its own group, named from its header.
- `Paired`: two columns are paired by row order; a row is dropped when either side is missing.

The mapping is guessed once when a table is loaded: a column named `condition`, `group`, `treatment`, or similar makes a long table, a numeric `time`, `dose`, or `concentration` column makes a scatter, and otherwise each numeric column becomes a group. Group checkboxes remove a group from the statistics without deleting its rows.

`Design` adds the columns that the structured analyses need: factor B for a two-way or nested design, subject and time for repeated measures, event for survival, truth for ROC, covariates for Cox, predictors for regression, and the cluster count for PCA and k-means. None of these columns is required for the basic tests.

## 4. Statistics

Descriptive statistics are n, mean, SD (n − 1), SEM, 95% confidence interval half-width, median, quartiles (Excel `PERCENTILE.INC`, type 7), minimum, maximum, and the 1.5 IQR whiskers with outliers.

Unstructured tests are chosen automatically:

- Two groups: Welch's t-test and Mann–Whitney U.
- Paired columns: paired t-test and Wilcoxon signed-rank.
- Three or more groups: one-way ANOVA and Kruskal–Wallis, plus every pairwise comparison with Welch's t-test and Mann–Whitney U.

The reported effect size is η² for ANOVA. Pairwise p values carry both the raw and the adjusted value under `Multiple comparisons`. Exact Mann–Whitney and Wilcoxon p values can be requested for small samples; a permutation p value is added when the resample count is at least 100; a JZS Bayes factor can be reported alongside the t-tests.

`Design` selects one structured model:

- `Two-way ANOVA` with factor A, factor B, and an optional interaction; incomplete cells fall back to a type-II additive model and the table says which was used.
- `Repeated measures` with subject and time, reporting the within-subject F, its error term, and the Greenhouse–Geisser-adjusted p.
- `Mixed model` with subject as the random intercept.
- `Linear mixed model` with subject and time.
- `Nested design`, with factor B nested in factor A (type I sums of squares).

Pairwise post-hocs follow the selected `Post-hoc` method: Tukey HSD, Games–Howell, Dunnett against the control group, Dunn, Bonferroni, Holm, Šidák, Fisher's LSD, or Scheffé. Each row shows the raw and adjusted p value and, where the procedure defines one, the simultaneous confidence interval. Dunnett reports the two-sided familywise p value for each treatment-versus-control contrast, integrated over the joint distribution of the treatment statistics, so the value is comparable with the interval rather than a per-comparison approximation.

Additional analyses appear when their columns are mapped:

- `Survival`: Kaplan–Meier curves with confidence bands, censoring ticks, the median survival time, a log-rank test, and Cox proportional hazards with hazard ratios, confidence intervals, and p values per covariate.
- `ROC`: per-group ROC curves, the AUC with its standard error and a bootstrap confidence interval, and the cut-off with the best Youden index.
- `Bland–Altman`: bias, limits of agreement, the confidence interval of the bias, a regression of the difference on the mean, and the per-pair points.
- `Curve fit`: 4PL, 3PL, 5PL, Hill, Michaelis–Menten, exponential, logistic, Gompertz, quadratic, or cubic, with parameter estimates, standard errors, confidence intervals, R², RMSE, AIC, the fitted curve, a confidence band, and the ED50 where the model defines one. `Unknown samples` takes response values and reports every x where the fitted curve crosses them inside the measured range, so a standard curve interpolates unknowns without leaving the tool.
- `Regression`: ordinary least squares or logistic, with coefficients, standard errors, test statistics, p values, confidence intervals, odds ratios, and model-level R², adjusted R², F, AIC, and classification accuracy.
- `Principal components`: on the standardised matrix, with explained and cumulative variance, loadings, and scores.
- `Clustering`: k-means with k-means++ seeding, silhouette score, within-cluster sum of squares, and an average-linkage dendrogram.
- `Matrix`: pairwise Pearson correlations between the selected numeric columns, and the cell means of a two-factor design.

Every estimator comes from a published crate: `anofox-statistics` for the t, rank, ANOVA, post-hoc, correlation, ROC, bootstrap, and permutation procedures; `anofox-regression` for OLS, logistic, the ANOVA table, Kaplan–Meier, and Cox; `tukey_test` for the Games–Howell and Dunnett contrasts (the Dunnett tail probability is added below, since the crate exposes only the interval); `lmfit` for the nonlinear curves; `anofox-ml-cluster` for k-means, `kodama` for the dendrogram, and `rune-ml-metrics` for the silhouette score and classification accuracy; `kernel-density-estimation` for violins; `ndarray-stats` and `statrs` for descriptive statistics, quartiles, distributions, and critical values. Three routines are written directly from their published formulas because no crate exposes them: the Bland–Altman limits of agreement, the two-sided Dunnett p value (no crate offers a multivariate-t tail), and the JZS Bayes factor (integrated numerically over the Cauchy prior). Each has a reference-value test in `datastats.rs` and the module comment records the crate searches behind the decision.

Mann–Whitney and Wilcoxon use the continuity-corrected normal approximation unless exact p values are requested. Kruskal–Wallis reports the χ² approximation by default; with `Exact` it enumerates every assignment of the pooled ranks and reports the exact conditional p (up to 200 000 assignments), and with a permutation count it runs a deterministic Monte Carlo permutation instead. Ties keep their average ranks in all three cases. The test row names the method it used, and the tool warns when a small group is still on the approximation. Rank tests compare values exactly as stored, so decimal differences of the last bit can count as separate ranks, as they do in SciPy.

## 5. Charts

`Chart` offers 26 kinds: bar, grouped bar, stacked bar, box, violin, raincloud, strip, dot, scatter, bubble, line, area, histogram, ECDF, heatmap, correlation matrix, pie, donut, survival curve, ROC, Bland–Altman, dose–response, PCA biplot, PCA scree, dendrogram, and Q–Q.

Bar, box, violin, raincloud, strip, and dot show group means or distributions with SEM, SD, 95% CI, or no error bars; single points can be overlaid with a deterministic jitter so the same table always produces the same picture. Violin and raincloud densities are estimated on the Rust side. Scatter plots each group as its own series and can draw the fitted line and the 95% confidence band for the mean response. Histograms use Sturges' rule unless a bin count is entered. The correlation matrix uses a diverging blue–white–red scale; the heatmap uses a perceptual scale. Survival, ROC, Bland–Altman, dose–response, PCA, and dendrogram charts read the analysis results directly, so a chart cannot disagree with its table.

`Significance brackets` draws the pairwise comparisons above bar, box, violin, raincloud, strip, and dot charts: only significant pairs, all pairs, or none, labelled with stars, p values, or both. Non-significant pairs are hidden unless `Show non-significant` is on.

`Palette` selects the group colours: Nature (NPG), Lancet, JAMA, NEJM, AAAS, Okabe–Ito, ColorBrewer Set 1 and Dark 2, grayscale, or viridis. Per-group overrides are stored in the project, and `Series styles` sets a colour, marker, and line width per series. `Legend` places the legend on the right, along the top or bottom inside the plot, or hides it.

Charts are drawn at 900 × 480 as a self-contained SVG with inline styling, so an export looks the same outside the app.

## 6. Exports

- `SVG` writes the chart as vector artwork.
- `PNG 300 dpi` rasterises it at print resolution with a pHYs metadata chunk.
- `Statistics CSV` writes descriptive statistics, tests, pairwise comparisons, correlation, regression, and the model tables.
- `All charts (ZIP)` writes every chart the current mapping can populate as SVG, plus the statistics CSV, into one archive behind a single save dialog.
- `Copy figure` puts a 300 dpi PNG on the clipboard.
- `Send to Figure Studio` places a 192 dpi PNG as an image node in Figure Studio.
- `Save .spicedata` writes the standalone binary document described below.
- `Open .spicedata` reads one back; a `.spicedata` file opened from the operating system lands in the same place through the file association.
- `Project JSON` writes the editable document, which `Import JSON` reads back.

## 7. Projects

Opened from the Project Hub, Data Studio saves into the open `.spiceproj` through the project bar. The document holds the original table, the column mapping, the design and analysis settings, the chart settings, the test settings, and an append-only history of imports, exports, and hand-offs. Derived statistics are recomputed on open, so a stale number cannot be stored. In standalone mode the last table is restored from local storage after a reload. If the table is too large for local storage, the tool says so and offers the project JSON instead of retrying silently.

## 8. Version history

`Version history` is local: snapshots live in the open document and never leave the machine. Saving a version stores the part of the document that changes numbers — title, caption, source, table, column mapping, chart settings, test settings, and analysis settings — as a compact snapshot. The audit trail and earlier versions are left out, so history cannot grow quadratically. Up to 12 versions or 8 MB of snapshots are kept; the oldest is dropped first, and re-saving the same snapshot with the same note is skipped with a notice, while a new note on unchanged content is recorded.

Every version carries a note and a timestamp. `Compare` shows the fields that differ between that version and the current document as a before/after table; `Restore` rebuilds the document from the snapshot while keeping the audit trail and the version list, and records the restore in the audit trail. `Export version log` writes the versions and audit trail as one JSON file for an external record.

## 9. Batch and scripting

The workspace edits one table at a time; batch runs the same mapping across many.

Inside the window, select several files in the file picker, or choose `Process all N sheets` on a workbook. The current mapping travels by header name, so a column called `value` keeps its role even when the sheets list columns in a different order. One ZIP comes back with `batch-descriptives.csv` and `batch-tests.csv` — one row per group and per test, with a `Table` column — plus a full statistics CSV and every chart the mapping supports for each table.

For a pipeline, the `spice-stats` binary in `src-tauri` runs the same engine without the window:

```sh
cargo run --release --bin spice-stats -- \
  --value value --group condition --exact --bayes results/*.csv
```

`--mode long|wide|paired` selects the layout; `--value`, `--group`, `--x`, `--a`, and `--b` take a 0-based index or a header name; `--value` accepts a comma-separated list in wide mode and defaults to every numeric column. `--alpha`, `--correction`, `--posthoc`, `--control`, `--exact`, `--permutations`, and `--bayes` map one-to-one to the panel. Results print as one JSON document per table, or land as one file per table with `--out <dir>`. The command accepts CSV, TSV, and semicolon files with quoted fields, CRLF, a byte-order mark, and missing markers.

Charts are handed to Figure Studio as image nodes.

## 10. Standalone documents (.spicedata)

`.spicedata` is a binary document owned by Data Studio; `.spiceproj` is the project container and stays separate. The file starts with the magic `SPDB`, a format version, and a flags byte. The JSON header carries the title, caption, source, mapping, chart and test settings, the node graph, revisions, and the audit trail; the table rows follow as length-prefixed UTF-8 cells, so the original cell text is preserved exactly instead of being re-parsed as floats. When compression makes the file smaller the payload is gzip-deflated (flag bit 0), and both stored and uncompressed lengths are recorded. Older JSON and gzip-JSON project files still open through `Open .spicedata` and `Import JSON`.

The build registers the extension with the operating system, so double-clicking a `.spicedata` file opens Data Studio with the document loaded.

## 11. Node graph

The `Graph` tab composes several operations over one table. The nodes are Source, Filter, Compute, Transform, Aggregate, Contingency, Script, Chart, and Panel.

- `Source` reads the document table, optionally a subset of columns, an offset, and a row limit.
- `Filter` keeps rows matching all or any conditions (`=`, `≠`, `>`, `≥`, `<`, `≤`, contains, does not contain, empty, non-empty, between, in list).
- `Compute` adds or overwrites a column from an expression. Bracketed headers such as `[odd name]` handle spaces; blank or non-numeric results become missing.
- `Transform` applies log10, ln, log2, sqrt, exp, square, absolute value, reciprocal, z-score, min–max, percent of total, or logit, overall or within a group, replacing the column or writing a new one.
- `Aggregate` groups by one column and reports n, mean, SD, SEM, median, Q1, Q3, min, max, or sum, optionally split by a series column.
- `Contingency` builds a two-way table and reports χ² (with optional Yates correction), Fisher's exact test for 2 × 2, McNemar when the rows are paired, Cramér's V, φ, expected counts, adjusted residuals, and odds and risk ratios with Woolf and Katz confidence intervals. The test runs in Rust.
- `Script` runs Lua 5.4 in a worker with only base, coroutine, table, string, utf8, and math available; `io`, `os`, `package`, and `debug` are removed. The script reads `headers` and `rows`, assigns new `headers` and `rows`, and `print`s to the log. Memory is capped at 64 MB and a run is stopped after 20 seconds.
- `Chart` maps an incoming table (long, wide, or paired), picks any of the 26 chart kinds, and carries the same design, test, legend, palette, series-style, and curve settings as the workbench.
- `Panel` composes the figures feeding it into a grid with a chosen column count, gap, and titles.

Nodes are connected by dragging between handles; Delete removes the selection. Every node shows its output — a table shape or a live thumbnail — plus its error or warnings. Execution is topological. Each node's cache key covers its configuration, its inputs' keys, and, for a source, the table hash, so an unchanged branch is served from the cache and an edit only reruns what depends on it. Chart nodes call the same Rust statistics as the workbench, so a graph chart and the Chart tab cannot disagree. A selected chart or panel can be exported as SVG or 300 dpi PNG, or sent to Figure Studio.
