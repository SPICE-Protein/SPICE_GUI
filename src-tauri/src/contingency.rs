//! Contingency tables for Data Studio.
//!
//! Every test comes from `anofox-statistics`: Pearson chi-square with and
//! without Yates' continuity correction, Fisher's exact test (2×2), McNemar
//! (paired 2×2), Cramér's V and the phi coefficient. The crate has no risk
//! ratio, so that one estimand is computed here from its published Katz log
//! formula and pinned by a reference-value test.

use anofox_statistics::categorical::{chisq_test, cramers_v, fisher_exact, mcnemar_exact, mcnemar_test};
use anofox_statistics::categorical::Alternative;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

const MAX_CATEGORIES: usize = 50;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContingencyRequest {
    /// Row label per observation.
    pub rows: Vec<String>,
    /// Column label per observation, parallel to `rows`.
    pub columns: Vec<String>,
    #[serde(default)]
    pub correction: bool,
    #[serde(default)]
    pub exact: bool,
    /// Treat the two label columns as paired (before/after) and run McNemar.
    #[serde(default)]
    pub paired: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContingencyTest {
    pub statistic: f64,
    pub df: f64,
    pub p: f64,
    pub method: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FisherOut {
    pub p: f64,
    pub odds_ratio: f64,
    pub ci_low: f64,
    pub ci_high: f64,
    pub method: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RatioEstimate {
    pub estimate: f64,
    pub ci_low: f64,
    pub ci_high: f64,
    pub method: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContingencyResult {
    pub row_labels: Vec<String>,
    pub column_labels: Vec<String>,
    pub counts: Vec<Vec<usize>>,
    pub row_totals: Vec<usize>,
    pub column_totals: Vec<usize>,
    pub total: usize,
    pub chi_square: Option<ContingencyTest>,
    pub chi_square_yates: Option<ContingencyTest>,
    pub fisher: Option<FisherOut>,
    pub mcnemar: Option<ContingencyTest>,
    pub mcnemar_exact_p: Option<f64>,
    pub cramers_v: Option<f64>,
    pub phi: Option<f64>,
    pub expected: Vec<Vec<f64>>,
    pub residuals: Option<Vec<Vec<f64>>>,
    pub odds_ratio: Option<RatioEstimate>,
    pub risk_ratio: Option<RatioEstimate>,
    pub warnings: Vec<String>,
}

fn ordered_labels(values: &[String]) -> (Vec<String>, Vec<String>) {
    let mut order: Vec<String> = Vec::new();
    let mut truncated: Vec<String> = Vec::new();
    for value in values {
        if order.iter().any(|existing| existing == value) {
            continue;
        }
        if order.len() < MAX_CATEGORIES {
            order.push(value.clone());
        } else if !truncated.iter().any(|existing| existing == value) {
            truncated.push(value.clone());
        }
    }
    (order, truncated)
}

/// Risk ratio with the Katz log confidence interval; odds ratio with Woolf's.
/// Both return `None` when a cell needed for the standard error is zero, which
/// is the same boundary the published formulas have.
fn risk_ratio(a: usize, b: usize, c: usize, d: usize) -> Option<RatioEstimate> {
    let (a, b, c, d) = (a as f64, b as f64, c as f64, d as f64);
    if a <= 0.0 || c <= 0.0 || a + b <= 0.0 || c + d <= 0.0 {
        return None;
    }
    let estimate = (a / (a + b)) / (c / (c + d));
    let se = (1.0 / a - 1.0 / (a + b) + 1.0 / c - 1.0 / (c + d)).sqrt();
    if !se.is_finite() || estimate <= 0.0 {
        return None;
    }
    let z = 1.959_963_984_540_054;
    Some(RatioEstimate {
        estimate,
        ci_low: (estimate.ln() - z * se).exp(),
        ci_high: (estimate.ln() + z * se).exp(),
        method: "Katz log interval".to_string(),
    })
}

fn odds_ratio(a: usize, b: usize, c: usize, d: usize) -> Option<RatioEstimate> {
    let (a, b, c, d) = (a as f64, b as f64, c as f64, d as f64);
    if a <= 0.0 || b <= 0.0 || c <= 0.0 || d <= 0.0 {
        return None;
    }
    let estimate = (a * d) / (b * c);
    let se = (1.0 / a + 1.0 / b + 1.0 / c + 1.0 / d).sqrt();
    let z = 1.959_963_984_540_054;
    Some(RatioEstimate {
        estimate,
        ci_low: (estimate.ln() - z * se).exp(),
        ci_high: (estimate.ln() + z * se).exp(),
        method: "Woolf log interval".to_string(),
    })
}

pub fn analyze(input: ContingencyRequest) -> Result<ContingencyResult, String> {
    if input.rows.len() != input.columns.len() {
        return Err("contingency: row and column arrays differ in length".to_string());
    }
    let mut warnings: Vec<String> = Vec::new();

    let (row_labels, extra_rows) = ordered_labels(&input.rows);
    let (column_labels, extra_columns) = ordered_labels(&input.columns);
    if !extra_rows.is_empty() {
        warnings.push(format!(
            "{} row categories beyond {} were grouped out of the test",
            extra_rows.len(),
            MAX_CATEGORIES
        ));
    }
    if !extra_columns.is_empty() {
        warnings.push(format!(
            "{} column categories beyond {} were grouped out of the test",
            extra_columns.len(),
            MAX_CATEGORIES
        ));
    }
    if row_labels.len() < 2 || column_labels.len() < 2 {
        return Err("contingency: at least two categories are required on each side".to_string());
    }

    let row_index: HashMap<&str, usize> = row_labels
        .iter()
        .enumerate()
        .map(|(index, label)| (label.as_str(), index))
        .collect();
    let column_index: HashMap<&str, usize> = column_labels
        .iter()
        .enumerate()
        .map(|(index, label)| (label.as_str(), index))
        .collect();

    let mut counts = vec![vec![0usize; column_labels.len()]; row_labels.len()];
    let mut total = 0usize;
    for (row, column) in input.rows.iter().zip(input.columns.iter()) {
        let (Some(&r), Some(&c)) = (row_index.get(row.as_str()), column_index.get(column.as_str())) else {
            // A category past the cap is excluded rather than silently folded
            // into another label.
            continue;
        };
        counts[r][c] += 1;
        total += 1;
    }
    if total == 0 {
        return Err("contingency: no paired observations".to_string());
    }

    let row_totals: Vec<usize> = counts.iter().map(|row| row.iter().sum()).collect();
    let column_totals: Vec<usize> = (0..column_labels.len())
        .map(|column| counts.iter().map(|row| row[column]).sum())
        .collect();

    // Empty margins carry no information and break several formulas.
    let keep_rows: Vec<usize> = (0..counts.len()).filter(|&r| row_totals[r] > 0).collect();
    let keep_columns: Vec<usize> = (0..column_labels.len())
        .filter(|&c| column_totals[c] > 0)
        .collect();
    if keep_rows.len() < 2 || keep_columns.len() < 2 {
        return Err("contingency: the table has only one non-empty category on a side".to_string());
    }
    let table: Vec<Vec<usize>> = keep_rows
        .iter()
        .map(|&r| keep_columns.iter().map(|&c| counts[r][c]).collect())
        .collect();
    let rows = table.len();
    let columns = table[0].len();
    let n: usize = table.iter().map(|row| row.iter().sum::<usize>()).sum();

    let chi = chisq_test(&table, false).map_err(|error| format!("chi-square: {error}"))?;
    let chi_square = ContingencyTest {
        statistic: chi.statistic,
        df: chi.df,
        p: chi.p_value,
        method: chi.method.clone(),
    };
    if chi.expected.iter().flatten().any(|value| *value < 5.0) {
        warnings.push("some expected counts are below 5; the chi-square approximation is rough".to_string());
    }

    let chi_square_yates = if rows == 2 && columns == 2 && input.correction {
        chisq_test(&table, true).ok().map(|result| ContingencyTest {
            statistic: result.statistic,
            df: result.df,
            p: result.p_value,
            method: result.method,
        })
    } else {
        None
    };

    let cramers = cramers_v(&table).ok().map(|result| result.estimate);
    let phi = if rows == 2 && columns == 2 {
        let matrix = [[table[0][0], table[0][1]], [table[1][0], table[1][1]]];
        anofox_statistics::categorical::phi_coefficient(&matrix)
            .ok()
            .map(|result| result.estimate)
    } else {
        None
    };

    let mut fisher = None;
    let mut odds = None;
    let mut risk = None;
    if rows == 2 && columns == 2 {
        let a = table[0][0];
        let b = table[0][1];
        let c = table[1][0];
        let d = table[1][1];
        odds = odds_ratio(a, b, c, d);
        risk = risk_ratio(a, b, c, d);
        if input.exact {
            if let Ok(result) = fisher_exact(&[[a, b], [c, d]], Alternative::TwoSided) {
                fisher = Some(FisherOut {
                    p: result.p_value,
                    odds_ratio: result.odds_ratio,
                    ci_low: result.conf_int_lower,
                    ci_high: result.conf_int_upper,
                    method: result.method,
                });
            }
        }
        if n < 40 {
            warnings.push("small table (n < 40): prefer Fisher's exact test".to_string());
        }
    }

    let mut mcnemar = None;
    let mut mcnemar_exact_p = None;
    if input.paired {
        if rows != 2 || columns != 2 {
            warnings.push("McNemar needs two categories on each side; the paired test was skipped".to_string());
        } else {
            let matrix = [[table[0][0], table[0][1]], [table[1][0], table[1][1]]];
            if let Ok(result) = mcnemar_test(&matrix, input.correction) {
                mcnemar = Some(ContingencyTest {
                    statistic: result.statistic,
                    df: result.df,
                    p: result.p_value,
                    method: result.method,
                });
            }
            mcnemar_exact_p = mcnemar_exact(&matrix).ok().map(|result| result.p_value);
        }
    }

    Ok(ContingencyResult {
        row_labels,
        column_labels,
        counts,
        row_totals,
        column_totals,
        total,
        chi_square: Some(chi_square),
        chi_square_yates,
        fisher,
        mcnemar,
        mcnemar_exact_p,
        cramers_v: cramers,
        phi,
        expected: chi.expected,
        residuals: chi.residuals,
        odds_ratio: odds,
        risk_ratio: risk,
        warnings,
    })
}

#[tauri::command]
pub fn data_contingency(input: ContingencyRequest) -> Result<ContingencyResult, String> {
    analyze(input)
}

#[cfg(test)]
mod tests {
    use super::*;
    use statrs::distribution::ContinuousCDF;

    fn labels(counts: &[[usize; 2]], row_names: &[&str], column_names: &[&str]) -> ContingencyRequest {
        let mut rows = Vec::new();
        let mut columns = Vec::new();
        for (r, row) in counts.iter().enumerate() {
            for (c, count) in row.iter().enumerate() {
                for _ in 0..*count {
                    rows.push(row_names[r].to_string());
                    columns.push(column_names[c].to_string());
                }
            }
        }
        ContingencyRequest {
            rows,
            columns,
            correction: true,
            exact: true,
            paired: false,
        }
    }

    #[test]
    fn chi_square_matches_the_hand_computation() {
        let request = labels(&[[10, 20], [15, 25]], &["a", "b"], &["x", "y"]);
        let result = analyze(request).expect("table");
        let n: f64 = 70.0;
        // Row totals 30/40, column totals 25/45.
        let e00: f64 = 30.0 * 25.0 / n;
        let e01: f64 = 30.0 * 45.0 / n;
        let e10: f64 = 40.0 * 25.0 / n;
        let e11: f64 = 40.0 * 45.0 / n;
        let statistic = (10.0 - e00).powi(2) / e00
            + (20.0 - e01).powi(2) / e01
            + (15.0 - e10).powi(2) / e10
            + (25.0 - e11).powi(2) / e11;
        assert!((result.chi_square.as_ref().unwrap().statistic - statistic).abs() < 1e-9);
        assert!((result.chi_square.as_ref().unwrap().df - 1.0).abs() < 1e-12);
        assert!(result.fisher.is_some());
        // Odds ratio = 10*25 / (20*15) = 0.8333…
        assert!((result.odds_ratio.as_ref().unwrap().estimate - 0.833_333_333).abs() < 1e-6);
        // Cramér's V = sqrt(chi2 / n) for a 2×2 table.
        let v = result.cramers_v.unwrap();
        assert!((v - (statistic / 70.0).sqrt()).abs() < 1e-9);
    }

    #[test]
    fn fisher_and_odds_ratio_have_reference_values() {
        let request = labels(&[[3, 1], [1, 3]], &["a", "b"], &["x", "y"]);
        let result = analyze(request).expect("table");
        let fisher = result.fisher.expect("2x2");
        assert!((fisher.odds_ratio - 9.0).abs() < 1e-9);
        assert!((fisher.p - 0.485_714_285_714_285_7).abs() < 1e-9);
    }

    #[test]
    fn risk_ratio_uses_the_katz_interval() {
        // 15/100 vs 30/100 → RR 0.5, log CI ±1.96·sqrt(0.08).
        let estimate = risk_ratio(15, 85, 30, 70).expect("finite cells");
        assert!((estimate.estimate - 0.5).abs() < 1e-12);
        let expected_low = (0.5f64.ln() - 1.959_963_984_540_054 * 0.08f64.sqrt()).exp();
        let expected_high = (0.5f64.ln() + 1.959_963_984_540_054 * 0.08f64.sqrt()).exp();
        assert!((estimate.ci_low - expected_low).abs() < 1e-12);
        assert!((estimate.ci_high - expected_high).abs() < 1e-12);
        // A zero cell has no finite standard error.
        assert!(risk_ratio(0, 10, 5, 5).is_none());
        assert!(odds_ratio(3, 1, 1, 0).is_none());
    }

    #[test]
    fn mcnemar_uses_the_discordant_pairs() {
        let mut request = labels(&[[10, 20], [5, 15]], &["before", "after"], &["pos", "neg"]);
        request.paired = true;
        let result = analyze(request).expect("table");
        let mcnemar = result.mcnemar.expect("paired 2x2");
        // b = 20, c = 5 with Edwards' correction: (|b - c| - 1)^2 / (b + c).
        assert!((mcnemar.statistic - 196.0 / 25.0).abs() < 1e-9);
        let expected_p = statrs::distribution::ChiSquared::new(1.0)
            .unwrap()
            .sf(196.0 / 25.0);
        assert!((mcnemar.p - expected_p).abs() < 1e-12);
        assert!(result.mcnemar_exact_p.unwrap() < 0.01);
    }

    #[test]
    fn empty_margins_are_reported_not_silently_squared_away() {
        let request = labels(&[[4, 0], [6, 0]], &["a", "b"], &["x", "y"]);
        assert!(analyze(request).is_err());
    }
}