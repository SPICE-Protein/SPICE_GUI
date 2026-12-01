// Data Studio statistics.
//
// Every estimate comes from a published crate: Welch/paired t, rank tests,
// ANOVA (one-way, two-way, repeated measures), post-hoc procedures, correlation,
// ROC/AUC and bootstrapping from `anofox-statistics`; OLS, logistic, mixed
// models, Kaplan–Meier and Cox from `anofox-regression`; Games–Howell and
// Dunnett from `tukey_test`; curve fits from `lmfit`; k-means from
// `anofox-ml-cluster` (sklearn's Lloyd, k-means++ seeding); the dendrogram from
// `kodama`; silhouette and accuracy from `rune-ml-metrics`.
// `statrs` supplies the distributions used for critical values and the few
// quantities that have no crate (Scheffé's F reference, the BIC Bayes factor),
// and `ndarray-stats` the descriptive statistics.
//
// All shape decisions live on the caller's side: the frontend decides which
// groups and x/y series exist and this module only measures them.

use std::cmp::Ordering;

use anofox_ml_cluster::{KMeans, KMeansInit};
use anofox_ml_core::FitUnsupervised;
use anofox_regression::faer::{Col, Mat};
use anofox_regression::prelude::*;
use anofox_regression::survival::cox::{coxph, CoxInput, CoxOptions};
use anofox_regression::survival::{kaplan_meier, SurvfitOptions};
use anofox_statistics::{
    auc, kruskal_wallis, log_rank, mann_whitney_u, one_way_anova, p_adjust, pairwise_t_test,
    pearson, permutation_t_test, repeated_measures_anova, roc_curve, spearman, t_test,
    two_way_anova, wilcoxon_signed_rank, Alternative, AnovaKind, PAdjustMethod, TTestKind,
};
use kernel_density_estimation::prelude::{
    KernelDensityEstimator, Normal as KernelNormal, Scott, UnivariateKDE,
};
use lmfit::Curve;
use ndarray::Array1;
use ndarray_stats::interpolate::Linear;
use ndarray_stats::Quantile1dExt;
use noisy_float::types::{n64, N64};
use rand::rngs::StdRng;
use rand::seq::SliceRandom;
use rand::SeedableRng;
use rune_ml_metrics::{silhouette_score, MatrixView, Metric};
use serde::{Deserialize, Serialize};
use anofox_statistics::multivariate::{pca_with_options, PcaOptions};
use statrs::distribution::{ContinuousCDF, FisherSnedecor, Normal, StudentsT};

// ------------------------------------------------------------------ request

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupInput {
    pub name: String,
    pub values: Vec<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedInput {
    pub a_name: String,
    pub a: Vec<f64>,
    pub b_name: String,
    pub b: Vec<f64>,
}

#[derive(Deserialize, Clone)]
pub struct PointInput {
    pub x: f64,
    pub y: f64,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SeriesInput {
    pub name: String,
    pub points: Vec<PointInput>,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DesignObservation {
    #[serde(default)]
    pub a: String,
    #[serde(default)]
    pub b: String,
    #[serde(default)]
    pub subject: String,
    #[serde(default)]
    pub time: String,
    pub value: f64,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DesignInput {
    pub kind: String,
    pub observations: Vec<DesignObservation>,
    #[serde(default = "default_true")]
    pub interaction: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SurvivalObservation {
    pub group: String,
    pub time: f64,
    pub event: bool,
    #[serde(default)]
    pub covariates: Vec<f64>,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SurvivalInput {
    pub observations: Vec<SurvivalObservation>,
    #[serde(default)]
    pub covariate_names: Vec<String>,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RocObservation {
    pub group: String,
    pub score: f64,
    pub truth: bool,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BlandObservation {
    pub a: f64,
    pub b: f64,
    #[serde(default)]
    pub label: String,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CurveInput {
    pub model: String,
    pub series: Vec<SeriesInput>,
    /// Response values of unknown samples; each is solved back to an x on the fitted curve.
    #[serde(default)]
    pub unknowns: Vec<f64>,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RegressionInput {
    pub mode: String,
    pub y_name: String,
    pub y: Vec<f64>,
    pub names: Vec<String>,
    pub predictors: Vec<Vec<f64>>,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MatrixInput {
    pub names: Vec<String>,
    pub rows: Vec<Vec<f64>>,
    pub labels: Vec<String>,
    #[serde(default = "default_clusters")]
    pub clusters: usize,
}

fn default_clusters() -> usize {
    3
}

#[derive(Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct TestSettings {
    #[serde(default)]
    pub exact: bool,
    #[serde(default)]
    pub permutations: usize,
    #[serde(default)]
    pub bayes: bool,
    #[serde(default)]
    pub posthoc: String,
    #[serde(default)]
    pub control: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalyzeRequest {
    pub groups: Vec<GroupInput>,
    #[serde(default)]
    pub paired: Option<PairedInput>,
    #[serde(default)]
    pub series: Vec<SeriesInput>,
    #[serde(default = "default_alpha")]
    pub alpha: f64,
    /// "holm" (default), "bonferroni", "sidak", "fdr" or "none".
    #[serde(default)]
    pub correction: String,
    /// Histogram bins; 0 asks for the Sturges rule.
    #[serde(default)]
    pub histogram_bins: usize,
    #[serde(default)]
    pub want_histogram: bool,
    /// Density estimates for violin plots.
    #[serde(default)]
    pub want_violin: bool,
    /// Normal quantiles for a Q–Q plot of the first group.
    #[serde(default)]
    pub want_qq: bool,
    #[serde(default)]
    pub design: Option<DesignInput>,
    #[serde(default)]
    pub survival: Option<SurvivalInput>,
    #[serde(default)]
    pub roc: Option<Vec<RocObservation>>,
    #[serde(default)]
    pub bland: Option<Vec<BlandObservation>>,
    #[serde(default)]
    pub curve: Option<CurveInput>,
    #[serde(default)]
    pub regression: Option<RegressionInput>,
    #[serde(default)]
    pub matrix: Option<MatrixInput>,
    #[serde(default)]
    pub settings: Option<TestSettings>,
}

fn default_alpha() -> f64 {
    0.05
}

// ----------------------------------------------------------------- response

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GroupSummary {
    pub name: String,
    pub n: usize,
    pub mean: f64,
    pub sd: Option<f64>,
    pub sem: Option<f64>,
    /// Half-width of the (1 - alpha) confidence interval of the mean.
    pub ci: Option<f64>,
    pub median: f64,
    pub q1: f64,
    pub q3: f64,
    pub min: f64,
    pub max: f64,
    pub whisker_low: f64,
    pub whisker_high: f64,
    pub outliers: Vec<f64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TestRow {
    /// welch-t | paired-t | mann-whitney | wilcoxon | anova | kruskal-wallis
    pub kind: String,
    /// None when the statistic is degenerate (zero variance, all ties).
    pub statistic: Option<f64>,
    pub df: Option<f64>,
    pub p: Option<f64>,
    pub n: usize,
    /// ANOVA eta squared or a rank-biserial correlation.
    pub effect: Option<f64>,
    /// JZS Bayes factor BF10, when requested.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bf10: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub method: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PairwiseRow {
    pub a: String,
    pub b: String,
    pub n_a: usize,
    pub n_b: usize,
    pub welch_p: Option<f64>,
    pub welch_p_adj: Option<f64>,
    pub mann_p: Option<f64>,
    pub mann_p_adj: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diff: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ci_low: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ci_high: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub posthoc_p: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub posthoc_p_adj: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effect: Option<f64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CorrelationRow {
    pub n: usize,
    pub pearson: Option<f64>,
    pub pearson_p: Option<f64>,
    pub spearman: Option<f64>,
    pub spearman_p: Option<f64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RegressionRow {
    pub n: usize,
    pub slope: f64,
    pub intercept: f64,
    pub r2: f64,
    pub slope_se: Option<f64>,
    pub slope_p: Option<f64>,
    pub slope_ci_low: Option<f64>,
    pub slope_ci_high: Option<f64>,
    pub x_min: f64,
    pub x_max: f64,
}

/// One sample of the mean-response confidence band drawn behind the fit.
#[derive(Serialize, Clone)]
pub struct BandPoint {
    pub x: f64,
    pub y: f64,
    pub low: f64,
    pub high: f64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HistogramSeries {
    pub name: String,
    pub counts: Vec<usize>,
}

/// Cell means of a two-factor design, for grouped and stacked bars.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DesignMatrix {
    pub factor_a: Vec<String>,
    pub factor_b: Vec<String>,
    /// `means[a][b]`, `None` for an empty cell.
    pub means: Vec<Vec<Option<f64>>>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ViolinSeries {
    pub name: String,
    pub points: Vec<CurvePoint>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Histogram {
    pub edges: Vec<f64>,
    pub series: Vec<HistogramSeries>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TableOut {
    pub id: String,
    pub title: String,
    pub columns: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub note: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Annotation {
    pub a: usize,
    pub b: usize,
    pub a_label: String,
    pub b_label: String,
    pub p: f64,
    pub stars: String,
    pub method: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SurvivalStep {
    pub time: f64,
    pub survival: f64,
    pub low: f64,
    pub high: f64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SurvivalGroup {
    pub name: String,
    pub n: usize,
    pub events: usize,
    pub median: Option<f64>,
    pub steps: Vec<SurvivalStep>,
    pub censored: Vec<f64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SurvivalTest {
    pub kind: String,
    pub statistic: f64,
    pub df: f64,
    pub p: f64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CoxRow {
    pub covariate: String,
    pub coef: f64,
    pub se: f64,
    pub hr: f64,
    pub ci_low: f64,
    pub ci_high: f64,
    pub p: f64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SurvivalResult {
    pub groups: Vec<SurvivalGroup>,
    pub tests: Vec<SurvivalTest>,
    pub cox: Vec<CoxRow>,
}

#[derive(Serialize, Clone)]
pub struct RocPoint {
    pub fpr: f64,
    pub tpr: f64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RocCutoff {
    pub threshold: f64,
    pub sensitivity: f64,
    pub specificity: f64,
    pub youden: f64,
    pub tp: usize,
    pub fp: usize,
    pub tn: usize,
    #[serde(rename = "fn")]
    pub fn_: usize,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RocCurve {
    pub name: String,
    pub n: usize,
    pub positives: usize,
    pub auc: f64,
    pub se: f64,
    pub ci_low: f64,
    pub ci_high: f64,
    pub points: Vec<RocPoint>,
    pub cutoffs: Vec<RocCutoff>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BlandPoint {
    pub mean: f64,
    pub diff: f64,
    pub label: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BlandResult {
    pub n: usize,
    pub bias: f64,
    pub sd: f64,
    pub lower: f64,
    pub upper: f64,
    pub ci_bias_low: f64,
    pub ci_bias_high: f64,
    pub slope: Option<f64>,
    pub slope_p: Option<f64>,
    pub points: Vec<BlandPoint>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CurveParam {
    pub name: String,
    pub estimate: f64,
    pub se: Option<f64>,
    pub ci_low: Option<f64>,
    pub ci_high: Option<f64>,
}

#[derive(Serialize, Clone)]
pub struct CurvePoint {
    pub x: f64,
    pub y: f64,
}

#[derive(Serialize, Clone)]
pub struct CurveBandPoint {
    pub x: f64,
    pub y: f64,
    pub low: f64,
    pub high: f64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CurveFit {
    pub name: String,
    pub model: String,
    pub formula: String,
    pub n: usize,
    pub params: Vec<CurveParam>,
    pub r2: f64,
    pub rmse: f64,
    pub aic: f64,
    pub ed50: Option<f64>,
    pub curve: Vec<CurvePoint>,
    pub band: Vec<CurveBandPoint>,
    pub residuals: Vec<CurvePoint>,
    pub inverse: Vec<CurvePoint>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NonlinearResult {
    pub model: String,
    pub fits: Vec<CurveFit>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PcaResult {
    pub names: Vec<String>,
    pub n: usize,
    pub means: Vec<f64>,
    pub sds: Vec<f64>,
    pub explained: Vec<f64>,
    pub cumulative: Vec<f64>,
    pub loadings: Vec<Vec<f64>>,
    pub scores: Vec<Vec<f64>>,
    pub labels: Vec<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ClusterRow {
    pub a: usize,
    pub b: usize,
    pub distance: f64,
    pub size: usize,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ClusterResult {
    pub k: usize,
    pub names: Vec<String>,
    pub centroids: Vec<Vec<f64>>,
    pub assignments: Vec<usize>,
    pub labels: Vec<String>,
    pub silhouette: Option<f64>,
    pub within: f64,
    pub dendrogram: Vec<ClusterRow>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Coefficient {
    pub name: String,
    pub estimate: f64,
    pub se: f64,
    pub statistic: f64,
    pub p: f64,
    pub ci_low: f64,
    pub ci_high: f64,
    pub odds_ratio: Option<f64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RegressionModel {
    pub mode: String,
    pub n: usize,
    pub r2: Option<f64>,
    pub adj_r2: Option<f64>,
    pub f: Option<f64>,
    pub f_p: Option<f64>,
    pub aic: Option<f64>,
    pub auc: Option<f64>,
    pub accuracy: Option<f64>,
    pub coefficients: Vec<Coefficient>,
    pub note: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalyzeResult {
    pub groups: Vec<GroupSummary>,
    pub tests: Vec<TestRow>,
    pub pairwise: Vec<PairwiseRow>,
    pub correlation: Option<CorrelationRow>,
    pub regression: Option<RegressionRow>,
    pub band: Vec<BandPoint>,
    pub histogram: Option<Histogram>,
    pub violin: Option<Vec<ViolinSeries>>,
    pub qq: Option<Vec<CurvePoint>>,
    /// Pairwise Pearson correlations of the matrix columns.
    pub matrix_correlation: Option<Vec<Vec<Option<f64>>>>,
    pub design_matrix: Option<DesignMatrix>,
    /// Stable warning codes the UI translates: no-groups, small-n,
    /// rank-approximation, no-correlation, zero-variance.
    pub warnings: Vec<String>,
    pub tables: Vec<TableOut>,
    pub annotations: Vec<Annotation>,
    pub survival: Option<SurvivalResult>,
    pub roc: Option<Vec<RocCurve>>,
    pub bland: Option<BlandResult>,
    pub nonlinear: Option<NonlinearResult>,
    pub pca: Option<PcaResult>,
    pub clusters: Option<ClusterResult>,
    pub regression_models: Option<RegressionModel>,
}


// ------------------------------------------------------------- distributions
//
// Every distribution used for a p-value or critical value comes from `statrs`.
// The test statistics themselves come from `anofox-statistics`,
// `anofox-regression`, `anofox-ml-cluster`, `tukey_test`, `lmfit`, `kodama`
// and `rune-ml-metrics`; this module only shapes their output for the UI.

fn finite_or_none(value: f64) -> Option<f64> {
    if value.is_finite() {
        Some(value)
    } else {
        None
    }
}

/// One entry of an optional coefficient column, NaN when absent.
fn column_value(values: &Option<Col<f64>>, index: usize) -> f64 {
    values.as_ref().map_or(f64::NAN, |values| values[index])
}


fn t_critical(alpha: f64, df: f64) -> Option<f64> {
    if !(df > 0.0) {
        return None;
    }
    let dist = StudentsT::new(0.0, 1.0, df).ok()?;
    finite_or_none(dist.inverse_cdf(1.0 - alpha.clamp(0.0005, 0.5) / 2.0))
}

fn z_critical(alpha: f64) -> Option<f64> {
    let dist = Normal::new(0.0, 1.0).ok()?;
    finite_or_none(dist.inverse_cdf(1.0 - alpha.clamp(0.0005, 0.5) / 2.0))
}

fn f_survival(statistic: f64, df1: f64, df2: f64) -> Option<f64> {
    if !(df1 > 0.0) || !(df2 > 0.0) || !statistic.is_finite() {
        return None;
    }
    let dist = FisherSnedecor::new(df1, df2).ok()?;
    finite_or_none((1.0 - dist.cdf(statistic.max(0.0))).clamp(0.0, 1.0))
}

// ----------------------------------------------------------------- summaries

fn mean_of(values: &[f64]) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    finite_or_none(Array1::from_vec(values.to_vec()).mean()?)
}

fn variance_of(values: &[f64]) -> Option<f64> {
    if values.len() < 2 {
        return None;
    }
    finite_or_none(Array1::from_vec(values.to_vec()).var(1.0))
}

fn quantile_of(values: &[f64], q: f64) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    let mut array: Array1<N64> = values.iter().map(|value| n64(*value)).collect();
    let value = array.quantile_mut(n64(q), &Linear).ok()?;
    finite_or_none(value.raw())
}

fn summarize(name: &str, values: &[f64], alpha: f64) -> Option<GroupSummary> {
    if values.is_empty() {
        return None;
    }
    let mean = mean_of(values)?;
    let n = values.len();
    let sd = variance_of(values).map(|variance| variance.sqrt());
    let sem = sd.map(|sd| sd / (n as f64).sqrt());
    let ci = match (sem, n) {
        (Some(sem), n) if n > 1 => t_critical(alpha, (n - 1) as f64).map(|t| t * sem),
        _ => None,
    };
    let median = quantile_of(values, 0.5)?;
    let q1 = quantile_of(values, 0.25)?;
    let q3 = quantile_of(values, 0.75)?;
    let min = values.iter().copied().fold(f64::INFINITY, f64::min);
    let max = values.iter().copied().fold(f64::NEG_INFINITY, f64::max);

    let iqr = q3 - q1;
    let lower_fence = q1 - 1.5 * iqr;
    let upper_fence = q3 + 1.5 * iqr;
    let mut whisker_low = q1;
    let mut whisker_high = q3;
    let mut outliers = Vec::new();
    for value in values {
        if *value < lower_fence || *value > upper_fence {
            outliers.push(*value);
        } else {
            whisker_low = whisker_low.min(*value);
            whisker_high = whisker_high.max(*value);
        }
    }
    outliers.sort_by(|a, b| a.partial_cmp(b).unwrap_or(Ordering::Equal));

    Some(GroupSummary {
        name: name.to_string(),
        n,
        mean,
        sd: sd.and_then(finite_or_none),
        sem: sem.and_then(finite_or_none),
        ci,
        median,
        q1,
        q3,
        min,
        max,
        whisker_low,
        whisker_high,
        outliers,
    })
}

// ------------------------------------------------------------ two-group tests

fn test_row(kind: &str, statistic: Option<f64>, df: Option<f64>, p: Option<f64>, n: usize) -> TestRow {
    TestRow {
        kind: kind.into(),
        statistic,
        df,
        p,
        n,
        effect: None,
        bf10: None,
        method: None,
    }
}

/// Composite Simpson integration of `f` over `[a, b]` with `n` panels.
fn simpson(f: impl Fn(f64) -> f64, a: f64, b: f64, n: usize) -> f64 {
    let panels = if n % 2 == 0 { n.max(2) } else { n + 1 };
    let h = (b - a) / panels as f64;
    if !h.is_finite() || h == 0.0 {
        return 0.0;
    }
    let mut total = f(a) + f(b);
    for step in 1..panels {
        let value = f(a + step as f64 * h);
        total += if step % 2 == 0 { 2.0 * value } else { 4.0 * value };
    }
    total * h / 3.0
}

/// Exact JZS Bayes factor for a two-group comparison (Rouder et al., 2009).
///
/// Searched crates.io for `bayes factor`, `jzs`, `bayesian t-test` and
/// `bayesfactor`; none implements the JZS integral. The Cauchy-prior integral
/// BF10 = ∫ (1+ng)^-1/2 (1 + t²/((1+ng)ν))^{-(ν+1)/2} (2π)^-1/2 g^-3/2
/// e^{-1/(2g)} dg, divided by (1+t²/ν)^{-(ν+1)/2}, is evaluated numerically
/// here instead of the earlier BIC approximation.
fn bf10_jzs(t: f64, n: f64, df: f64) -> Option<f64> {
    if !t.is_finite() || !(n > 0.0) || !(df > 0.0) {
        return None;
    }
    let t2 = t * t;
    let exponent = -(df + 1.0) / 2.0;
    let total = simpson(
        |u| {
            if u <= 0.0 || u >= 1.0 {
                return 0.0;
            }
            let g = u / (1.0 - u);
            let dg = 1.0 / ((1.0 - u) * (1.0 - u));
            // Cauchy(0, r = √2/2) as a normal mixture: δ|g ~ N(0, r² g) with
            // the unit-scale inverse-χ² mixing density below.
            let scale = 1.0 + n * g * 0.5;
            scale.powf(-0.5)
                * (1.0 + t2 / (scale * df)).powf(exponent)
                * (-1.0 / (2.0 * g)).exp()
                * g.powf(-1.5)
                * dg
                / (2.0 * std::f64::consts::PI).sqrt()
        },
        0.0,
        1.0,
        4000,
    );
    let denominator = (1.0 + t2 / df).powf(exponent);
    finite_or_none(total / denominator)
}

/// Two-sided Dunnett p-value for `k` groups including the control.
///
/// Searched crates.io for `dunnett` and `multivariate t`; `tukey_test`
/// computes the simultaneous interval but exposes no p-value, and `statrs`
/// has no multivariate t distribution. The exact probability is therefore
/// integrated here from its definition (Dunnett, 1955):
/// P(max |T_i| ≤ t) = E_{s,z}[ ∏_i (Φ((c_i + z/√n₀)√n_i) − Φ((c_i − z/√n₀)√n_i)) ],
/// with c_i = t·s·√(1/n_i + 1/n₀), z ~ N(0,1), and s = √(χ²_ν/ν).
fn dunnett_p_value(t: f64, sizes: &[f64], control: usize, df: f64) -> Option<f64> {
    let k = sizes.len();
    if !t.is_finite() || t < 0.0 || !(df > 0.0) || k < 2 || control >= k {
        return None;
    }
    let n0 = sizes[control];
    if !(n0 > 0.0) || sizes.iter().any(|size| *size <= 0.0) {
        return None;
    }
    let normal = Normal::new(0.0, 1.0).ok()?;
    let half = df / 2.0;
    let log_gamma = statrs::function::gamma::ln_gamma(half);

    let tail = 8.0 / (2.0 * df).sqrt() + 8.0 / df;
    let s_low = (1.0 - tail).max(1e-3);
    let s_high = 1.0 + tail;

    // Probability that every treatment lies within the band, conditional on s.
    let conditional = |s: f64| -> f64 {
        let density = {
            let log = (half - 1.0) * (df * s * s).ln() - df * s * s / 2.0
                + (2.0 * df * s).ln()
                - half * std::f64::consts::LN_2
                - log_gamma;
            log.exp()
        };
        if !(density > 0.0) {
            return 0.0;
        }
        let root_n0 = n0.sqrt();
        let band = simpson(
            |z| {
                let mut product = 1.0;
                for (index, size) in sizes.iter().enumerate() {
                    if index == control {
                        continue;
                    }
                    let root = size.sqrt();
                    let c = t * s * (1.0 / size + 1.0 / n0).sqrt();
                    let low = normal.cdf((z / root_n0 - c) * root);
                    let high = normal.cdf((z / root_n0 + c) * root);
                    product *= high - low;
                    if product <= 0.0 {
                        break;
                    }
                }
                product * (-0.5 * z * z).exp() / (2.0 * std::f64::consts::PI).sqrt()
            },
            -9.0,
            9.0,
            400,
        );
        density * band
    };

    let inside = simpson(conditional, s_low, s_high, 600);
    finite_or_none((1.0 - inside).clamp(0.0, 1.0))
}

fn bf10_for(row: &TestRow, n: usize, paired: bool) -> Option<f64> {
    let t = row.statistic?;
    let n = n as f64;
    let df = if paired { n - 1.0 } else { n - 2.0 };
    bf10_jzs(t, n, df)
}

fn welch_row(a: &[f64], b: &[f64], alpha: f64) -> Option<TestRow> {
    let result = t_test(
        a,
        b,
        TTestKind::Welch,
        Alternative::TwoSided,
        0.0,
        Some(1.0 - alpha),
    )
    .ok()?;
    Some(test_row(
        "welch-t",
        finite_or_none(result.statistic),
        finite_or_none(result.df),
        finite_or_none(result.p_value),
        a.len() + b.len(),
    ))
}

fn paired_row(a: &[f64], b: &[f64], alpha: f64) -> Option<TestRow> {
    let n = a.len().min(b.len());
    if n < 2 {
        return None;
    }
    let result = t_test(
        &a[..n],
        &b[..n],
        TTestKind::Paired,
        Alternative::TwoSided,
        0.0,
        Some(1.0 - alpha),
    )
    .ok()?;
    Some(test_row(
        "paired-t",
        finite_or_none(result.statistic),
        finite_or_none(result.df),
        finite_or_none(result.p_value),
        n,
    ))
}

fn has_ties(values: &[f64]) -> bool {
    let mut sorted = values.to_vec();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(Ordering::Equal));
    sorted.windows(2).any(|pair| pair[0] == pair[1])
}

fn mann_whitney_row(a: &[f64], b: &[f64], exact: bool, alpha: f64) -> Option<TestRow> {
    let use_exact = exact && !has_ties(a) && !has_ties(b) && a.len() * b.len() <= 10_000;
    let result = mann_whitney_u(
        a,
        b,
        Alternative::TwoSided,
        true,
        use_exact,
        Some(1.0 - alpha),
        None,
    )
    .ok()?;
    let mut row = test_row(
        "mann-whitney",
        finite_or_none(result.statistic),
        None,
        finite_or_none(result.p_value),
        a.len() + b.len(),
    );
    row.method = Some(if use_exact {
        "exact".into()
    } else {
        "normal approximation".into()
    });
    Some(row)
}

fn wilcoxon_row(a: &[f64], b: &[f64], exact: bool, alpha: f64) -> Option<TestRow> {
    let n = a.len().min(b.len());
    if n < 2 {
        return None;
    }
    let use_exact = exact && !has_ties(&a[..n]) && !has_ties(&b[..n]);
    let result = wilcoxon_signed_rank(
        &a[..n],
        &b[..n],
        Alternative::TwoSided,
        true,
        use_exact,
        Some(1.0 - alpha),
        None,
    )
    .ok()?;
    let mut row = test_row(
        "wilcoxon",
        finite_or_none(result.statistic),
        None,
        finite_or_none(result.p_value),
        n,
    );
    row.method = Some(if use_exact {
        "exact".into()
    } else {
        "normal approximation".into()
    });
    Some(row)
}

fn anova_row(groups: &[&[f64]], alpha: f64) -> Option<TestRow> {
    let result = one_way_anova(groups, AnovaKind::Fisher).ok()?;
    let effect = match (result.ss_between, result.ss_within) {
        (Some(between), Some(within)) if between + within > 0.0 => {
            finite_or_none(between / (between + within))
        }
        _ => None,
    };
    let mut row = test_row(
        "anova",
        finite_or_none(result.statistic),
        finite_or_none(result.df_within),
        finite_or_none(result.p_value),
        groups.iter().map(|group| group.len()).sum(),
    );
    row.effect = effect;
    let _ = alpha;
    Some(row)
}

/// Exact enumeration is capped so a large table falls back to Monte Carlo
/// instead of freezing the window.
const MAX_EXACT_KRUSKAL_ASSIGNMENTS: u64 = 200_000;
const MAX_MONTE_CARLO_DRAWS: usize = 20_000;

fn kruskal_row(groups: &[&[f64]], settings: &TestSettings) -> Option<TestRow> {
    let result = kruskal_wallis(groups).ok()?;
    let mut row = test_row(
        "kruskal-wallis",
        finite_or_none(result.statistic),
        finite_or_none(result.df),
        finite_or_none(result.p_value),
        groups.iter().map(|group| group.len()).sum(),
    );
    if settings.exact || settings.permutations >= 100 {
        if let Some(permutation) = kruskal_permutation_p(groups, settings.exact, settings.permutations) {
            row.p = Some(permutation.p);
            row.method = Some(if permutation.exact {
                format!("exact permutation ({} assignments)", permutation.draws)
            } else {
                format!("{} permutations (Monte Carlo)", permutation.draws)
            });
        }
    }
    Some(row)
}

/// Ranks pooled values, giving tied observations their average rank.
fn average_ranks(values: &[f64]) -> Vec<f64> {
    let mut order: Vec<usize> = (0..values.len()).collect();
    order.sort_by(|left, right| {
        values[*left]
            .partial_cmp(&values[*right])
            .unwrap_or(Ordering::Equal)
    });
    let mut ranks = vec![0.0; values.len()];
    let mut start = 0usize;
    while start < order.len() {
        let mut end = start + 1;
        while end < order.len() && values[order[end]] == values[order[start]] {
            end += 1;
        }
        // Positions start+1 ..= end share the average of their 1-based ranks.
        let rank = ((start + 1) as f64 + end as f64) / 2.0;
        for position in start..end {
            ranks[order[position]] = rank;
        }
        start = end;
    }
    ranks
}

/// Kruskal–Wallis H for ranks already grouped into contiguous blocks.
fn kruskal_h(sizes: &[usize], ranks: &[f64]) -> f64 {
    let n = ranks.len() as f64;
    if n < 2.0 {
        return f64::NAN;
    }
    let mut sorted = ranks.to_vec();
    sorted.sort_by(|left, right| left.partial_cmp(right).unwrap_or(Ordering::Equal));
    let mut ties = 0.0;
    let mut start = 0usize;
    while start < sorted.len() {
        let mut end = start + 1;
        while end < sorted.len() && sorted[end] == sorted[start] {
            end += 1;
        }
        let tie = (end - start) as f64;
        ties += tie * tie * tie - tie;
        start = end;
    }
    let denominator = 1.0 - ties / (n * n * n - n);
    if denominator <= 0.0 {
        return f64::NAN;
    }

    let mut cursor = 0usize;
    let mut between = 0.0;
    for &size in sizes {
        if size == 0 {
            continue;
        }
        let block = &ranks[cursor..cursor + size];
        let mean = block.iter().sum::<f64>() / size as f64;
        between += size as f64 * (mean - (n + 1.0) / 2.0).powi(2);
        cursor += size;
    }
    12.0 * between / (n * (n + 1.0)) / denominator
}

struct KruskalPermutation {
    p: f64,
    draws: usize,
    exact: bool,
}

fn binomial_capped(n: u64, k: u64, cap: u64) -> u64 {
    let k = k.min(n.saturating_sub(k));
    let mut value = 1u64;
    for step in 0..k {
        value = value.saturating_mul(n - step) / (step + 1);
        if value > cap {
            return cap + 1;
        }
    }
    value
}

/// Number of ways to label pooled positions with the given group sizes.
fn assignment_count(sizes: &[usize], cap: u64) -> Option<u64> {
    let mut total = 1u64;
    let mut remaining: u64 = sizes.iter().sum::<usize>() as u64;
    for (index, &size) in sizes.iter().enumerate() {
        if index == sizes.len() - 1 {
            break;
        }
        total = total.saturating_mul(binomial_capped(remaining, size as u64, cap));
        remaining -= size as u64;
        if total > cap {
            return None;
        }
    }
    Some(total)
}

struct KruskalEnumerator<'a> {
    ranks: &'a [f64],
    sizes: &'a [usize],
    remaining: Vec<usize>,
    sums: Vec<f64>,
    observed: f64,
    extreme: usize,
}

impl KruskalEnumerator<'_> {
    fn visit(&mut self, position: usize) {
        if position == self.ranks.len() {
            let n = self.ranks.len() as f64;
            let mut between = 0.0;
            for (group, &size) in self.sizes.iter().enumerate() {
                if size == 0 {
                    continue;
                }
                let mean = self.sums[group] / size as f64;
                between += size as f64 * (mean - (n + 1.0) / 2.0).powi(2);
            }
            let mut sorted = self.ranks.to_vec();
            sorted.sort_by(|left, right| left.partial_cmp(right).unwrap_or(Ordering::Equal));
            let mut ties = 0.0;
            let mut start = 0usize;
            while start < sorted.len() {
                let mut end = start + 1;
                while end < sorted.len() && sorted[end] == sorted[start] {
                    end += 1;
                }
                let tie = (end - start) as f64;
                ties += tie * tie * tie - tie;
                start = end;
            }
            let denominator = 1.0 - ties / (n * n * n - n);
            let h = 12.0 * between / (n * (n + 1.0)) / denominator;
            if h >= self.observed - 1e-12 {
                self.extreme += 1;
            }
            return;
        }
        for group in 0..self.sizes.len() {
            if self.remaining[group] == 0 {
                continue;
            }
            self.remaining[group] -= 1;
            self.sums[group] += self.ranks[position];
            self.visit(position + 1);
            self.sums[group] -= self.ranks[position];
            self.remaining[group] += 1;
        }
    }
}

/// Exact conditional Kruskal–Wallis p by enumerating every assignment of the
/// pooled ranks, with a deterministic Monte Carlo fallback once the count is
/// too large. Ties keep their average ranks, as in the asymptotic statistic.
fn kruskal_permutation_p(
    groups: &[&[f64]],
    exact: bool,
    requested: usize,
) -> Option<KruskalPermutation> {
    let sizes: Vec<usize> = groups.iter().map(|group| group.len()).collect();
    if sizes.iter().any(|&size| size == 0) {
        return None;
    }
    let pooled: Vec<f64> = groups.iter().flat_map(|group| group.iter().copied()).collect();
    if pooled.len() < 3 || !pooled.iter().all(|value| value.is_finite()) {
        return None;
    }
    let ranks = average_ranks(&pooled);
    let observed = kruskal_h(&sizes, &ranks);
    if !observed.is_finite() {
        return None;
    }

    if exact {
        if let Some(total) = assignment_count(&sizes, MAX_EXACT_KRUSKAL_ASSIGNMENTS) {
            let mut enumerator = KruskalEnumerator {
                ranks: &ranks,
                sizes: &sizes,
                remaining: sizes.clone(),
                sums: vec![0.0; sizes.len()],
                observed,
                extreme: 0,
            };
            enumerator.visit(0);
            return Some(KruskalPermutation {
                p: (enumerator.extreme as f64 / total as f64).clamp(0.0, 1.0),
                draws: total as usize,
                exact: true,
            });
        }
    }

    let draws = if requested >= 100 {
        requested.min(MAX_MONTE_CARLO_DRAWS)
    } else {
        MAX_MONTE_CARLO_DRAWS
    };
    let mut rng = StdRng::seed_from_u64(7);
    let mut shuffled = ranks.clone();
    let mut extreme = 0usize;
    for _ in 0..draws {
        shuffled.shuffle(&mut rng);
        if kruskal_h(&sizes, &shuffled) >= observed - 1e-12 {
            extreme += 1;
        }
    }
    Some(KruskalPermutation {
        p: ((extreme + 1) as f64 / (draws + 1) as f64).clamp(0.0, 1.0),
        draws,
        exact: false,
    })
}

// --------------------------------------------------------- multiplicity control

fn adjust_p(p_values: &[Option<f64>], correction: &str) -> Vec<Option<f64>> {
    let present: Vec<f64> = p_values.iter().filter_map(|value| *value).collect();
    if present.is_empty() || correction == "none" {
        return p_values.to_vec();
    }
    let adjusted: Vec<f64> = if correction == "sidak" {
        // `anofox-statistics` implements R's p.adjust methods, which do not
        // include Šidák; the closed form 1 − (1 − p)^m is used directly.
        let m = present.len() as f64;
        present.iter().map(|p| 1.0 - (1.0 - p).powf(m)).collect()
    } else {
        let method = match correction {
            "bonferroni" => PAdjustMethod::Bonferroni,
            "fdr" => PAdjustMethod::BH,
            _ => PAdjustMethod::Holm,
        };
        p_adjust(&present, method)
    };
    let mut cursor = 0usize;
    p_values
        .iter()
        .map(|value| {
            if value.is_some() {
                let adjusted = adjusted.get(cursor).copied();
                cursor += 1;
                adjusted
            } else {
                None
            }
        })
        .collect()
}

fn stars_for(p: f64) -> String {
    if p <= 0.0001 {
        "****".into()
    } else if p <= 0.001 {
        "***".into()
    } else if p <= 0.01 {
        "**".into()
    } else if p <= 0.05 {
        "*".into()
    } else {
        "ns".into()
    }
}

// --------------------------------------------------------------- post-hoc tests

#[derive(Clone, Copy, PartialEq)]
enum Posthoc {
    Tukey,
    Dunnett,
    GamesHowell,
    Dunn,
    Bonferroni,
    Holm,
    Sidak,
    Scheffe,
    Lsd,
}

fn parse_posthoc(name: &str) -> Posthoc {
    match name {
        "dunnett" => Posthoc::Dunnett,
        "gamesHowell" | "games-howell" => Posthoc::GamesHowell,
        "dunn" => Posthoc::Dunn,
        "bonferroni" => Posthoc::Bonferroni,
        "holm" => Posthoc::Holm,
        "sidak" => Posthoc::Sidak,
        "scheffe" => Posthoc::Scheffe,
        "lsd" => Posthoc::Lsd,
        _ => Posthoc::Tukey,
    }
}

fn posthoc_name(method: Posthoc) -> &'static str {
    match method {
        Posthoc::Tukey => "Tukey HSD",
        Posthoc::Dunnett => "Dunnett",
        Posthoc::GamesHowell => "Games–Howell",
        Posthoc::Dunn => "Dunn",
        Posthoc::Bonferroni => "Bonferroni t",
        Posthoc::Holm => "Holm t",
        Posthoc::Sidak => "Šidák t",
        Posthoc::Scheffe => "Scheffé",
        Posthoc::Lsd => "LSD",
    }
}

/// One post-hoc result per ordered pair `(i, j)`, `i < j`.
#[derive(Default, Clone)]
struct PosthocCell {
    p: Option<f64>,
    p_adj: Option<f64>,
    diff: Option<f64>,
    ci_low: Option<f64>,
    ci_high: Option<f64>,
}

fn empty_cells(k: usize) -> Vec<PosthocCell> {
    vec![PosthocCell::default(); k * (k - 1) / 2]
}

fn pair_index(k: usize, i: usize, j: usize) -> usize {
    let (i, j) = if i < j { (i, j) } else { (j, i) };
    let mut index = 0usize;
    for row in 0..i {
        index += k - row - 1;
    }
    index + (j - i - 1)
}

fn run_posthoc(
    groups: &[&[f64]],
    method: Posthoc,
    correction: &str,
    control: Option<usize>,
    alpha: f64,
    warnings: &mut Vec<String>,
) -> Vec<PosthocCell> {
    let k = groups.len();
    let mut cells = empty_cells(k);
    if k < 2 {
        return cells;
    }
    let values: Vec<f64> = groups.iter().flat_map(|group| group.iter().copied()).collect();
    let mut labels: Vec<usize> = Vec::with_capacity(values.len());
    for (index, group) in groups.iter().enumerate() {
        labels.extend(std::iter::repeat(index).take(group.len()));
    }
    let owned: Vec<Vec<f64>> = groups.iter().map(|group| group.to_vec()).collect();

    match method {
        Posthoc::Tukey => match anofox_statistics::tukey_hsd(&values, &labels, 1.0 - alpha) {
            Ok(result) => {
                for comparison in result.comparisons {
                    let index = pair_index(k, comparison.group1, comparison.group2);
                    cells[index] = PosthocCell {
                        p: finite_or_none(comparison.p_value),
                        p_adj: finite_or_none(comparison.p_adj),
                        diff: finite_or_none(comparison.estimate),
                        ci_low: comparison.conf_low.and_then(finite_or_none),
                        ci_high: comparison.conf_high.and_then(finite_or_none),
                    };
                }
            }
            Err(_) => warnings.push("posthoc-failed".into()),
        },
        Posthoc::GamesHowell => match tukey_test::games_howell(&owned, alpha) {
            Ok(result) => {
                for comparison in result.comparisons {
                    let index = pair_index(k, comparison.group_i, comparison.group_j);
                    cells[index] = PosthocCell {
                        p: finite_or_none(comparison.p_value),
                        p_adj: finite_or_none(comparison.p_value),
                        diff: finite_or_none(comparison.mean_diff),
                        ci_low: finite_or_none(comparison.ci_lower),
                        ci_high: finite_or_none(comparison.ci_upper),
                    };
                }
            }
            Err(_) => warnings.push("posthoc-failed".into()),
        },
        Posthoc::Dunnett => {
            let control = control.unwrap_or(0).min(k - 1);
            match tukey_test::dunnett(&owned, control, alpha) {
                Ok(result) => {
                    let sizes: Vec<f64> = owned.iter().map(|group| group.len() as f64).collect();
                    let df = owned.iter().map(Vec::len).sum::<usize>() - k;
                    for comparison in result.comparisons {
                        let index = pair_index(k, control, comparison.treatment);
                        // The crate reports the simultaneous interval and the
                        // t statistic; the two-sided Dunnett p-value is the
                        // familywise probability integrated from its
                        // definition over the same k, ν and group sizes.
                        let p = dunnett_p_value(comparison.t_statistic.abs(), &sizes, control, df as f64);
                        cells[index] = PosthocCell {
                            p,
                            p_adj: p,
                            diff: finite_or_none(comparison.mean_diff),
                            ci_low: finite_or_none(comparison.ci_lower),
                            ci_high: finite_or_none(comparison.ci_upper),
                        };
                    }
                }
                Err(_) => warnings.push("posthoc-failed".into()),
            }
        }
        Posthoc::Dunn => match anofox_statistics::dunn_test(&values, &labels, PAdjustMethod::Holm) {
            Ok(result) => {
                for comparison in result.comparisons {
                    let index = pair_index(k, comparison.group1, comparison.group2);
                    cells[index] = PosthocCell {
                        p: finite_or_none(comparison.p_value),
                        p_adj: finite_or_none(comparison.p_adj),
                        diff: finite_or_none(comparison.estimate),
                        ci_low: comparison.conf_low.and_then(finite_or_none),
                        ci_high: comparison.conf_high.and_then(finite_or_none),
                    };
                }
            }
            Err(_) => warnings.push("posthoc-failed".into()),
        },
        Posthoc::Bonferroni | Posthoc::Holm | Posthoc::Lsd => {
            let adjustment = match method {
                Posthoc::Bonferroni => PAdjustMethod::Bonferroni,
                Posthoc::Holm => PAdjustMethod::Holm,
                _ => PAdjustMethod::None,
            };
            match pairwise_t_test(&values, &labels, true, adjustment, Alternative::TwoSided) {
                Ok(result) => {
                    for comparison in result.comparisons {
                        let index = pair_index(k, comparison.group1, comparison.group2);
                        cells[index] = PosthocCell {
                            p: finite_or_none(comparison.p_value),
                            p_adj: finite_or_none(comparison.p_adj),
                            diff: finite_or_none(comparison.estimate),
                            ci_low: comparison.conf_low.and_then(finite_or_none),
                            ci_high: comparison.conf_high.and_then(finite_or_none),
                        };
                    }
                }
                Err(_) => warnings.push("posthoc-failed".into()),
            }
        }
        Posthoc::Sidak | Posthoc::Scheffe => {
            let result =
                match pairwise_t_test(&values, &labels, true, PAdjustMethod::None, Alternative::TwoSided) {
                    Ok(result) => result,
                    Err(_) => {
                        warnings.push("posthoc-failed".into());
                        return cells;
                    }
                };
            let df = result
                .comparisons
                .first()
                .and_then(|comparison| comparison.df)
                .unwrap_or((values.len() - k) as f64);
            let m = result.comparisons.len() as f64;
            for comparison in result.comparisons {
                let index = pair_index(k, comparison.group1, comparison.group2);
                let adjusted = match method {
                    Posthoc::Sidak => Some(1.0 - (1.0 - comparison.p_value).powf(m)),
                    // Scheffé: p = P(F_{k-1, N-k} > t² / (k-1)), from the
                    // F distribution provided by statrs.
                    _ => f_survival(
                        comparison.statistic * comparison.statistic / (k as f64 - 1.0),
                        k as f64 - 1.0,
                        df,
                    ),
                }
                .and_then(finite_or_none);
                cells[index] = PosthocCell {
                    p: finite_or_none(comparison.p_value),
                    p_adj: adjusted,
                    diff: finite_or_none(comparison.estimate),
                    ci_low: comparison.conf_low.and_then(finite_or_none),
                    ci_high: comparison.conf_high.and_then(finite_or_none),
                };
            }
            let _ = correction;
        }
    }
    cells
}

// ------------------------------------------------------- correlation / fit

pub struct Fit {
    pub correlation: Option<CorrelationRow>,
    pub regression: Option<RegressionRow>,
    pub band: Vec<BandPoint>,
}

fn fit_points(points: &[PointInput], alpha: f64) -> Fit {
    let empty = Fit {
        correlation: None,
        regression: None,
        band: Vec::new(),
    };
    if points.len() < 3 {
        return empty;
    }
    let xs: Vec<f64> = points.iter().map(|point| point.x).collect();
    let ys: Vec<f64> = points.iter().map(|point| point.y).collect();

    let pearson_result = pearson(&xs, &ys, None).ok();
    let spearman_result = spearman(&xs, &ys, None).ok();
    let correlation = CorrelationRow {
        n: points.len(),
        pearson: pearson_result
            .as_ref()
            .and_then(|result| finite_or_none(result.estimate)),
        pearson_p: pearson_result
            .as_ref()
            .and_then(|result| finite_or_none(result.p_value)),
        spearman: spearman_result
            .as_ref()
            .and_then(|result| finite_or_none(result.estimate)),
        spearman_p: spearman_result
            .as_ref()
            .and_then(|result| finite_or_none(result.p_value)),
    };

    let x_matrix = Mat::from_fn(points.len(), 1, |row, _| xs[row]);
    let y_col = Col::from_fn(points.len(), |row| ys[row]);
    let fitted = match OlsRegressor::builder()
        .with_intercept(true)
        .compute_inference(true)
        .confidence_level(1.0 - alpha)
        .build()
        .fit(&x_matrix, &y_col)
    {
        Ok(fitted) => fitted,
        Err(_) => {
            return Fit {
                correlation: Some(correlation),
                regression: None,
                band: Vec::new(),
            }
        }
    };
    let result = fitted.result();
    let slope = if result.coefficients.nrows() > 0 { result.coefficients[0] } else { f64::NAN };
    let intercept = result.intercept.unwrap_or(f64::NAN);
    let slope_se = result
        .std_errors
        .as_ref().map(|errors| errors[0])
        .and_then(finite_or_none);
    let slope_p = result
        .p_values
        .as_ref().map(|values| values[0])
        .and_then(finite_or_none);
    let slope_ci_low = result
        .conf_interval_lower
        .as_ref().map(|values| values[0])
        .and_then(finite_or_none);
    let slope_ci_high = result
        .conf_interval_upper
        .as_ref().map(|values| values[0])
        .and_then(finite_or_none);

    let x_min = xs.iter().copied().fold(f64::INFINITY, f64::min);
    let x_max = xs.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let steps = 60usize;
    let grid = Mat::from_fn(steps + 1, 1, |row, _| {
        x_min + (x_max - x_min) * row as f64 / steps as f64
    });
    let prediction = fitted.predict_with_interval(&grid, Some(IntervalType::Confidence), 1.0 - alpha);
    let band: Vec<BandPoint> = (0..=steps)
        .filter_map(|row| {
            Some(BandPoint {
                x: grid[(row, 0)],
                y: prediction.fit[row],
                low: prediction.lower[row],
                high: prediction.upper[row],
            })
        })
        .filter(|point| {
            point.x.is_finite()
                && point.y.is_finite()
                && point.low.is_finite()
                && point.high.is_finite()
        })
        .collect();

    Fit {
        correlation: Some(correlation),
        regression: Some(RegressionRow {
            n: points.len(),
            slope,
            intercept,
            r2: result.r_squared,
            slope_se,
            slope_p,
            slope_ci_low,
            slope_ci_high,
            x_min,
            x_max,
        }),
        band,
    }
}

// ----------------------------------------------------------- curve models
//
// The models are fitted by `lmfit`; each struct only spells out the equation
// and its starting point. Starting values are taken from the observed range,
// which is all `lmfit` needs to converge on dose–response data.

#[derive(lmfit::Model)]
struct FourPl {
    #[param(value = 1.0)]
    top: f64,
    #[param(value = 0.0)]
    bottom: f64,
    #[param(value = 1.0, min = 0.0)]
    ec50: f64,
    #[param(value = 1.0)]
    hill: f64,
}

impl Curve for FourPl {
    fn eval(&self, x: f64) -> f64 {
        self.bottom + (self.top - self.bottom) / (1.0 + (x / self.ec50).powf(self.hill))
    }
}

#[derive(lmfit::Model)]
struct ThreePl {
    #[param(value = 1.0)]
    top: f64,
    #[param(value = 1.0, min = 0.0)]
    ec50: f64,
    #[param(value = 1.0)]
    hill: f64,
}

impl Curve for ThreePl {
    fn eval(&self, x: f64) -> f64 {
        self.top / (1.0 + (x / self.ec50).powf(self.hill))
    }
}

#[derive(lmfit::Model)]
struct FivePl {
    #[param(value = 1.0)]
    top: f64,
    #[param(value = 0.0)]
    bottom: f64,
    #[param(value = 1.0, min = 0.0)]
    ec50: f64,
    #[param(value = 1.0)]
    hill: f64,
    #[param(value = 1.0)]
    asymmetry: f64,
}

impl Curve for FivePl {
    fn eval(&self, x: f64) -> f64 {
        self.bottom
            + (self.top - self.bottom)
                / (1.0 + (x / self.ec50).powf(self.hill)).powf(self.asymmetry)
    }
}

#[derive(lmfit::Model)]
struct Hill {
    #[param(value = 1.0)]
    top: f64,
    #[param(value = 1.0, min = 0.0)]
    ec50: f64,
    #[param(value = 1.0)]
    hill: f64,
}

impl Curve for Hill {
    fn eval(&self, x: f64) -> f64 {
        let xh = x.powf(self.hill);
        self.top * xh / (self.ec50.powf(self.hill) + xh)
    }
}

#[derive(lmfit::Model)]
struct MichaelisMenten {
    #[param(value = 1.0)]
    vmax: f64,
    #[param(value = 1.0, min = 0.0)]
    km: f64,
}

impl Curve for MichaelisMenten {
    fn eval(&self, x: f64) -> f64 {
        self.vmax * x / (self.km + x)
    }
}

#[derive(lmfit::Model)]
struct Exponential {
    #[param(value = 1.0)]
    a: f64,
    #[param(value = 1.0)]
    b: f64,
}

impl Curve for Exponential {
    fn eval(&self, x: f64) -> f64 {
        self.a * (self.b * x).exp()
    }
}

#[derive(lmfit::Model)]
struct LogisticGrowth {
    #[param(value = 1.0)]
    top: f64,
    #[param(value = 1.0)]
    k: f64,
    #[param(value = 0.0)]
    x0: f64,
}

impl Curve for LogisticGrowth {
    fn eval(&self, x: f64) -> f64 {
        self.top / (1.0 + (-self.k * (x - self.x0)).exp())
    }
}

#[derive(lmfit::Model)]
struct Gompertz {
    #[param(value = 1.0)]
    top: f64,
    #[param(value = 1.0)]
    k: f64,
    #[param(value = 0.0)]
    x0: f64,
}

impl Curve for Gompertz {
    fn eval(&self, x: f64) -> f64 {
        self.top * (-(-self.k * (x - self.x0)).exp()).exp()
    }
}

#[derive(lmfit::Model)]
struct Polynomial2 {
    #[param(value = 0.0)]
    a: f64,
    #[param(value = 0.0)]
    b: f64,
    #[param(value = 0.0)]
    c: f64,
}

impl Curve for Polynomial2 {
    fn eval(&self, x: f64) -> f64 {
        self.a + self.b * x + self.c * x * x
    }
}

#[derive(lmfit::Model)]
struct Polynomial3 {
    #[param(value = 0.0)]
    a: f64,
    #[param(value = 0.0)]
    b: f64,
    #[param(value = 0.0)]
    c: f64,
    #[param(value = 0.0)]
    d: f64,
}

impl Curve for Polynomial3 {
    fn eval(&self, x: f64) -> f64 {
        self.a + self.b * x + self.c * x * x + self.d * x * x * x
    }
}

fn curve_formula(model: &str) -> &'static str {
    match model {
        "3pl" => "top / (1 + (x/ec50)^hill)",
        "5pl" => "bottom + (top - bottom) / (1 + (x/ec50)^hill)^asymmetry",
        "hill" => "top * x^hill / (ec50^hill + x^hill)",
        "michaelisMenten" => "vmax * x / (km + x)",
        "exponential" => "a * exp(b * x)",
        "logistic" => "top / (1 + exp(-k * (x - x0)))",
        "gompertz" => "top * exp(-exp(-k * (x - x0)))",
        "polynomial2" => "a + b*x + c*x^2",
        "polynomial3" => "a + b*x + c*x^2 + d*x^3",
        _ => "bottom + (top - bottom) / (1 + (x/ec50)^hill)",
    }
}

fn invert_curve<C: Curve>(
    model: &C,
    x_min: f64,
    x_max: f64,
    unknowns: &[f64],
) -> Vec<CurvePoint> {
    let mut points: Vec<CurvePoint> = Vec::new();
    if !(x_max > x_min) {
        return points;
    }
    // Sample densely so a non-monotone fit reports every crossing, then bisect
    // each sign change. Standard curves are monotone and yield one root.
    const STEPS: usize = 2048;
    for &y in unknowns {
        if !y.is_finite() {
            continue;
        }
        let mut prev_x = x_min;
        let mut prev = model.eval(x_min) - y;
        if prev == 0.0 {
            points.push(CurvePoint { x: x_min, y });
        }
        for step in 1..=STEPS {
            let x = x_min + (x_max - x_min) * step as f64 / STEPS as f64;
            let value = model.eval(x) - y;
            if value == 0.0 {
                if points.last().map_or(true, |point| (point.x - x).abs() > 1e-9) {
                    points.push(CurvePoint { x, y });
                }
            } else if prev != 0.0 && prev.signum() != value.signum() {
                let (mut low, mut high) = (prev_x, x);
                let mut low_value = prev;
                for _ in 0..80 {
                    let mid = (low + high) / 2.0;
                    let mid_value = model.eval(mid) - y;
                    if mid_value == 0.0 {
                        low = mid;
                        high = mid;
                        break;
                    }
                    if low_value.signum() == mid_value.signum() {
                        low = mid;
                        low_value = mid_value;
                    } else {
                        high = mid;
                    }
                }
                let root = (low + high) / 2.0;
                if points
                    .last()
                    .map_or(true, |point| (point.x - root).abs() > 1e-9)
                {
                    points.push(CurvePoint { x: root, y });
                }
            }
            prev_x = x;
            prev = value;
        }
    }
    points
}

fn curve_fit(
    name: &str,
    model: &str,
    xs: &[f64],
    ys: &[f64],
    unknowns: &[f64],
    alpha: f64,
) -> Option<CurveFit> {
    if xs.len() < 4 || xs.len() != ys.len() {
        return None;
    }
    let x_min = xs.iter().copied().fold(f64::INFINITY, f64::min);
    let x_max = xs.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let y_min = ys.iter().copied().fold(f64::INFINITY, f64::min);
    let y_max = ys.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    if !(x_max > x_min) {
        return None;
    }
    let mid = if x_min > 0.0 {
        (x_min * x_max).sqrt()
    } else {
        (x_min + x_max) / 2.0
    };
    let span = x_max - x_min;

    macro_rules! finish {
        ($result:expr) => {{
            let result = $result;
            let n = result.ndata as f64;
            if n <= 0.0 {
                return None;
            }
            let mean_y = mean_of(ys)?;
            let ss_tot: f64 = ys.iter().map(|value| (value - mean_y).powi(2)).sum();
            let r2 = if ss_tot > 0.0 {
                (1.0 - result.chisqr / ss_tot).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let df = (result.ndata as f64 - result.nvarys as f64).max(1.0);
            let critical = t_critical(alpha, df);
            let params: Vec<CurveParam> = result
                .params
                .iter()
                .map(|parameter| {
                    let (ci_low, ci_high) = match (parameter.stderr, critical) {
                        (Some(se), Some(t)) => (
                            finite_or_none(parameter.value - t * se),
                            finite_or_none(parameter.value + t * se),
                        ),
                        _ => (None, None),
                    };
                    CurveParam {
                        name: parameter.name.clone(),
                        estimate: parameter.value,
                        se: parameter.stderr.and_then(finite_or_none),
                        ci_low,
                        ci_high,
                    }
                })
                .collect();
            let ed50 = params
                .iter()
                .find(|param| matches!(param.name.as_str(), "ec50" | "km" | "x0"))
                .map(|param| param.estimate);
            let steps = 100usize;
            let mut curve = Vec::with_capacity(steps + 1);
            let mut residuals = Vec::with_capacity(result.ndata);
            for row in 0..=steps {
                let x = x_min + span * row as f64 / steps as f64;
                curve.push(CurvePoint {
                    x,
                    y: result.model.eval(x),
                });
            }
            for row in 0..result.ndata {
                residuals.push(CurvePoint {
                    x: result.x[row],
                    y: result.residual[row],
                });
            }
            Some(CurveFit {
                name: name.to_string(),
                model: model.to_string(),
                formula: curve_formula(model).to_string(),
                n: result.ndata,
                params,
                r2,
                rmse: (result.chisqr / n).sqrt(),
                aic: result.aic,
                ed50,
                curve,
                band: Vec::new(),
                residuals,
                inverse: invert_curve(&result.model, x_min, x_max, unknowns),
            })
        }};
    }

    match model {
        "3pl" => finish!(
            ThreePl {
                top: y_max,
                ec50: mid,
                hill: 1.0,
            }
            .fit(ys, xs)
            .ok()?
        ),
        "5pl" => finish!(
            FivePl {
                top: y_max,
                bottom: y_min,
                ec50: mid,
                hill: 1.0,
                asymmetry: 1.0,
            }
            .fit(ys, xs)
            .ok()?
        ),
        "hill" => finish!(
            Hill {
                top: y_max,
                ec50: mid,
                hill: 1.0,
            }
            .fit(ys, xs)
            .ok()?
        ),
        "michaelisMenten" => finish!(
            MichaelisMenten {
                vmax: y_max,
                km: mid,
            }
            .fit(ys, xs)
            .ok()?
        ),
        "exponential" => finish!(
            Exponential {
                a: y_max.max(y_min.abs().max(1e-9)),
                b: 1.0 / span,
            }
            .fit(ys, xs)
            .ok()?
        ),
        "logistic" => finish!(
            LogisticGrowth {
                top: y_max,
                k: 4.0 / span,
                x0: mid,
            }
            .fit(ys, xs)
            .ok()?
        ),
        "gompertz" => finish!(
            Gompertz {
                top: y_max,
                k: 4.0 / span,
                x0: mid,
            }
            .fit(ys, xs)
            .ok()?
        ),
        "polynomial2" => {
            let mean_y = mean_of(ys)?;
            finish!(
                Polynomial2 {
                    a: mean_y,
                    b: 0.0,
                    c: 0.0,
                }
                .fit(ys, xs)
                .ok()?
            )
        }
        "polynomial3" => {
            let mean_y = mean_of(ys)?;
            finish!(
                Polynomial3 {
                    a: mean_y,
                    b: 0.0,
                    c: 0.0,
                    d: 0.0,
                }
                .fit(ys, xs)
                .ok()?
            )
        }
        _ => finish!(
            FourPl {
                top: y_max,
                bottom: y_min,
                ec50: mid,
                hill: 1.0,
            }
            .fit(ys, xs)
            .ok()?
        ),
    }
}

fn nonlinear_result(input: &CurveInput, alpha: f64, warnings: &mut Vec<String>) -> Option<NonlinearResult> {
    let model = input.model.as_str();
    let needs_positive = !matches!(model, "exponential" | "logistic" | "gompertz" | "polynomial2" | "polynomial3");
    let mut fits = Vec::new();
    for series in &input.series {
        let mut xs = Vec::new();
        let mut ys = Vec::new();
        for point in &series.points {
            if !point.x.is_finite() || !point.y.is_finite() {
                continue;
            }
            if needs_positive && point.x <= 0.0 {
                continue;
            }
            xs.push(point.x);
            ys.push(point.y);
        }
        if xs.len() < 4 {
            continue;
        }
        match curve_fit(&series.name, model, &xs, &ys, &input.unknowns, alpha) {
            Some(fit) => fits.push(fit),
            None => warnings.push("curve-failed".into()),
        }
    }
    if fits.is_empty() {
        None
    } else {
        Some(NonlinearResult {
            model: model.to_string(),
            fits,
        })
    }
}


fn design_matrix_of(input: &DesignInput) -> Option<DesignMatrix> {
    if input.kind != "twoWay" {
        return None;
    }
    let a_labels: Vec<String> = input.observations.iter().map(|o| o.a.clone()).collect();
    let b_labels: Vec<String> = input.observations.iter().map(|o| o.b.clone()).collect();
    let (levels_a, codes_a) = level_codes(&a_labels);
    let (levels_b, codes_b) = level_codes(&b_labels);
    if levels_a.len() < 2 || levels_b.len() < 2 {
        return None;
    }
    let mut buckets: Vec<Vec<Vec<f64>>> = vec![vec![Vec::new(); levels_b.len()]; levels_a.len()];
    for ((code_a, code_b), observation) in codes_a
        .iter()
        .zip(codes_b.iter())
        .zip(input.observations.iter())
    {
        if observation.value.is_finite() {
            buckets[*code_a][*code_b].push(observation.value);
        }
    }
    let means = buckets
        .iter()
        .map(|row| {
            row.iter()
                .map(|cell| mean_of(cell).and_then(finite_or_none))
                .collect()
        })
        .collect();
    Some(DesignMatrix {
        factor_a: levels_a,
        factor_b: levels_b,
        means,
    })
}

// ------------------------------------------------------------- design tables

fn fmt_num(value: f64) -> String {
    if value.is_finite() {
        format!("{value:.4}")
    } else {
        "—".into()
    }
}

fn level_codes(values: &[String]) -> (Vec<String>, Vec<usize>) {
    let mut levels: Vec<String> = Vec::new();
    let mut codes = Vec::with_capacity(values.len());
    for value in values {
        let label = if value.trim().is_empty() {
            "(empty)".to_string()
        } else {
            value.clone()
        };
        let code = match levels.iter().position(|level| *level == label) {
            Some(code) => code,
            None => {
                levels.push(label);
                levels.len() - 1
            }
        };
        codes.push(code);
    }
    (levels, codes)
}

fn anova_row_out(
    source: &str,
    ss: f64,
    df: f64,
    ms: f64,
    f: Option<f64>,
    p: Option<f64>,
) -> Vec<String> {
    vec![
        source.to_string(),
        fmt_num(ss),
        fmt_num(df),
        fmt_num(ms),
        f.map(fmt_num).unwrap_or_else(|| "—".into()),
        p.map(fmt_num).unwrap_or_else(|| "—".into()),
    ]
}

/// The full two-way model, interaction included, for a complete cell grid.
fn full_two_way_rows(
    values: &[f64],
    codes_a: &[usize],
    codes_b: &[usize],
) -> Option<Vec<Vec<String>>> {
    let result = two_way_anova(values, codes_a, codes_b).ok()?;
    Some(vec![
        anova_row_out(
            "Factor A",
            result.factor_a.ss,
            result.factor_a.df,
            result.factor_a.ms,
            result.factor_a.f_statistic,
            result.factor_a.p_value,
        ),
        anova_row_out(
            "Factor B",
            result.factor_b.ss,
            result.factor_b.df,
            result.factor_b.ms,
            result.factor_b.f_statistic,
            result.factor_b.p_value,
        ),
        anova_row_out(
            "A × B",
            result.interaction.ss,
            result.interaction.df,
            result.interaction.ms,
            result.interaction.f_statistic,
            result.interaction.p_value,
        ),
        anova_row_out(
            "Residual",
            result.residual.ss,
            result.residual.df,
            result.residual.ms,
            None,
            None,
        ),
        anova_row_out(
            "Total",
            result.total.ss,
            result.total.df,
            result.total.ms,
            None,
            None,
        ),
    ])
}

/// Main-effects model: dummy design over both factors, type II sums of
/// squares from `anova_table` (the partial-SS engine of `anofox-regression`).
fn additive_two_way(
    values: &[f64],
    codes_a: &[usize],
    codes_b: &[usize],
    levels_a: usize,
    levels_b: usize,
) -> Option<Vec<Vec<String>>> {
    if levels_a < 2 || levels_b < 2 {
        return None;
    }
    let columns = (levels_a - 1) + (levels_b - 1);
    let x = Mat::from_fn(values.len(), columns, |row, column| {
        let hit = if column < levels_a - 1 {
            codes_a[row] == column + 1
        } else {
            codes_b[row] == column - (levels_a - 1) + 1
        };
        if hit {
            1.0
        } else {
            0.0
        }
    });
    let y = Col::from_fn(values.len(), |row| values[row]);
    let terms = vec![
        (0..levels_a - 1).collect::<Vec<usize>>(),
        (levels_a - 1..columns).collect::<Vec<usize>>(),
    ];
    let options = AnovaTableOptions::default().anova_type(AnovaType::II);
    let table = anova_table(&x, &y, Some(&terms), &options).ok()?;
    let mut rows = Vec::new();
    let mut total_ss = 0.0;
    let mut total_df = 0.0;
    for term in &table.terms {
        let name = if term.term == 0 { "Factor A" } else { "Factor B" };
        total_ss += term.sum_sq;
        total_df += term.df as f64;
        rows.push(anova_row_out(
            name,
            term.sum_sq,
            term.df as f64,
            term.mean_sq,
            Some(term.f_statistic),
            Some(term.p_value),
        ));
    }
    rows.push(anova_row_out(
        "Residual",
        table.residual_sum_sq,
        table.residual_df as f64,
        table.residual_mean_sq,
        None,
        None,
    ));
    total_ss += table.residual_sum_sq;
    total_df += table.residual_df as f64;
    rows.push(anova_row_out(
        "Total",
        total_ss,
        total_df,
        if total_df > 0.0 { total_ss / total_df } else { f64::NAN },
        None,
        None,
    ));
    Some(rows)
}

/// Nested design: B nested in A. The B(A) term is the set of B-within-A
/// indicators, entered after A, so type I sums of squares give the nested
/// decomposition.
fn nested_rows(
    values: &[f64],
    codes_a: &[usize],
    codes_b: &[usize],
    levels_a: usize,
    levels_b: usize,
) -> Option<Vec<Vec<String>>> {
    if levels_a < 2 || levels_b < 2 {
        return None;
    }
    let a_columns = levels_a - 1;
    let inner = levels_b - 1;
    let x = Mat::from_fn(values.len(), a_columns + levels_a * inner, |row, column| {
        let hit = if column < a_columns {
            codes_a[row] == column + 1
        } else {
            let index = column - a_columns;
            codes_a[row] == index / inner && codes_b[row] == index % inner + 1
        };
        if hit {
            1.0
        } else {
            0.0
        }
    });
    let y = Col::from_fn(values.len(), |row| values[row]);
    let terms = vec![
        (0..a_columns).collect::<Vec<usize>>(),
        (a_columns..x.ncols()).collect::<Vec<usize>>(),
    ];
    let options = AnovaTableOptions::default().anova_type(AnovaType::I);
    let table = anova_table(&x, &y, Some(&terms), &options).ok()?;
    let mut rows = Vec::new();
    let mut total_ss = 0.0;
    let mut total_df = 0.0;
    for term in &table.terms {
        let name = if term.term == 0 { "Factor A" } else { "Factor B (A)" };
        total_ss += term.sum_sq;
        total_df += term.df as f64;
        rows.push(anova_row_out(
            name,
            term.sum_sq,
            term.df as f64,
            term.mean_sq,
            Some(term.f_statistic),
            Some(term.p_value),
        ));
    }
    rows.push(anova_row_out(
        "Residual",
        table.residual_sum_sq,
        table.residual_df as f64,
        table.residual_mean_sq,
        None,
        None,
    ));
    total_ss += table.residual_sum_sq;
    total_df += table.residual_df as f64;
    rows.push(anova_row_out(
        "Total",
        total_ss,
        total_df,
        if total_df > 0.0 { total_ss / total_df } else { f64::NAN },
        None,
        None,
    ));
    Some(rows)
}

fn design_tables(input: &DesignInput, alpha: f64, warnings: &mut Vec<String>) -> Vec<TableOut> {
    let mut tables = Vec::new();
    let kind = input.kind.as_str();
    let observations: Vec<&DesignObservation> = input
        .observations
        .iter()
        .filter(|observation| observation.value.is_finite())
        .collect();
    if observations.is_empty() {
        return tables;
    }
    let columns = vec![
        "Source".into(),
        "SS".into(),
        "df".into(),
        "MS".into(),
        "F".into(),
        "p".into(),
    ];

    match kind {
        "twoWay" | "nested" => {
            let a_labels: Vec<String> = observations.iter().map(|o| o.a.clone()).collect();
            let b_labels: Vec<String> = observations.iter().map(|o| o.b.clone()).collect();
            let (levels_a, codes_a) = level_codes(&a_labels);
            let (levels_b, codes_b) = level_codes(&b_labels);
            let values: Vec<f64> = observations.iter().map(|o| o.value).collect();
            if levels_a.len() < 2 || levels_b.len() < 2 {
                warnings.push("design-incomplete".into());
                return tables;
            }
            let (title, rows, note) = if kind == "nested" {
                match nested_rows(&values, &codes_a, &codes_b, levels_a.len(), levels_b.len()) {
                    Some(rows) => (
                        "Nested ANOVA",
                        rows,
                        "Factor B is nested within Factor A; its row is the B(A) effect.".to_string(),
                    ),
                    None => {
                        warnings.push("design-failed".into());
                        return tables;
                    }
                }
            } else if input.interaction {
                match full_two_way_rows(&values, &codes_a, &codes_b) {
                    Some(rows) => ("Two-way ANOVA", rows, String::new()),
                    None => {
                        // Incomplete or unbalanced cell grid: the balanced
                        // decomposition is unavailable, so report the
                        // main-effects model with type II sums of squares.
                        warnings.push("design-cell-empty".into());
                        match additive_two_way(
                            &values,
                            &codes_a,
                            &codes_b,
                            levels_a.len(),
                            levels_b.len(),
                        ) {
                            Some(rows) => (
                                "Two-way ANOVA",
                                rows,
                                "Main-effects model: type II sums of squares without the interaction term.".to_string(),
                            ),
                            None => {
                                warnings.push("design-failed".into());
                                return tables;
                            }
                        }
                    }
                }
            } else {
                match additive_two_way(&values, &codes_a, &codes_b, levels_a.len(), levels_b.len()) {
                    Some(rows) => (
                        "Two-way ANOVA",
                        rows,
                        "Main-effects model: type II sums of squares, no interaction term.".to_string(),
                    ),
                    None => {
                        warnings.push("design-failed".into());
                        return tables;
                    }
                }
            };
            tables.push(TableOut {
                id: "design".into(),
                title: title.into(),
                columns,
                rows,
                note,
            });
        }
        "rm" => {
            let condition_labels: Vec<String> = observations.iter().map(|o| o.time.clone()).collect();
            let (conditions, condition_codes) = level_codes(&condition_labels);
            if conditions.len() < 2 {
                warnings.push("design-incomplete".into());
                return tables;
            }
            let subject_labels: Vec<String> = observations.iter().map(|o| o.subject.clone()).collect();
            let (subjects, subject_codes) = level_codes(&subject_labels);
            let mut cells: Vec<Vec<Option<f64>>> = vec![vec![None; conditions.len()]; subjects.len()];
            for ((code, condition), observation) in subject_codes
                .iter()
                .zip(condition_codes.iter())
                .zip(observations.iter())
            {
                if cells[*code][*condition].is_some() {
                    warnings.push("rm-duplicate".into());
                }
                cells[*code][*condition] = Some(observation.value);
            }
            let complete: Vec<Vec<f64>> = cells
                .into_iter()
                .filter(|row| row.iter().all(|cell| cell.is_some()))
                .map(|row| row.into_iter().map(|cell| cell.unwrap_or(f64::NAN)).collect())
                .collect();
            if complete.len() < 2 {
                warnings.push("design-incomplete".into());
                return tables;
            }
            let borrowed: Vec<&[f64]> = complete.iter().map(|row| row.as_slice()).collect();
            match repeated_measures_anova(&borrowed, true) {
                Ok(result) => {
                    // A zero or negative error mean square (a perfectly
                    // additive data set) leaves F undefined; do not print
                    // the division artifact.
                    let error_ok = result.error.ms.is_finite() && result.error.ms > 0.0;
                    let rows = vec![
                        anova_row_out(
                            "Condition",
                            result.within_subjects.ss,
                            result.within_subjects.df,
                            result.within_subjects.ms,
                            if error_ok { result.within_subjects.f_statistic } else { None },
                            if error_ok { result.within_subjects.p_value } else { None },
                        ),
                        anova_row_out(
                            "Subjects",
                            result.subjects.ss,
                            result.subjects.df,
                            result.subjects.ms,
                            result.subjects.f_statistic,
                            result.subjects.p_value,
                        ),
                        anova_row_out(
                            "Error",
                            result.error.ss,
                            result.error.df,
                            result.error.ms,
                            None,
                            None,
                        ),
                        anova_row_out(
                            "Total",
                            result.total.ss,
                            result.total.df,
                            result.total.ms,
                            None,
                            None,
                        ),
                    ];
                    let note = result
                        .greenhouse_geisser
                        .map(|gg| format!("Greenhouse–Geisser ε = {:.3}, corrected p = {:.4}.", gg.epsilon, gg.p_value))
                        .unwrap_or_default();
                    tables.push(TableOut {
                        id: "design".into(),
                        title: "Repeated-measures ANOVA".into(),
                        columns,
                        rows,
                        note,
                    });
                }
                Err(_) => warnings.push("design-failed".into()),
            }
            let _ = alpha;
        }
        "mixed" | "lmm" => {
            let group_labels: Vec<String> = observations.iter().map(|o| o.a.clone()).collect();
            let (levels, codes) = level_codes(&group_labels);
            let subject_labels: Vec<String> = observations.iter().map(|o| o.subject.clone()).collect();
            let (_, subject_codes) = level_codes(&subject_labels);
            if observations.iter().any(|o| o.subject.trim().is_empty()) {
                warnings.push("design-no-subject".into());
                return tables;
            }
            let time: Vec<Option<f64>> = observations
                .iter()
                .map(|o| o.time.trim().parse::<f64>().ok().filter(|value| value.is_finite()))
                .collect();
            let use_time = kind == "lmm" && time.iter().all(|value| value.is_some());
            let columns_fixed = (levels.len() - 1) + if use_time { 1 } else { 0 };
            if columns_fixed == 0 {
                warnings.push("design-incomplete".into());
                return tables;
            }
            let x = Mat::from_fn(observations.len(), columns_fixed, |row, column| {
                if column < levels.len() - 1 {
                    if codes[row] == column + 1 {
                        1.0
                    } else {
                        0.0
                    }
                } else {
                    time[row].unwrap_or(0.0)
                }
            });
            let y = Col::from_fn(observations.len(), |row| observations[row].value);
            let mut builder = GlmmRegressor::gaussian()
                .with_intercept(true)
                .random_intercept(true)
                .reml(true)
                .satterthwaite(true);
            if use_time {
                builder = builder.random_slopes(vec![columns_fixed - 1]);
            }
            match builder.build().fit(&x, &y, &subject_codes) {
                Ok(fit) => {
                    let (low, high) = fit.conf_int(1.0 - alpha);
                    let estimates: Vec<f64> = fit.fixed_effects().iter().copied().collect();
                    let errors: Vec<f64> = fit.std_errors().iter().copied().collect();
                    let z_values: Vec<f64> = fit.z_values().iter().copied().collect();
                    let p_values: Vec<f64> = fit.p_values().iter().copied().collect();
                    let mut names = Vec::new();
                    if fit.intercept().is_some() {
                        names.push("(Intercept)".to_string());
                    }
                    for level in levels.iter().skip(1) {
                        names.push(format!("Group: {level}"));
                    }
                    if use_time {
                        names.push("Time".to_string());
                    }
                    let mut rows = Vec::new();
                    for index in 0..estimates.len() {
                        rows.push(vec![
                            names.get(index).cloned().unwrap_or_else(|| format!("β{}", index + 1)),
                            fmt_num(estimates[index]),
                            fmt_num(errors[index]),
                            fmt_num(z_values[index]),
                            fmt_num(p_values[index]),
                            format!(
                                "[{}, {}]",
                                fmt_num(low.get(index).copied().unwrap_or(f64::NAN)),
                                fmt_num(high.get(index).copied().unwrap_or(f64::NAN))
                            ),
                        ]);
                    }
                    tables.push(TableOut {
                        id: "design".into(),
                        title: if kind == "lmm" {
                            "Linear mixed model"
                        } else {
                            "Mixed-effects model"
                        }
                        .into(),
                        columns: vec![
                            "Term".into(),
                            "Estimate".into(),
                            "SE".into(),
                            "z".into(),
                            "p".into(),
                            "95% CI".into(),
                        ],
                        rows,
                        note: format!(
                            "REML, random intercept by subject{}. σ = {:.4}, θ = {:.4}.",
                            if use_time { " and random slope for time" } else { "" },
                            fit.sigma(),
                            fit.theta()
                        ),
                    });
                }
                Err(_) => warnings.push("design-failed".into()),
            }
        }
        _ => {
            warnings.push("design-unknown".into());
        }
    }
    tables
}

// ----------------------------------------------------------------- survival

fn survival_result(
    input: &SurvivalInput,
    alpha: f64,
    warnings: &mut Vec<String>,
) -> Option<SurvivalResult> {
    let observations: Vec<&SurvivalObservation> = input
        .observations
        .iter()
        .filter(|observation| observation.time.is_finite() && observation.time >= 0.0)
        .collect();
    if observations.is_empty() {
        return None;
    }
    let mut labels: Vec<String> = Vec::new();
    for observation in &observations {
        let label = if observation.group.trim().is_empty() {
            "(all)".to_string()
        } else {
            observation.group.clone()
        };
        if !labels.contains(&label) {
            labels.push(label);
        }
    }
    labels.sort();

    let mut groups = Vec::new();
    for label in &labels {
        let times: Vec<f64> = observations
            .iter()
            .filter(|observation| {
                let group = if observation.group.trim().is_empty() {
                    "(all)"
                } else {
                    observation.group.as_str()
                };
                group == label
            })
            .map(|observation| observation.time)
            .collect();
        let events: Vec<bool> = observations
            .iter()
            .filter(|observation| {
                let group = if observation.group.trim().is_empty() {
                    "(all)"
                } else {
                    observation.group.as_str()
                };
                group == label
            })
            .map(|observation| observation.event)
            .collect();
        if times.is_empty() {
            continue;
        }
        let options = SurvfitOptions::default().conf_level(1.0 - alpha);
        let Ok(curve) = kaplan_meier(&times, &events, &options) else {
            warnings.push("survival-failed".into());
            continue;
        };
        let median = curve.median().estimate;
        let steps: Vec<SurvivalStep> = curve
            .time
            .iter()
            .zip(curve.surv.iter())
            .zip(curve.lower.iter().zip(curve.upper.iter()))
            .map(|((time, survival), (low, high))| SurvivalStep {
                time: *time,
                survival: *survival,
                low: *low,
                high: *high,
            })
            .collect();
        let censored: Vec<f64> = times
            .iter()
            .zip(events.iter())
            .filter(|(_, event)| !**event)
            .map(|(time, _)| *time)
            .collect();
        groups.push(SurvivalGroup {
            name: label.clone(),
            n: times.len(),
            events: events.iter().filter(|event| **event).count(),
            median: finite_or_none(median),
            steps,
            censored,
        });
    }
    if groups.is_empty() {
        return None;
    }

    let mut tests = Vec::new();
    if labels.len() >= 2 {
        let times: Vec<f64> = observations.iter().map(|observation| observation.time).collect();
        let events: Vec<bool> = observations.iter().map(|observation| observation.event).collect();
        let group_labels: Vec<String> = observations
            .iter()
            .map(|observation| {
                if observation.group.trim().is_empty() {
                    "(all)".to_string()
                } else {
                    observation.group.clone()
                }
            })
            .collect();
        match log_rank(&times, &events, &group_labels) {
            Ok(result) => tests.push(SurvivalTest {
                kind: "log-rank".into(),
                statistic: result.chisq,
                df: result.df,
                p: result.p_value,
            }),
            Err(_) => warnings.push("survival-failed".into()),
        }
    }

    let mut cox = Vec::new();
    let covariate_count = observations
        .iter()
        .map(|observation| observation.covariates.len())
        .max()
        .unwrap_or(0)
        .min(input.covariate_names.len().max(1));
    if covariate_count > 0 && observations.iter().all(|observation| observation.covariates.len() >= covariate_count)
    {
        let usable: Vec<&SurvivalObservation> = observations
            .iter()
            .copied()
            .filter(|observation| {
                observation.covariates[..covariate_count]
                    .iter()
                    .all(|value| value.is_finite())
            })
            .collect();
        if usable.len() >= covariate_count + 2 {
            let x = Mat::from_fn(usable.len(), covariate_count, |row, column| {
                usable[row].covariates[column]
            });
            let times: Vec<f64> = usable.iter().map(|observation| observation.time).collect();
            let events: Vec<bool> = usable.iter().map(|observation| observation.event).collect();
            let cox_input = CoxInput::new(&times, &events);
            let options = CoxOptions::default().conf_level(1.0 - alpha);
            match coxph(&x, &cox_input, &options) {
                Ok(fit) => {
                    let critical = z_critical(alpha).unwrap_or(1.959963984540054);
                    for (index, coefficient) in fit.coefficients.iter().enumerate() {
                        let se = fit.std_errors.get(index).copied().unwrap_or(f64::NAN);
                        cox.push(CoxRow {
                            covariate: input
                                .covariate_names
                                .get(index)
                                .cloned()
                                .unwrap_or_else(|| format!("x{}", index + 1)),
                            coef: *coefficient,
                            se,
                            hr: coefficient.exp(),
                            ci_low: (coefficient - critical * se).exp(),
                            ci_high: (coefficient + critical * se).exp(),
                            p: fit.p_values.get(index).copied().unwrap_or(f64::NAN),
                        });
                    }
                }
                Err(_) => warnings.push("cox-failed".into()),
            }
        }
    }

    Some(SurvivalResult {
        groups,
        tests,
        cox,
    })
}

// ---------------------------------------------------------------------- ROC

fn roc_result(observations: &[RocObservation], alpha: f64, warnings: &mut Vec<String>) -> Option<Vec<RocCurve>> {
    if observations.is_empty() {
        return None;
    }
    let mut labels: Vec<String> = Vec::new();
    for observation in observations {
        let label = if observation.group.trim().is_empty() {
            "(all)".to_string()
        } else {
            observation.group.clone()
        };
        if !labels.contains(&label) {
            labels.push(label);
        }
    }
    labels.sort();
    let mut curves = Vec::new();
    for label in &labels {
        let rows: Vec<&RocObservation> = observations
            .iter()
            .filter(|observation| {
                let group = if observation.group.trim().is_empty() {
                    "(all)"
                } else {
                    observation.group.as_str()
                };
                group == label
            })
            .collect();
        let scores: Vec<f64> = rows.iter().map(|observation| observation.score).collect();
        let truth: Vec<bool> = rows.iter().map(|observation| observation.truth).collect();
        let positives = truth.iter().filter(|value| **value).count();
        if positives == 0 || positives == truth.len() {
            warnings.push("roc-one-class".into());
            continue;
        }
        let Ok(curve) = roc_curve(&scores, &truth, false) else {
            warnings.push("roc-failed".into());
            continue;
        };
        let Some(auc_value) = auc(&scores, &truth).ok() else {
            warnings.push("roc-failed".into());
            continue;
        };
        // Bootstrap the AUC through the crate's resampling engine: every
        // replicate is a paired score/label sample, interleaved so a single
        // slice carries both.
        let mut interleaved = Vec::with_capacity(scores.len() * 2);
        for (score, label) in scores.iter().zip(truth.iter()) {
            interleaved.push(*score);
            interleaved.push(if *label { 1.0 } else { 0.0 });
        }
        let statistic = |sample: &[f64]| -> f64 {
            let mut scores = Vec::with_capacity(sample.len() / 2);
            let mut labels = Vec::with_capacity(sample.len() / 2);
            for pair in sample.chunks_exact(2) {
                scores.push(pair[0]);
                labels.push(pair[1] > 0.5);
            }
            auc(&scores, &labels).unwrap_or(f64::NAN)
        };
        let bootstrap = anofox_statistics::bootstrap_ci(&interleaved, statistic, 500, 1.0 - alpha, Some(7)).ok();
        let (se, ci_low, ci_high) = match bootstrap {
            Some(result) => (
                finite_or_none(result.se).unwrap_or(f64::NAN),
                result.conf_int_lower,
                result.conf_int_upper,
            ),
            None => (f64::NAN, f64::NAN, f64::NAN),
        };

        let points: Vec<RocPoint> = curve
            .fpr
            .iter()
            .zip(curve.tpr.iter())
            .map(|(fpr, tpr)| RocPoint {
                fpr: *fpr,
                tpr: *tpr,
            })
            .collect();
        let stride = (points.len() / 200).max(1);
        let mut cutoffs = Vec::new();
        for index in (0..points.len()).step_by(stride) {
            let threshold = curve.thresholds[index];
            let mut tp = 0usize;
            let mut fp = 0usize;
            let mut tn = 0usize;
            let mut fn_ = 0usize;
            for (score, label) in scores.iter().zip(truth.iter()) {
                let predicted = *score >= threshold;
                match (predicted, *label) {
                    (true, true) => tp += 1,
                    (true, false) => fp += 1,
                    (false, true) => fn_ += 1,
                    (false, false) => tn += 1,
                }
            }
            let sensitivity = if tp + fn_ > 0 {
                tp as f64 / (tp + fn_) as f64
            } else {
                f64::NAN
            };
            let specificity = if tn + fp > 0 {
                tn as f64 / (tn + fp) as f64
            } else {
                f64::NAN
            };
            cutoffs.push(RocCutoff {
                threshold,
                sensitivity,
                specificity,
                youden: sensitivity + specificity - 1.0,
                tp,
                fp,
                tn,
                fn_,
            });
        }

        curves.push(RocCurve {
            name: label.clone(),
            n: scores.len(),
            positives,
            auc: auc_value,
            se,
            ci_low,
            ci_high,
            points,
            cutoffs,
        });
    }
    if curves.is_empty() {
        None
    } else {
        Some(curves)
    }
}

// ------------------------------------------------------------- Bland–Altman

fn bland_result(observations: &[BlandObservation], alpha: f64) -> Option<BlandResult> {
    let rows: Vec<&BlandObservation> = observations
        .iter()
        .filter(|observation| observation.a.is_finite() && observation.b.is_finite())
        .collect();
    if rows.len() < 2 {
        return None;
    }
    let diffs: Vec<f64> = rows.iter().map(|observation| observation.a - observation.b).collect();
    let means: Vec<f64> = rows.iter().map(|observation| (observation.a + observation.b) / 2.0).collect();
    let bias = mean_of(&diffs)?;
    let sd = variance_of(&diffs)?.sqrt();
    let n = rows.len();
    let critical = t_critical(alpha, (n - 1) as f64).unwrap_or(f64::NAN);
    let ci_half = critical * sd / (n as f64).sqrt();

    let x = Mat::from_fn(n, 1, |row, _| means[row]);
    let y = Col::from_fn(n, |row| diffs[row]);
    let slope_fit = OlsRegressor::builder()
        .with_intercept(true)
        .compute_inference(true)
        .confidence_level(1.0 - alpha)
        .build()
        .fit(&x, &y)
        .ok();
    let (slope, slope_p) = match slope_fit {
        Some(fit) => {
            let result = fit.result();
            (
                if result.coefficients.nrows() > 0 { finite_or_none(result.coefficients[0]) } else { None },
                result
                    .p_values
                    .as_ref().map(|values| values[0])
                    .and_then(finite_or_none),
            )
        }
        None => (None, None),
    };

    Some(BlandResult {
        n,
        bias,
        sd,
        // Limits of agreement are bias ± 1.96·SD by definition; no crate
        // implements Bland–Altman (crates.io search for "bland altman").
        lower: bias - 1.96 * sd,
        upper: bias + 1.96 * sd,
        ci_bias_low: bias - ci_half,
        ci_bias_high: bias + ci_half,
        slope,
        slope_p,
        points: rows
            .iter()
            .zip(means.iter())
            .zip(diffs.iter())
            .map(|((observation, mean), diff)| BlandPoint {
                mean: *mean,
                diff: *diff,
                label: observation.label.clone(),
            })
            .collect(),
    })
}

// ---------------------------------------------------------------------- PCA

fn pca_result(input: &MatrixInput) -> Option<PcaResult> {
    let width = input.names.len();
    if width < 2 {
        return None;
    }
    let rows: Vec<Vec<f64>> = input
        .rows
        .iter()
        .filter(|row| row.len() == width && row.iter().all(|value| value.is_finite()))
        .cloned()
        .collect();
    if rows.len() < 2 {
        return None;
    }
    let pca = pca_with_options(&rows, &PcaOptions { scale: true }).ok()?;
    let components = pca.n_components().min(3).max(1);
    let scores = pca.transform(&rows, components).ok()?;
    let loadings: Vec<Vec<f64>> = (0..components)
        .map(|component| {
            (0..width)
                .map(|variable| pca.rotation[variable][component])
                .collect()
        })
        .collect();
    let mut cumulative = Vec::with_capacity(pca.explained_variance_ratio.len());
    let mut running = 0.0;
    for ratio in &pca.explained_variance_ratio {
        running += ratio;
        cumulative.push(running);
    }
    Some(PcaResult {
        names: input.names.clone(),
        n: rows.len(),
        means: pca.center.clone(),
        sds: pca.scale.clone().unwrap_or_else(|| vec![1.0; width]),
        explained: pca.explained_variance_ratio.clone(),
        cumulative,
        loadings,
        scores,
        labels: input.labels.clone(),
    })
}

// ------------------------------------------------------------------ clustering

fn subsample_indices(len: usize, cap: usize) -> Vec<usize> {
    if len <= cap {
        return (0..len).collect();
    }
    let stride = (len as f64 / cap as f64).ceil() as usize;
    (0..len).step_by(stride).take(cap).collect()
}

fn cluster_result(input: &MatrixInput, alpha: f64, warnings: &mut Vec<String>) -> Option<ClusterResult> {
    let width = input.names.len();
    if width < 2 {
        return None;
    }
    let rows: Vec<Vec<f64>> = input
        .rows
        .iter()
        .filter(|row| row.len() == width && row.iter().all(|value| value.is_finite()))
        .cloned()
        .collect();
    let n = rows.len();
    if n < 3 {
        return None;
    }
    let flat: Vec<f64> = rows.iter().flatten().copied().collect();
    let k = input.clusters.clamp(2, (n - 1).min(10));
    let model = KMeans::new(k)
        .with_seed(7)
        .with_max_iter(200)
        .with_init(KMeansInit::KMeansPlusPlus);
    // `anofox-ml-cluster` is built on ndarray 0.16 while the descriptive
    // statistics use 0.17, so the matrix is built with the aliased crate.
    let data = ndarray016::Array2::from_shape_vec((n, width), flat).ok()?;
    let fitted = FitUnsupervised::<f64>::fit(&model, &data).ok()?;
    let centroids: Vec<Vec<f64>> = fitted
        .centroids()
        .rows()
        .into_iter()
        .map(|row| row.to_vec())
        .collect();
    let assignments: Vec<usize> = fitted.labels().iter().map(|label| *label as usize).collect();

    let silhouette = {
        let indices = subsample_indices(n, 5_000);
        if indices.len() < n {
            warnings.push("cluster-subsampled".into());
        }
        let mut sub = Vec::with_capacity(indices.len() * width);
        let mut sub_labels = Vec::with_capacity(indices.len());
        for index in &indices {
            sub.extend_from_slice(&rows[*index]);
            sub_labels.push(assignments[*index]);
        }
        match MatrixView::new(&sub, indices.len(), width) {
            Ok(view) => silhouette_score(view, &sub_labels, Metric::Euclidean).ok(),
            Err(_) => None,
        }
    };

    let dendrogram = {
        let indices = subsample_indices(n, 2_000);
        if indices.len() < n && !warnings.contains(&"cluster-subsampled".to_string()) {
            warnings.push("cluster-subsampled".into());
        }
        let m = indices.len();
        let mut distances = Vec::with_capacity(m * m.saturating_sub(1) / 2);
        for i in 0..m {
            for j in (i + 1)..m {
                let mut sum = 0.0;
                for column in 0..width {
                    let delta = rows[indices[i]][column] - rows[indices[j]][column];
                    sum += delta * delta;
                }
                distances.push(sum.sqrt());
            }
        }
        let tree = kodama::linkage(&mut distances, m, kodama::Method::Average);
        tree.steps()
            .iter()
            .map(|step| ClusterRow {
                a: step.cluster1,
                b: step.cluster2,
                distance: step.dissimilarity,
                size: step.size,
            })
            .collect()
    };
    let _ = alpha;

    Some(ClusterResult {
        k,
        names: input.names.clone(),
        centroids,
        assignments,
        labels: input.labels.clone(),
        silhouette,
        within: fitted.inertia(),
        dendrogram,
    })
}

// --------------------------------------------------------- regression models

fn regression_models(input: &RegressionInput, alpha: f64) -> Option<RegressionModel> {
    let n = input.y.len();
    if n < 3 || input.predictors.len() != n {
        return None;
    }
    let width = input.names.len();
    if width == 0 || input.predictors.iter().any(|row| row.len() != width) {
        return None;
    }
    let x = Mat::from_fn(n, width, |row, column| input.predictors[row][column]);
    let y = Col::from_fn(n, |row| input.y[row]);

    if input.mode == "logistic" {
        let fitted = LogisticRegressor::builder()
            .with_intercept(true)
            .compute_inference(true)
            .confidence_level(1.0 - alpha)
            .build()
            .fit(&x, &y)
            .ok()?;
        let result = fitted.result();
        let probabilities: Vec<f64> = fitted.predict_proba(&x).iter().copied().collect();
        let truth: Vec<bool> = input.y.iter().map(|value| *value > 0.5).collect();
        let predicted: Vec<u8> = probabilities.iter().map(|p| u8::from(*p >= 0.5)).collect();
        let truth_labels: Vec<u8> = truth.iter().map(|value| u8::from(*value)).collect();
        let accuracy = rune_ml_metrics::accuracy_score(&truth_labels, &predicted).ok();
        let auc_value = auc(&probabilities, &truth).ok();
        let mut coefficients = Vec::new();
        if let Some(intercept) = result.intercept {
            coefficients.push(Coefficient {
                name: "(Intercept)".into(),
                estimate: intercept,
                se: result.intercept_std_error.unwrap_or(f64::NAN),
                statistic: result.intercept_t_statistic.unwrap_or(f64::NAN),
                p: result.intercept_p_value.unwrap_or(f64::NAN),
                ci_low: result
                    .intercept_conf_interval
                    .map(|interval| interval.0)
                    .unwrap_or(f64::NAN),
                ci_high: result
                    .intercept_conf_interval
                    .map(|interval| interval.1)
                    .unwrap_or(f64::NAN),
                odds_ratio: Some(intercept.exp()),
            });
        }
        for (index, estimate) in result.coefficients.iter().enumerate() {
            coefficients.push(Coefficient {
                name: input.names.get(index).cloned().unwrap_or_else(|| format!("x{}", index + 1)),
                estimate: *estimate,
                se: column_value(&result.std_errors, index),
                statistic: column_value(&result.t_statistics, index),
                p: column_value(&result.p_values, index),
                ci_low: column_value(&result.conf_interval_lower, index),
                ci_high: column_value(&result.conf_interval_upper, index),
                odds_ratio: Some(estimate.exp()),
            });
        }
        return Some(RegressionModel {
            mode: "logistic".into(),
            n,
            r2: None,
            adj_r2: None,
            f: None,
            f_p: None,
            aic: finite_or_none(result.aic),
            auc: auc_value.and_then(finite_or_none),
            accuracy,
            coefficients,
            note: "Maximum-likelihood logistic regression; odds ratios are exp(β).".into(),
        });
    }

    let fitted = OlsRegressor::builder()
        .with_intercept(true)
        .compute_inference(true)
        .confidence_level(1.0 - alpha)
        .build()
        .fit(&x, &y)
        .ok()?;
    let result = fitted.result();
    let mut coefficients = Vec::new();
    if let Some(intercept) = result.intercept {
        coefficients.push(Coefficient {
            name: "(Intercept)".into(),
            estimate: intercept,
            se: result.intercept_std_error.unwrap_or(f64::NAN),
            statistic: result.intercept_t_statistic.unwrap_or(f64::NAN),
            p: result.intercept_p_value.unwrap_or(f64::NAN),
            ci_low: result
                .intercept_conf_interval
                .map(|interval| interval.0)
                .unwrap_or(f64::NAN),
            ci_high: result
                .intercept_conf_interval
                .map(|interval| interval.1)
                .unwrap_or(f64::NAN),
            odds_ratio: None,
        });
    }
    for (index, estimate) in result.coefficients.iter().enumerate() {
        coefficients.push(Coefficient {
            name: input.names.get(index).cloned().unwrap_or_else(|| format!("x{}", index + 1)),
            estimate: *estimate,
            se: column_value(&result.std_errors, index),
            statistic: column_value(&result.t_statistics, index),
            p: column_value(&result.p_values, index),
            ci_low: column_value(&result.conf_interval_lower, index),
            ci_high: column_value(&result.conf_interval_upper, index),
            odds_ratio: None,
        });
    }
    Some(RegressionModel {
        mode: "linear".into(),
        n,
        r2: finite_or_none(result.r_squared),
        adj_r2: finite_or_none(result.adj_r_squared),
        f: finite_or_none(result.f_statistic),
        f_p: finite_or_none(result.f_pvalue),
        aic: finite_or_none(result.aic),
        auc: None,
        accuracy: None,
        coefficients,
        note: "Ordinary least squares with an intercept.".into(),
    })
}


// -------------------------------------------------------- densities and QQ

fn violin_of(groups: &[GroupSummary], values: &[&[f64]]) -> Option<Vec<ViolinSeries>> {
    let mut out = Vec::new();
    for (summary, values) in groups.iter().zip(values.iter()) {
        if values.len() < 3 {
            continue;
        }
        let span = extent_of(values)?;
        if !(span.1 > span.0) {
            continue;
        }
        // Gaussian kernel with Scott's bandwidth, as ggplot2's `geom_violin`.
        let estimator =
            KernelDensityEstimator::<Vec<f64>, _, _>::new(values.to_vec(), Scott, KernelNormal);
        let pad = (span.1 - span.0) * 0.15;
        let steps = 64usize;
        let grid: Vec<f64> = (0..=steps)
            .map(|index| span.0 - pad + (span.1 - span.0 + 2.0 * pad) * index as f64 / steps as f64)
            .collect();
        let density = estimator.pdf(&grid);
        out.push(ViolinSeries {
            name: summary.name.clone(),
            points: grid
                .into_iter()
                .zip(density.into_iter())
                .map(|(x, y)| CurvePoint { x, y })
                .collect(),
        });
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

fn extent_of(values: &[f64]) -> Option<(f64, f64)> {
    let mut min = f64::INFINITY;
    let mut max = f64::NEG_INFINITY;
    for value in values {
        min = min.min(*value);
        max = max.max(*value);
    }
    if min.is_finite() && max.is_finite() {
        Some((min, max))
    } else {
        None
    }
}

/// Normal quantiles against the sorted sample: (theoretical, observed).
fn qq_of(values: &[f64]) -> Option<Vec<CurvePoint>> {
    if values.len() < 3 {
        return None;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(Ordering::Equal));
    let n = sorted.len() as f64;
    let normal = Normal::new(0.0, 1.0).ok()?;
    Some(
        sorted
            .iter()
            .enumerate()
            .map(|(index, value)| CurvePoint {
                x: normal.inverse_cdf((index as f64 + 0.5) / n),
                y: *value,
            })
            .collect(),
    )
}

fn matrix_correlation_of(rows: &[Vec<f64>], width: usize) -> Option<Vec<Vec<Option<f64>>>> {
    if width == 0 || rows.len() < 3 {
        return None;
    }
    let columns: Vec<Vec<f64>> = (0..width)
        .map(|column| rows.iter().map(|row| row[column]).collect())
        .collect();
    let mut matrix = vec![vec![None; width]; width];
    for i in 0..width {
        for j in i..width {
            let value = if i == j {
                variance_of(&columns[i]).filter(|variance| *variance > 0.0).map(|_| 1.0)
            } else {
                pearson(&columns[i], &columns[j], None)
                    .ok()
                    .and_then(|result| finite_or_none(result.estimate))
            };
            matrix[i][j] = value;
            matrix[j][i] = value;
        }
    }
    Some(matrix)
}

// ----------------------------------------------------------------- histogram

fn histogram_of(
    groups: &[GroupSummary],
    values: &[&[f64]],
    requested_bins: usize,
    want: bool,
) -> Option<Histogram> {
    if !want {
        return None;
    }
    let pooled: usize = values.iter().map(|group| group.len()).sum();
    if pooled < 2 {
        return None;
    }
    let mut min = f64::INFINITY;
    let mut max = f64::NEG_INFINITY;
    for group in values {
        for value in *group {
            min = min.min(*value);
            max = max.max(*value);
        }
    }
    if !min.is_finite() || !max.is_finite() || max <= min {
        return None;
    }

    let bins = if requested_bins > 0 {
        requested_bins.clamp(1, 100)
    } else {
        let sturges = (pooled as f64).log2().ceil() as usize + 1;
        sturges.clamp(5, 50)
    };
    let step = (max - min) / bins as f64;
    let edges: Vec<f64> = (0..=bins).map(|index| min + step * index as f64).collect();

    let mut series = Vec::new();
    for (summary, group) in groups.iter().zip(values.iter()) {
        let mut counts = vec![0usize; bins];
        for value in *group {
            let slot = (((value - min) / step).floor() as isize).clamp(0, bins as isize - 1);
            counts[slot as usize] += 1;
        }
        series.push(HistogramSeries {
            name: summary.name.clone(),
            counts,
        });
    }
    Some(Histogram { edges, series })
}

// ------------------------------------------------------------------- command

pub fn analyze(input: AnalyzeRequest) -> AnalyzeResult {
    let alpha = if input.alpha.is_finite() {
        input.alpha.clamp(0.001, 0.5)
    } else {
        0.05
    };
    let settings = input.settings.clone().unwrap_or_default();
    let correction = if input.correction.is_empty() {
        "holm".to_string()
    } else {
        input.correction.clone()
    };

    let mut warnings = Vec::new();
    if input.groups.is_empty() {
        warnings.push("no-groups".into());
    }

    let cleaned: Vec<(String, Vec<f64>)> = input
        .groups
        .iter()
        .map(|group| {
            (
                group.name.clone(),
                group.values.iter().copied().filter(|v| v.is_finite()).collect(),
            )
        })
        .collect();
    let groups: Vec<GroupSummary> = cleaned
        .iter()
        .filter_map(|(name, values)| summarize(name, values, alpha))
        .collect();

    if groups.iter().any(|group| group.n < 3) {
        warnings.push("small-n".into());
    }
    if groups.iter().any(|group| group.sd == Some(0.0)) {
        warnings.push("zero-variance".into());
    }

    let raw: Vec<&[f64]> = cleaned.iter().map(|(_, values)| values.as_slice()).collect();
    let mut tests = Vec::new();
    let mut pairwise = Vec::new();
    let mut annotations = Vec::new();

    if let Some(paired) = &input.paired {
        let a: Vec<f64> = paired.a.iter().copied().filter(|v| v.is_finite()).collect();
        let b: Vec<f64> = paired.b.iter().copied().filter(|v| v.is_finite()).collect();
        if let Some(mut row) = paired_row(&a, &b, alpha) {
            if settings.bayes {
                row.bf10 = bf10_for(&row, a.len(), true);
                if row.bf10.is_some() {
                    row.method = Some(match row.method.as_deref() {
                        Some(note) => format!("{note}; BF10 (JZS)"),
                        None => "BF10 (JZS Bayes factor)".into(),
                    });
                }
            }
            tests.push(row);
        }
        if let Some(row) = wilcoxon_row(&a, &b, settings.exact, alpha) {
            tests.push(row);
        }
        if a.len() < 8 || b.len() < 8 {
            warnings.push("rank-approximation".into());
        }
    } else if raw.len() == 2 {
        if let Some(mut row) = welch_row(raw[0], raw[1], alpha) {
            if settings.bayes {
                row.bf10 = bf10_for(&row, raw[0].len() + raw[1].len(), false);
                if row.bf10.is_some() {
                    row.method = Some("BF10 (JZS Bayes factor)".into());
                }
            }
            tests.push(row);
        }
        if let Some(row) = mann_whitney_row(raw[0], raw[1], settings.exact, alpha) {
            tests.push(row);
        }
        if settings.permutations >= 100 {
            let permutations = settings.permutations.min(20_000);
            if let Ok(result) =
                permutation_t_test(raw[0], raw[1], Alternative::TwoSided, permutations, Some(7))
            {
                let mut row = test_row(
                    "permutation-t",
                    finite_or_none(result.statistic),
                    None,
                    finite_or_none(result.p_value),
                    raw[0].len() + raw[1].len(),
                );
                row.method = Some(format!("{permutations} permutations"));
                tests.push(row);
            }
        }
        if raw[0].len() < 8 || raw[1].len() < 8 {
            warnings.push("rank-approximation".into());
        }
    } else if raw.len() >= 3 {
        if let Some(row) = anova_row(&raw, alpha) {
            tests.push(row);
        }
        if let Some(row) = kruskal_row(&raw, &settings) {
            tests.push(row);
        }
        if !settings.exact
            && settings.permutations < 100
            && raw.iter().any(|group| group.len() < 8)
        {
            warnings.push("kruskal-approximation".into());
        }
    }

    if raw.len() >= 2 {
        let mut welch_raw = Vec::new();
        let mut mann_raw = Vec::new();
        let mut labels = Vec::new();
        for i in 0..raw.len() {
            for j in (i + 1)..raw.len() {
                labels.push((i, j));
                let welch = welch_row(raw[i], raw[j], alpha);
                let mann = mann_whitney_row(raw[i], raw[j], settings.exact, alpha);
                welch_raw.push(welch.as_ref().and_then(|row| row.p));
                mann_raw.push(mann.as_ref().and_then(|row| row.p));
            }
        }
        let welch_adj = adjust_p(&welch_raw, &correction);
        let mann_adj = adjust_p(&mann_raw, &correction);

        let posthoc_method = parse_posthoc(if settings.posthoc.is_empty() {
            "tukey"
        } else {
            settings.posthoc.as_str()
        });
        let control = groups
            .iter()
            .position(|group| !settings.control.is_empty() && group.name == settings.control);
        let posthoc_cells = run_posthoc(
            &raw,
            posthoc_method,
            &correction,
            control,
            alpha,
            &mut warnings,
        );

        for (position, (i, j)) in labels.iter().enumerate() {
            let (n_a, n_b) = (raw[*i].len(), raw[*j].len());
            let cell = posthoc_cells
                .get(pair_index(raw.len(), *i, *j))
                .cloned()
                .unwrap_or_default();
            let p_for_annotation = cell.p_adj.or(cell.p).or(welch_adj[position]).or(mann_adj[position]);
            if let Some(p) = p_for_annotation {
                annotations.push(Annotation {
                    a: *i,
                    b: *j,
                    a_label: groups.get(*i).map(|group| group.name.clone()).unwrap_or_default(),
                    b_label: groups.get(*j).map(|group| group.name.clone()).unwrap_or_default(),
                    p,
                    stars: stars_for(p),
                    method: posthoc_name(posthoc_method).into(),
                });
            }
            // Two groups already have their comparison in `tests`; the
            // pairwise table is for three or more.
            if raw.len() > 2 {
                pairwise.push(PairwiseRow {
                    a: groups.get(*i).map(|group| group.name.clone()).unwrap_or_default(),
                    b: groups.get(*j).map(|group| group.name.clone()).unwrap_or_default(),
                    n_a,
                    n_b,
                    welch_p: welch_raw[position],
                    welch_p_adj: welch_adj[position],
                    mann_p: mann_raw[position],
                    mann_p_adj: mann_adj[position],
                    diff: cell.diff,
                    ci_low: cell.ci_low,
                    ci_high: cell.ci_high,
                    posthoc_p: cell.p,
                    posthoc_p_adj: cell.p_adj,
                    effect: None,
                });
            }
        }
        if raw.iter().any(|group| group.len() < 5) {
            warnings.push("rank-approximation".into());
        }
    }

    let points: Vec<PointInput> = input
        .series
        .iter()
        .flat_map(|series| {
            series
                .points
                .iter()
                .filter(|point| point.x.is_finite() && point.y.is_finite())
                .map(|point| PointInput {
                    x: point.x,
                    y: point.y,
                })
        })
        .collect();
    let fit = fit_points(&points, alpha);
    if fit.correlation.is_none() && !points.is_empty() {
        warnings.push("no-correlation".into());
    }

    let histogram = histogram_of(&groups, &raw, input.histogram_bins, input.want_histogram);
    let violin = if input.want_violin {
        violin_of(&groups, &raw)
    } else {
        None
    };
    let qq = if input.want_qq {
        raw.first().and_then(|values| qq_of(values))
    } else {
        None
    };
    let matrix_correlation = input.matrix.as_ref().and_then(|matrix| {
        matrix_correlation_of(&matrix.rows, matrix.names.len())
    });
    let design_matrix = input.design.as_ref().and_then(design_matrix_of);

    let mut tables = Vec::new();
    if let Some(design) = &input.design {
        tables.extend(design_tables(design, alpha, &mut warnings));
    }
    let survival = input
        .survival
        .as_ref()
        .and_then(|survival| survival_result(survival, alpha, &mut warnings));
    let roc = input
        .roc
        .as_deref()
        .and_then(|observations| roc_result(observations, alpha, &mut warnings));
    let bland = input
        .bland
        .as_deref()
        .and_then(|observations| bland_result(observations, alpha));
    let nonlinear = input
        .curve
        .as_ref()
        .and_then(|curve| nonlinear_result(curve, alpha, &mut warnings));
    let pca = input.matrix.as_ref().and_then(pca_result);
    let clusters = input
        .matrix
        .as_ref()
        .and_then(|matrix| cluster_result(matrix, alpha, &mut warnings));
    let regression_models = input
        .regression
        .as_ref()
        .and_then(|regression| regression_models(regression, alpha));

    AnalyzeResult {
        groups,
        tests,
        pairwise,
        correlation: fit.correlation,
        regression: fit.regression,
        band: fit.band,
        histogram,
        violin,
        qq,
        matrix_correlation,
        design_matrix,
        warnings,
        tables,
        annotations,
        survival,
        roc,
        bland,
        nonlinear,
        pca,
        clusters,
        regression_models,
    }
}

#[tauri::command]
pub fn data_analyze(input: AnalyzeRequest) -> Result<AnalyzeResult, String> {
    Ok(analyze(input))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn approx(actual: f64, expected: f64, tolerance: f64) {
        assert!(
            (actual - expected).abs() <= tolerance,
            "expected {expected}, got {actual}"
        );
    }

    fn group(name: &str, values: &[f64]) -> GroupInput {
        GroupInput {
            name: name.into(),
            values: values.to_vec(),
        }
    }

    fn request(groups: Vec<GroupInput>) -> AnalyzeRequest {
        AnalyzeRequest {
            groups,
            paired: None,
            series: Vec::new(),
            alpha: 0.05,
            correction: "holm".into(),
            histogram_bins: 0,
            want_histogram: false,
            want_violin: false,
            want_qq: false,
            design: None,
            survival: None,
            roc: None,
            bland: None,
            curve: None,
            regression: None,
            matrix: None,
            settings: Some(TestSettings::default()),
        }
    }

    #[test]
    fn summarizes_with_sample_quantiles_and_ci() {
        let values = [1.0, 2.0, 3.0, 4.0, 5.0];
        let summary = summarize("g", &values, 0.05).expect("summary");
        approx(summary.mean, 3.0, 1e-12);
        approx(summary.sd.unwrap(), 1.5811388300841898, 1e-12);
        approx(summary.sem.unwrap(), 0.7071067811865476, 1e-12);
        approx(summary.median, 3.0, 1e-12);
        approx(summary.q1, 2.0, 1e-12);
        approx(summary.q3, 4.0, 1e-12);
        approx(summary.ci.unwrap(), 2.7764451051977987 * 0.7071067811865476, 1e-9);
        approx(summary.whisker_low, 1.0, 1e-12);
        approx(summary.whisker_high, 5.0, 1e-12);
        assert!(summary.outliers.is_empty());
    }

    #[test]
    fn flags_outliers_outside_the_fences() {
        let values = [1.0, 1.1, 1.2, 1.3, 1.4, 100.0];
        let summary = summarize("g", &values, 0.05).expect("summary");
        assert_eq!(summary.outliers, vec![100.0]);
        approx(summary.whisker_high, 1.4, 1e-12);
    }

    // Reference values computed with scipy 1.14.
    #[test]
    fn welch_matches_scipy() {
        let a = [1.02, 1.08, 0.97, 1.05, 0.99, 1.03];
        let b = [0.71, 0.66, 0.74, 0.69, 0.72, 0.68];
        let row = welch_row(&a, &b, 0.05).expect("welch");
        approx(row.statistic.unwrap(), 16.077593445196047, 1e-7);
        approx(row.df.unwrap(), 9.135135135135128, 1e-7);
        approx(row.p.unwrap(), 5.201607195024731e-8, 1e-12);
    }

    #[test]
    fn paired_t_matches_scipy() {
        let a = [1.2, 1.4, 1.1, 1.5, 1.3];
        let b = [1.0, 1.2, 1.0, 1.3, 1.1];
        let row = paired_row(&a, &b, 0.05).expect("paired");
        approx(row.statistic.unwrap(), 9.0, 1e-9);
        approx(row.p.unwrap(), 0.000843832517601274, 1e-12);
    }

    #[test]
    fn mann_whitney_matches_scipy_with_ties() {
        let a = [1.0, 2.0, 2.0, 3.0, 4.0];
        let b = [2.0, 3.0, 3.0, 4.0, 5.0];
        let row = mann_whitney_row(&a, &b, false, 0.05).expect("mw");
        approx(row.statistic.unwrap(), 6.5, 1e-12);
        approx(row.p.unwrap(), 0.23736860507756152, 1e-6);
    }

    #[test]
    fn exact_rank_tests_match_the_enumeration() {
        let a = [1.0, 2.0, 3.0];
        let b = [4.0, 5.0, 6.0];
        let mann = mann_whitney_row(&a, &b, true, 0.05).expect("mw");
        approx(mann.p.unwrap(), 0.1, 1e-9);
        assert_eq!(mann.method.as_deref(), Some("exact"));
        // Distinct absolute differences keep the exact signed-rank distribution valid.
        let before = [1.0, 3.0, 6.0];
        let after = [0.0, 1.0, 2.0];
        let wilcoxon = wilcoxon_row(&before, &after, true, 0.05).expect("wilcoxon");
        approx(wilcoxon.p.unwrap(), 0.25, 1e-9);
        assert_eq!(wilcoxon.method.as_deref(), Some("exact"));
    }

    #[test]
    fn wilcoxon_normal_approximation() {
        let a = [1.1, 1.3, 1.2, 1.6, 1.5, 1.4, 1.7, 1.2, 1.3, 1.5];
        let b = [1.0, 1.1, 1.2, 1.3, 1.4, 1.3, 1.5, 1.1, 1.2, 1.4];
        let row = wilcoxon_row(&a, &b, false, 0.05).expect("wilcoxon");
        approx(row.p.unwrap(), 0.00843330383388019, 1e-6);
    }

    #[test]
    fn anova_matches_scipy() {
        let a = [1.0, 2.0, 3.0, 4.0];
        let b = [2.0, 4.0, 6.0, 8.0];
        let c = [3.0, 5.0, 7.0, 9.0];
        let row = anova_row(&[&a, &b, &c], 0.05).expect("anova");
        approx(row.statistic.unwrap(), 2.6, 1e-12);
        approx(row.df.unwrap(), 9.0, 1e-12);
        approx(row.p.unwrap(), 0.12846763902818747, 1e-12);
        approx(row.effect.unwrap(), 26.0 / 71.0, 1e-12);
    }

    #[test]
    fn kruskal_matches_scipy() {
        let a = [1.0, 2.0, 3.0];
        let b = [4.0, 5.0, 6.0];
        let c = [7.0, 8.0, 9.0];
        let row = kruskal_row(&[&a, &b, &c], &TestSettings::default()).expect("kw");
        approx(row.statistic.unwrap(), 7.2, 1e-12);
        approx(row.p.unwrap(), 0.02732372244729256, 1e-9);
    }

    #[test]
    fn kruskal_exact_permutation_matches_the_enumeration() {
        let a = [1.0, 2.0, 3.0];
        let b = [4.0, 5.0, 6.0];
        let c = [7.0, 8.0, 9.0];
        let settings = TestSettings {
            exact: true,
            ..Default::default()
        };
        let row = kruskal_row(&[&a, &b, &c], &settings).expect("kw");
        // 9!/(3!3!3!) = 1680 assignments; six of them place each rank block
        // in its own group, which is the only way to reach H = 7.2.
        approx(row.p.unwrap(), 6.0 / 1680.0, 1e-12);
        assert!(row.method.unwrap_or_default().contains("1680"));
    }

    #[test]
    fn kruskal_monte_carlo_runs_for_large_samples() {
        let a: Vec<f64> = (0..15).map(|value| value as f64).collect();
        let b: Vec<f64> = (20..35).map(|value| value as f64).collect();
        let c: Vec<f64> = (40..55).map(|value| value as f64).collect();
        let settings = TestSettings {
            permutations: 2000,
            ..Default::default()
        };
        let row = kruskal_row(&[&a, &b, &c], &settings).expect("kw");
        assert!(row.p.unwrap() < 0.01);
        assert!(row.method.unwrap_or_default().contains("Monte Carlo"));
    }

    #[test]
    fn kruskal_exact_keeps_tied_ranks_valid() {
        let a = [1.0, 1.0, 2.0];
        let b = [2.0, 3.0, 3.0];
        let c = [4.0, 4.0, 4.0];
        let settings = TestSettings {
            exact: true,
            ..Default::default()
        };
        let row = kruskal_row(&[&a, &b, &c], &settings).expect("kw");
        let p = row.p.unwrap();
        assert!(p >= 0.0 && p <= 1.0);
        assert!(row.method.unwrap_or_default().contains("exact"));
    }

    #[test]
    fn correlation_and_regression_match_reference() {
        let points: Vec<PointInput> = [0.0, 1.0, 2.0, 3.0, 4.0]
            .iter()
            .map(|x| PointInput {
                x: *x,
                y: 2.0 * x + 1.0,
            })
            .collect();
        let fit = fit_points(&points, 0.05);
        let correlation = fit.correlation.expect("correlation");
        approx(correlation.pearson.unwrap(), 1.0, 1e-12);
        approx(correlation.pearson_p.unwrap(), 0.0, 1e-12);
        let regression = fit.regression.expect("regression");
        approx(regression.slope, 2.0, 1e-12);
        approx(regression.intercept, 1.0, 1e-12);
        approx(regression.r2, 1.0, 1e-12);
    }

    #[test]
    fn holm_is_monotone_and_clamped() {
        let adjusted = adjust_p(&[Some(0.01), Some(0.04), Some(0.03)], "holm");
        approx(adjusted[0].unwrap(), 0.03, 1e-12);
        approx(adjusted[2].unwrap(), 0.06, 1e-12);
        approx(adjusted[1].unwrap(), 0.06, 1e-12);
    }

    #[test]
    fn histogram_bins_cover_every_value() {
        let groups = vec![
            summarize("a", &[0.0, 1.0, 2.0, 3.0], 0.05).unwrap(),
            summarize("b", &[4.0, 5.0, 6.0, 7.0], 0.05).unwrap(),
        ];
        let a = [0.0, 1.0, 2.0, 3.0];
        let b = [4.0, 5.0, 6.0, 7.0];
        let histogram = histogram_of(&groups, &[&a, &b], 5, true).expect("histogram");
        assert_eq!(histogram.edges.len(), 6);
        assert_eq!(histogram.series.len(), 2);
        let total: usize = histogram.series.iter().flat_map(|s| s.counts.iter()).sum();
        assert_eq!(total, 8);
    }

    #[test]
    fn two_groups_produce_welch_and_mann_whitney() {
        let result = analyze(request(vec![
            group("control", &[1.0, 1.1, 0.9, 1.05, 0.95]),
            group("treated", &[0.6, 0.7, 0.65, 0.55, 0.62]),
        ]));
        let kinds: Vec<&str> = result.tests.iter().map(|row| row.kind.as_str()).collect();
        assert_eq!(kinds, vec!["welch-t", "mann-whitney"]);
        assert!(result.pairwise.is_empty());
    }

    #[test]
    fn three_groups_add_holm_adjusted_pairwise_rows() {
        let result = analyze(request(vec![
            group("a", &[1.0, 1.1, 0.9, 1.05, 0.95]),
            group("b", &[2.0, 2.1, 1.9, 2.05, 1.95]),
            group("c", &[3.0, 3.1, 2.9, 3.05, 2.95]),
        ]));
        let kinds: Vec<&str> = result.tests.iter().map(|row| row.kind.as_str()).collect();
        assert_eq!(kinds, vec!["anova", "kruskal-wallis"]);
        assert_eq!(result.pairwise.len(), 3);
        for row in &result.pairwise {
            let raw = row.welch_p.expect("raw p");
            let adjusted = row.welch_p_adj.expect("adjusted p");
            assert!(adjusted >= raw - 1e-12);
        }
        assert_eq!(result.annotations.len(), 3);
    }

    #[test]
    fn two_way_anova_reports_every_term() {
        let mut observations = Vec::new();
        for a in ["wt", "ko"] {
            for b in ["ctrl", "drug"] {
                for value in [1.0, 1.2, 1.1] {
                    observations.push(DesignObservation {
                        a: a.into(),
                        b: b.into(),
                        subject: String::new(),
                        time: String::new(),
                        value,
                    });
                }
            }
        }
        let input = DesignInput {
            kind: "twoWay".into(),
            observations,
            interaction: true,
        };
        let mut warnings = Vec::new();
        let tables = design_tables(&input, 0.05, &mut warnings);
        assert_eq!(tables.len(), 1);
        assert_eq!(tables[0].rows.len(), 5);
    }

    #[test]
    fn curve_fit_recovers_a_four_pl_ec50() {
        let xs: Vec<f64> = vec![0.01, 0.03, 0.1, 0.3, 1.0, 3.0, 10.0, 30.0, 100.0];
        let ys: Vec<f64> = xs
            .iter()
            .map(|x| 1.0 + 9.0 / (1.0 + (x / 2.0).powf(1.5)))
            .collect();
        let fit = curve_fit("s", "4pl", &xs, &ys, &[], 0.05).expect("fit");
        let ec50 = fit.ed50.expect("ed50");
        approx(ec50, 2.0, 0.2);
        assert!(fit.r2 > 0.999);
    }

    #[test]
    fn curve_inverse_recovers_the_standard_curve_x() {
        let xs: Vec<f64> = vec![0.01, 0.03, 0.1, 0.3, 1.0, 3.0, 10.0, 30.0, 100.0];
        let ys: Vec<f64> = xs
            .iter()
            .map(|x| 1.0 + 9.0 / (1.0 + (x / 2.0).powf(1.5)))
            .collect();
        let unknown_x = 0.7;
        let unknown_y = 1.0 + 9.0 / (1.0 + (unknown_x / 2.0f64).powf(1.5));
        let fit = curve_fit("s", "4pl", &xs, &ys, &[unknown_y], 0.05).expect("fit");
        assert_eq!(fit.inverse.len(), 1, "one crossing for a monotone standard curve");
        approx(fit.inverse[0].x, unknown_x, 0.02);
        approx(fit.inverse[0].y, unknown_y, 1e-9);
    }

    #[test]
    fn roc_reports_auc_and_cutoffs() {
        let observations: Vec<RocObservation> = [0.1, 0.2, 0.4, 0.6, 0.8, 0.9]
            .iter()
            .enumerate()
            .map(|(index, score)| RocObservation {
                group: "g".into(),
                score: *score,
                truth: index >= 3,
            })
            .collect();
        let mut warnings = Vec::new();
        let curves = roc_result(&observations, 0.05, &mut warnings).expect("roc");
        assert_eq!(curves.len(), 1);
        assert!(curves[0].auc > 0.9);
        assert!(!curves[0].cutoffs.is_empty());
    }

    #[test]
    fn bland_altman_reports_limits_of_agreement() {
        let observations: Vec<BlandObservation> = (0..10)
            .map(|index| BlandObservation {
                a: index as f64,
                b: index as f64 + 0.5,
                label: String::new(),
            })
            .collect();
        let result = bland_result(&observations, 0.05).expect("bland");
        approx(result.bias, -0.5, 1e-12);
        approx(result.sd, 0.0, 1e-12);
    }

    #[test]
    fn additive_two_way_skips_the_interaction_when_unchecked() {
        let mut observations = Vec::new();
        for a in ["wt", "ko"] {
            for b in ["ctrl", "drug"] {
                for value in [1.0, 1.2, 1.1] {
                    observations.push(DesignObservation {
                        a: a.into(),
                        b: b.into(),
                        subject: String::new(),
                        time: String::new(),
                        value,
                    });
                }
            }
        }
        let input = DesignInput {
            kind: "twoWay".into(),
            observations,
            interaction: false,
        };
        let mut warnings = Vec::new();
        let tables = design_tables(&input, 0.05, &mut warnings);
        assert_eq!(tables.len(), 1);
        let sources: Vec<&str> = tables[0].rows.iter().map(|row| row[0].as_str()).collect();
        assert_eq!(sources, vec!["Factor A", "Factor B", "Residual", "Total"]);
    }

    #[test]
    fn repeated_measures_table_has_one_row_per_effect() {
        let mut observations = Vec::new();
        for subject in 0..6 {
            for (condition, (time, shift)) in [("baseline", 0.0), ("week1", 1.0), ("week2", 2.0)]
                .into_iter()
                .enumerate()
            {
                observations.push(DesignObservation {
                    a: String::new(),
                    b: String::new(),
                    subject: format!("s{subject}"),
                    time: time.into(),
                    // A subject × condition interaction keeps the error
                    // variance non-zero, as real repeated measures have.
                    value: subject as f64 * 0.5
                        + shift
                        + ((subject * 7 + condition * 3) % 5) as f64 * 0.3,
                });
            }
        }
        let input = DesignInput {
            kind: "rm".into(),
            observations,
            interaction: true,
        };
        let mut warnings = Vec::new();
        let tables = design_tables(&input, 0.05, &mut warnings);
        assert_eq!(tables.len(), 1);
        assert_eq!(tables[0].rows.len(), 4);
        // The condition effect is the one under test.
        let f: f64 = tables[0].rows[0][4].parse().expect("f");
        let p_value: f64 = tables[0].rows[0][5].parse().expect("p");
        assert!(f > 5.0, "F = {f}");
        assert!(p_value < 0.01, "p = {p_value}");
    }

    #[test]
    fn mixed_model_reports_fixed_effects() {
        let mut observations = Vec::new();
        for subject in 0..8 {
            for (group, shift) in [("a", 0.0), ("b", 1.0)] {
                observations.push(DesignObservation {
                    a: group.into(),
                    b: String::new(),
                    subject: format!("s{subject}"),
                    time: String::new(),
                    value: shift + (subject % 3) as f64 * 0.1,
                });
            }
        }
        let input = DesignInput {
            kind: "mixed".into(),
            observations,
            interaction: true,
        };
        let mut warnings = Vec::new();
        let tables = design_tables(&input, 0.05, &mut warnings);
        assert_eq!(tables.len(), 1);
        assert!(tables[0].rows.len() >= 2);
    }

    #[test]
    fn nested_design_reports_the_nested_effect() {
        let mut observations = Vec::new();
        // Each sire belongs to exactly one species, so sire is nested in species.
        for (species, sires) in [("mus", ["m1", "m2"]), ("rat", ["r1", "r2"])] {
            for sire in sires {
                for value in [1.0, 1.5] {
                    observations.push(DesignObservation {
                        a: species.into(),
                        b: sire.into(),
                        subject: String::new(),
                        time: String::new(),
                        value,
                    });
                }
            }
        }
        let input = DesignInput {
            kind: "nested".into(),
            observations,
            interaction: false,
        };
        let mut warnings = Vec::new();
        let tables = design_tables(&input, 0.05, &mut warnings);
        assert_eq!(tables.len(), 1);
        assert!(tables[0].title.to_lowercase().contains("nested"));
        assert!(tables[0].rows.len() >= 2);
    }

    #[test]
    fn linear_mixed_model_adds_a_random_slope_for_time() {
        let mut observations = Vec::new();
        for subject in 0..8 {
            for time in [0.0, 1.0, 2.0] {
                observations.push(DesignObservation {
                    a: if subject % 2 == 0 { "a" } else { "b" }.into(),
                    b: String::new(),
                    subject: format!("s{subject}"),
                    time: time.to_string(),
                    value: 1.0 + 0.5 * time + (subject % 3) as f64 * 0.05,
                });
            }
        }
        let input = DesignInput {
            kind: "lmm".into(),
            observations,
            interaction: true,
        };
        let mut warnings = Vec::new();
        let tables = design_tables(&input, 0.05, &mut warnings);
        assert_eq!(tables.len(), 1);
        assert!(tables[0].title.to_lowercase().contains("mixed"));
        assert!(tables[0].note.contains("REML"));
        assert!(tables[0].rows.len() >= 2);
    }

    #[test]
    fn survival_curve_and_log_rank() {
        let observations: Vec<SurvivalObservation> = [
            ("a", 1.0, true),
            ("a", 2.0, true),
            ("a", 3.0, true),
            ("b", 4.0, true),
            ("b", 5.0, true),
            ("b", 6.0, false),
        ]
        .iter()
        .map(|(group, time, event)| SurvivalObservation {
            group: (*group).into(),
            time: *time,
            event: *event,
            covariates: Vec::new(),
        })
        .collect();
        let input = SurvivalInput {
            observations,
            covariate_names: Vec::new(),
        };
        let mut warnings = Vec::new();
        let result = survival_result(&input, 0.05, &mut warnings).expect("survival");
        assert_eq!(result.groups.len(), 2);
        approx(result.groups[0].median.unwrap(), 2.0, 1e-12);
        assert_eq!(result.groups[1].events, 2);
        assert_eq!(result.tests.len(), 1);
        assert!(result.tests[0].p > 0.0 && result.tests[0].p < 1.0);
        assert!(result.cox.is_empty());
    }

    #[test]
    fn cox_model_reports_hazard_ratios() {
        let mut observations = Vec::new();
        for index in 0..40 {
            observations.push(SurvivalObservation {
                group: "all".into(),
                time: 1.0 + index as f64,
                event: index % 2 == 0,
                covariates: vec![index as f64 / 10.0],
            });
        }
        let input = SurvivalInput {
            observations,
            covariate_names: vec!["dose".into()],
        };
        let mut warnings = Vec::new();
        let result = survival_result(&input, 0.05, &mut warnings).expect("survival");
        assert_eq!(result.cox.len(), 1);
        assert_eq!(result.cox[0].covariate, "dose");
        assert!(result.cox[0].hr.is_finite());
    }

    #[test]
    fn pca_puts_correlated_columns_on_the_first_component() {
        let rows: Vec<Vec<f64>> = (0..10)
            .map(|index| vec![index as f64, index as f64 * 2.0, (index % 2) as f64])
            .collect();
        let input = MatrixInput {
            names: vec!["x".into(), "y".into(), "z".into()],
            rows,
            labels: Vec::new(),
            clusters: 2,
        };
        let result = pca_result(&input).expect("pca");
        assert!(result.explained[0] > 0.65);
        assert_eq!(result.scores.len(), 10);
        assert_eq!(result.scores[0].len(), 3);
        assert_eq!(result.means.len(), 3);
    }

    #[test]
    fn kmeans_separates_two_blobs() {
        let mut rows = Vec::new();
        for index in 0..10 {
            rows.push(vec![index as f64 * 0.1, index as f64 * 0.1]);
            rows.push(vec![10.0 + index as f64 * 0.1, 10.0 + index as f64 * 0.1]);
        }
        let input = MatrixInput {
            names: vec!["x".into(), "y".into()],
            rows,
            labels: Vec::new(),
            clusters: 2,
        };
        let mut warnings = Vec::new();
        let result = cluster_result(&input, 0.05, &mut warnings).expect("clusters");
        assert_eq!(result.k, 2);
        let low = result.assignments[0];
        for (row, assignment) in input.rows.iter().zip(result.assignments.iter()) {
            let expected = row[0] < 5.0;
            assert_eq!(expected, *assignment == low, "{row:?} -> {assignment}");
        }
        assert!(result.silhouette.unwrap() > 0.8);
        assert_eq!(result.dendrogram.len(), 19);
    }

    #[test]
    fn linear_regression_model_matches_its_coefficients() {
        let input = RegressionInput {
            mode: "linear".into(),
            y_name: "y".into(),
            y: (0..12).map(|index| 3.0 + 2.0 * index as f64).collect(),
            names: vec!["x".into()],
            predictors: (0..12).map(|index| vec![index as f64]).collect(),
        };
        let model = regression_models(&input, 0.05).expect("ols");
        approx(model.coefficients[1].estimate, 2.0, 1e-9);
        approx(model.coefficients[0].estimate, 3.0, 1e-9);
        assert_eq!(model.mode, "linear");
    }

    #[test]
    fn logistic_regression_reports_odds_ratios() {
        let input = RegressionInput {
            mode: "logistic".into(),
            y_name: "y".into(),
            y: (0..12).map(|index| if index < 6 { 0.0 } else { 1.0 }).collect(),
            names: vec!["x".into()],
            predictors: (0..12).map(|index| vec![index as f64]).collect(),
        };
        let model = regression_models(&input, 0.05).expect("logistic");
        assert_eq!(model.mode, "logistic");
        assert!(model.accuracy.unwrap() > 0.9);
        assert!(model.coefficients.iter().any(|row| row.odds_ratio.is_some()));
    }

    fn settings_with(f: impl FnOnce(&mut TestSettings)) -> TestSettings {
        let mut settings = TestSettings::default();
        f(&mut settings);
        settings
    }

    #[test]
    fn bayes_factor_is_reported_when_requested() {
        let mut request = request(vec![
            group("control", &[1.0, 1.1, 0.9, 1.05, 0.95]),
            group("treated", &[3.0, 3.1, 2.9, 3.05, 2.95]),
        ]);
        request.settings = Some(settings_with(|settings| settings.bayes = true));
        let result = analyze(request);
        let welch = result.tests.iter().find(|row| row.kind == "welch-t").expect("welch");
        assert!(welch.bf10.unwrap() > 1.0);
    }

    #[test]
    fn dunnett_p_matches_the_t_test_for_one_treatment() {
        let reference = StudentsT::new(0.0, 1.0, 8.0).unwrap();
        let two_sided = 2.0 * (1.0 - reference.cdf(2.0));
        let p = dunnett_p_value(2.0, &[5.0, 5.0], 0, 8.0).expect("dunnett p");
        assert!((p - two_sided).abs() < 2e-3, "p={p} t-test={two_sided}");
    }

    #[test]
    fn dunnett_reports_treatments_below_the_control() {
        let values = [3.0, 3.1, 2.9, 2.0, 2.1, 1.9, 1.0, 1.1, 0.9];
        let control = &values[0..3];
        let lower = &values[6..9];
        let mut warnings = Vec::new();
        let cells = run_posthoc(
            &[control, &values[3..6], lower],
            parse_posthoc("dunnett"),
            "holm",
            Some(0),
            0.05,
            &mut warnings,
        );
        assert!(cells[0].p.is_some(), "middle treatment p");
        assert!(cells[1].p.is_some(), "treatment below the control p");
        assert!(cells[1].p.unwrap() < cells[0].p.unwrap());
    }

    #[test]
    fn dunnett_p_is_familywise_over_treatments() {
        let two = dunnett_p_value(2.3, &[6.0, 6.0], 0, 15.0).expect("two comparisons");
        let three = dunnett_p_value(2.3, &[6.0, 6.0, 6.0], 0, 15.0).expect("three comparisons");
        assert!(two < three);
        assert!(three < 0.1);
    }

    #[test]
    fn jzs_bayes_factor_matches_the_reference_integral() {
        let moderate = bf10_jzs(2.0, 30.0, 28.0).expect("bf10");
        assert!((moderate - 1.1079).abs() < 0.01, "bf10={moderate}");
        let null = bf10_jzs(0.0, 30.0, 28.0).expect("bf10");
        assert!((null - 0.1944).abs() < 0.005, "bf10={null}");
        let strong = bf10_jzs(4.0, 20.0, 18.0).expect("bf10");
        assert!((strong - 43.13).abs() < 0.5, "bf10={strong}");
        assert!(bf10_jzs(2.0, 30.0, 28.0).unwrap() < strong);
    }

    #[test]
    fn permutation_test_runs_when_requested() {
        let mut request = request(vec![
            group("control", &[1.0, 1.1, 0.9, 1.05, 0.95]),
            group("treated", &[3.0, 3.1, 2.9, 3.05, 2.95]),
        ]);
        request.settings = Some(settings_with(|settings| settings.permutations = 500));
        let result = analyze(request);
        let permutation = result
            .tests
            .iter()
            .find(|row| row.kind == "permutation-t")
            .expect("permutation");
        assert!(permutation.p.unwrap() < 0.05);
        assert!(permutation.method.as_deref().unwrap_or_default().contains("500"));
    }

    #[test]
    fn every_posthoc_method_produces_cells() {
        let values = [1.0, 1.1, 0.9, 2.0, 2.1, 1.9, 3.0, 3.1, 2.9];
        let labels: Vec<usize> = (0..9).map(|index| index / 3).collect();
        let groups: Vec<&[f64]> = vec![&values[0..3], &values[3..6], &values[6..9]];
        for name in [
            "tukey",
            "gamesHowell",
            "dunnett",
            "dunn",
            "bonferroni",
            "holm",
            "lsd",
            "sidak",
            "scheffe",
        ] {
            let mut warnings = Vec::new();
            let cells = run_posthoc(
                &groups,
                parse_posthoc(name),
                "holm",
                Some(0),
                0.05,
                &mut warnings,
            );
            assert_eq!(cells.len(), 3, "{name}");
            let reported = cells.iter().filter(|cell| cell.p.is_some()).count();
            if name == "dunnett" {
                // Dunnett only tests each treatment against the control, so the
                // treatment-versus-treatment pair deliberately has no p value.
                assert_eq!(reported, groups.len() - 1, "dunnett control comparisons");
                assert!(cells[0].p.is_some() && cells[1].p.is_some(), "dunnett p values");
            } else {
                assert_eq!(reported, cells.len(), "{name} must report a p value");
            }
            let _ = &labels;
        }
    }

    #[test]
    fn violin_density_covers_the_sample_range() {
        let values = [1.0, 1.2, 0.9, 1.4, 1.1, 3.2, 3.0, 2.8, 3.5, 3.1];
        let groups = vec![summarize("a", &values, 0.05).unwrap()];
        let series = violin_of(&groups, &[&values]).expect("violin");
        assert_eq!(series.len(), 1);
        assert_eq!(series[0].points.len(), 65);
        assert!(series[0].points.iter().all(|point| point.y >= 0.0));
        let peak = series[0]
            .points
            .iter()
            .fold(0.0_f64, |best, point| best.max(point.y));
        assert!(peak > 0.0);
    }

    #[test]
    fn qq_plot_is_monotone_in_both_coordinates() {
        let values = [2.0, 1.0, 4.0, 3.0, 5.0];
        let points = qq_of(&values).expect("qq");
        assert_eq!(points.len(), 5);
        for pair in points.windows(2) {
            assert!(pair[0].x < pair[1].x);
            assert!(pair[0].y <= pair[1].y);
        }
    }

    #[test]
    fn correlation_matrix_is_symmetric_with_unit_diagonal() {
        let rows = vec![
            vec![1.0, 2.0],
            vec![2.0, 4.0],
            vec![3.0, 6.0],
            vec![4.0, 8.0],
        ];
        let matrix = matrix_correlation_of(&rows, 2).expect("matrix");
        approx(matrix[0][0].unwrap(), 1.0, 1e-12);
        approx(matrix[1][1].unwrap(), 1.0, 1e-12);
        approx(matrix[0][1].unwrap(), 1.0, 1e-12);
    }
}
