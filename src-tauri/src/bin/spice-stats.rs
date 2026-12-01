//! Headless driver for the Data Studio statistics engine.
//!
//! The desktop app owns the mapping UI; this binary applies the same Rust
//! engine to one or more delimited tables, so a pipeline can rerun a folder
//! without opening the window:
//!
//! ```text
//! spice-stats --value 1 --group 0 --exact results/*.csv
//! spice-stats --mode wide --value ctl,treatment --permutations 5000 plate.tsv
//! spice-stats --mode paired --a before --b after --bayes pairs.csv
//! ```
//!
//! Columns are addressed by 0-based index or by header name. Results are one
//! JSON document per table on stdout, or one file per table with `--out`.

use std::env;
use std::fs;
use std::path::PathBuf;
use std::process::ExitCode;

use serde_json::json;
use spice_gui_lib::datastats::{
    analyze, AnalyzeRequest, GroupInput, PairedInput, PointInput, SeriesInput, TestSettings,
};

const MISSING_MARKERS: [&str; 10] = [
    "",
    "-",
    "--",
    "na",
    "n/a",
    "nan",
    "none",
    "null",
    "n.d.",
    "not detected",
];

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Long,
    Wide,
    Paired,
}

struct Args {
    files: Vec<PathBuf>,
    mode: Mode,
    values: Vec<String>,
    group: Option<String>,
    x: Option<String>,
    a: Option<String>,
    b: Option<String>,
    alpha: f64,
    correction: String,
    exact: bool,
    permutations: usize,
    bayes: bool,
    posthoc: String,
    control: Option<String>,
    out_dir: Option<PathBuf>,
}

impl Default for Args {
    fn default() -> Self {
        Self {
            files: Vec::new(),
            mode: Mode::Long,
            values: Vec::new(),
            group: None,
            x: None,
            a: None,
            b: None,
            alpha: 0.05,
            correction: "holm".into(),
            exact: false,
            permutations: 0,
            bayes: false,
            posthoc: "tukey".into(),
            control: None,
            out_dir: None,
        }
    }
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("spice-stats: {message}");
            ExitCode::from(2)
        }
    }
}

fn usage() -> &'static str {
    "usage: spice-stats [options] <table.csv|table.tsv|...>

  --value <col[,col]>  value column(s); every numeric column in wide mode when omitted
  --group <col>        group column for long tables
  --x <col>            x column; adds correlation, regression and series output
  --mode <mode>        long (default), wide or paired
  --a <col> --b <col>  paired columns (paired mode)
  --alpha <p>          significance level (default 0.05)
  --correction <name>  holm (default), bonferroni, sidak, fdr or none
  --posthoc <name>     tukey (default), dunnett, games-howell, dunn, ...
  --control <label>    control group for Dunnett
  --exact              exact permutation tests for the rank procedures
  --permutations <n>   Monte Carlo permutations (>= 100)
  --bayes              JZS Bayes factor alongside the t-tests
  --out <dir>          write one JSON file per table instead of stdout

Columns are 0-based indices or header names."
}

fn run() -> Result<(), String> {
    let args = parse_args(env::args().skip(1).collect())?;
    if args.files.is_empty() {
        return Err(usage().into());
    }

    let mut results = Vec::new();
    for path in &args.files {
        let text = fs::read_to_string(path)
            .map_err(|error| format!("{}: {error}", path.display()))?;
        let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
        let delimiter = detect_delimiter(text);
        let records = parse_records(text, delimiter);
        if records.len() < 2 {
            return Err(format!("{}: no data rows", path.display()));
        }
        let (groups, series, paired) = build_inputs(&records, delimiter, &args)?;
        let request = AnalyzeRequest {
            groups,
            paired,
            series,
            alpha: args.alpha,
            correction: args.correction.clone(),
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
            settings: Some(TestSettings {
                exact: args.exact,
                permutations: args.permutations,
                bayes: args.bayes,
                posthoc: args.posthoc.clone(),
                control: args.control.clone().unwrap_or_default(),
            }),
        };
        let result = analyze(request);
        let name = path
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_default();
        results.push(json!({ "table": name, "result": result }));
    }

    let document = serde_json::to_string_pretty(&results).map_err(|error| error.to_string())?;
    match &args.out_dir {
        Some(dir) => {
            fs::create_dir_all(dir).map_err(|error| format!("{}: {error}", dir.display()))?;
            for (path, entry) in args.files.iter().zip(&results) {
                let stem = path
                    .file_stem()
                    .map(|stem| stem.to_string_lossy().to_string())
                    .unwrap_or_else(|| "table".into());
                fs::write(dir.join(format!("{stem}.json")), serde_json::to_string_pretty(entry).unwrap())
                    .map_err(|error| error.to_string())?;
            }
        }
        None => println!("{document}"),
    }
    Ok(())
}

fn take(arguments: &[String], index: &mut usize, name: &str) -> Result<String, String> {
    *index += 1;
    arguments
        .get(*index)
        .cloned()
        .ok_or_else(|| format!("{name} needs a value"))
}

fn parse_args(arguments: Vec<String>) -> Result<Args, String> {
    let mut args = Args::default();
    let mut index = 0;
    while index < arguments.len() {
        let argument = arguments[index].clone();
        if argument == "--help" || argument == "-h" {
            println!("{}", usage());
            std::process::exit(0);
        }
        match argument.as_str() {
            "--mode" => {
                args.mode = match take(&arguments, &mut index, "--mode")?.as_str() {
                    "long" => Mode::Long,
                    "wide" => Mode::Wide,
                    "paired" => Mode::Paired,
                    other => return Err(format!("unknown mode {other}")),
                }
            }
            "--value" => {
                args.values = take(&arguments, &mut index, "--value")?
                    .split(',')
                    .map(|column| column.trim().to_string())
                    .filter(|column| !column.is_empty())
                    .collect()
            }
            "--group" => args.group = Some(take(&arguments, &mut index, "--group")?),
            "--x" => args.x = Some(take(&arguments, &mut index, "--x")?),
            "--a" => args.a = Some(take(&arguments, &mut index, "--a")?),
            "--b" => args.b = Some(take(&arguments, &mut index, "--b")?),
            "--alpha" => {
                args.alpha = take(&arguments, &mut index, "--alpha")?
                    .parse()
                    .map_err(|_| "--alpha needs a number".to_string())?
            }
            "--correction" => args.correction = take(&arguments, &mut index, "--correction")?,
            "--posthoc" => args.posthoc = take(&arguments, &mut index, "--posthoc")?,
            "--control" => args.control = Some(take(&arguments, &mut index, "--control")?),
            "--permutations" => {
                args.permutations = take(&arguments, &mut index, "--permutations")?
                    .parse()
                    .map_err(|_| "--permutations needs an integer".to_string())?
            }
            "--out" => args.out_dir = Some(PathBuf::from(take(&arguments, &mut index, "--out")?)),
            "--exact" => args.exact = true,
            "--bayes" => args.bayes = true,
            other if other.starts_with('-') => return Err(format!("unknown option {other}\n\n{}", usage())),
            other => args.files.push(PathBuf::from(other)),
        }
        index += 1;
    }
    if args.mode == Mode::Paired && (args.a.is_none() || args.b.is_none()) {
        return Err("paired mode needs --a and --b".into());
    }
    Ok(args)
}

fn detect_delimiter(text: &str) -> char {
    let line = text.lines().find(|line| !line.trim().is_empty()).unwrap_or("");
    let candidates = [
        ('\t', line.matches('\t').count()),
        (',', line.matches(',').count()),
        (';', line.matches(';').count()),
    ];
    candidates
        .into_iter()
        .max_by_key(|(_, count)| *count)
        .filter(|(_, count)| *count > 0)
        .map(|(delimiter, _)| delimiter)
        .unwrap_or(',')
}

/// RFC 4180 records: doubled quotes escape a quote, and a quoted field may
/// contain the delimiter or a newline.
fn parse_records(text: &str, delimiter: char) -> Vec<Vec<String>> {
    let mut records = Vec::new();
    let mut record = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    while let Some(character) = chars.next() {
        if quoted {
            if character == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    quoted = false;
                }
            } else {
                field.push(character);
            }
            continue;
        }
        if character == '"' && field.is_empty() {
            quoted = true;
        } else if character == delimiter {
            record.push(std::mem::take(&mut field));
        } else if character == '\r' || character == '\n' {
            if character == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            record.push(std::mem::take(&mut field));
            records.push(std::mem::take(&mut record));
        } else {
            field.push(character);
        }
    }
    if !field.is_empty() || !record.is_empty() {
        record.push(field);
        records.push(record);
    }
    records
}

fn parse_number(cell: &str, delimiter: char) -> Option<f64> {
    let text = cell.trim();
    if MISSING_MARKERS
        .iter()
        .any(|marker| marker.eq_ignore_ascii_case(text))
    {
        return None;
    }
    let mut candidate = text.replace('\u{00a0}', "");
    if delimiter != ',' && candidate.matches(',').count() == 1 && !candidate.contains('.') {
        candidate = candidate.replace(',', ".");
    }
    let value: f64 = candidate.parse().ok()?;
    value.is_finite().then_some(value)
}

fn resolve(column: &str, headers: &[String]) -> Result<usize, String> {
    if let Ok(index) = column.parse::<usize>() {
        return if index < headers.len() {
            Ok(index)
        } else {
            Err(format!("column index {index} is out of range"))
        };
    }
    headers
        .iter()
        .position(|header| header.trim() == column.trim())
        .ok_or_else(|| format!("no column named {column}"))
}

fn cell<'a>(record: &'a [String], index: usize) -> &'a str {
    record.get(index).map(String::as_str).unwrap_or("")
}

fn is_numeric_column(records: &[Vec<String>], index: usize, delimiter: char) -> bool {
    let mut seen = false;
    for record in records {
        let text = cell(record, index).trim();
        if MISSING_MARKERS
            .iter()
            .any(|marker| marker.eq_ignore_ascii_case(text))
        {
            continue;
        }
        if parse_number(text, delimiter).is_none() {
            return false;
        }
        seen = true;
    }
    seen
}

fn build_inputs(
    records: &[Vec<String>],
    delimiter: char,
    args: &Args,
) -> Result<(Vec<GroupInput>, Vec<SeriesInput>, Option<PairedInput>), String> {
    let headers = records[0].clone();
    let rows = &records[1..];

    match args.mode {
        Mode::Long => {
            let value_column = args
                .values
                .first()
                .ok_or("--value is required in long mode")?;
            let value_index = resolve(value_column, &headers)?;
            let group_index = args
                .group
                .as_ref()
                .map(|column| resolve(column, &headers))
                .transpose()?;
            let x_index = args
                .x
                .as_ref()
                .map(|column| resolve(column, &headers))
                .transpose()?;

            let mut order: Vec<String> = Vec::new();
            let mut values: Vec<Vec<f64>> = Vec::new();
            let mut points: Vec<Vec<PointInput>> = Vec::new();
            for row in rows {
                let Some(y) = parse_number(cell(row, value_index), delimiter) else {
                    continue;
                };
                let label = match group_index {
                    Some(index) => {
                        let text = cell(row, index).trim();
                        if text.is_empty() {
                            "(ungrouped)".to_string()
                        } else {
                            text.to_string()
                        }
                    }
                    None => headers[value_index].trim().to_string(),
                };
                let slot = match order.iter().position(|existing| existing == &label) {
                    Some(slot) => slot,
                    None => {
                        order.push(label);
                        values.push(Vec::new());
                        points.push(Vec::new());
                        order.len() - 1
                    }
                };
                values[slot].push(y);
                if let Some(x_index) = x_index {
                    if let Some(x) = parse_number(cell(row, x_index), delimiter) {
                        points[slot].push(PointInput { x, y });
                    }
                }
            }

            let groups: Vec<GroupInput> = order
                .into_iter()
                .zip(values)
                .map(|(name, values)| GroupInput { name, values })
                .collect();
            let series: Vec<SeriesInput> = groups
                .iter()
                .zip(points)
                .filter(|(_, points)| points.len() > 1)
                .map(|(group, points)| SeriesInput {
                    name: group.name.clone(),
                    points,
                })
                .collect();
            Ok((groups, series, None))
        }
        Mode::Wide => {
            let mut indices = Vec::new();
            if args.values.is_empty() {
                for index in 0..headers.len() {
                    if is_numeric_column(rows, index, delimiter) {
                        indices.push(index);
                    }
                }
            } else {
                for column in &args.values {
                    indices.push(resolve(column, &headers)?);
                }
            }
            if indices.is_empty() {
                return Err("no numeric columns to analyse".into());
            }
            let x_index = args
                .x
                .as_ref()
                .map(|column| resolve(column, &headers))
                .transpose()?;
            let mut groups = Vec::new();
            let mut series = Vec::new();
            for index in indices {
                let mut values = Vec::new();
                let mut points = Vec::new();
                for row in rows {
                    if let Some(y) = parse_number(cell(row, index), delimiter) {
                        values.push(y);
                        if let Some(x_index) = x_index {
                            if let Some(x) = parse_number(cell(row, x_index), delimiter) {
                                points.push(PointInput { x, y });
                            }
                        }
                    }
                }
                let name = headers[index].trim().to_string();
                if points.len() > 1 {
                    series.push(SeriesInput {
                        name: name.clone(),
                        points,
                    });
                }
                groups.push(GroupInput { name, values });
            }
            Ok((groups, series, None))
        }
        Mode::Paired => {
            let a_column = args.a.as_ref().ok_or("--a is required in paired mode")?;
            let b_column = args.b.as_ref().ok_or("--b is required in paired mode")?;
            let a_index = resolve(a_column, &headers)?;
            let b_index = resolve(b_column, &headers)?;
            let mut a = Vec::new();
            let mut b = Vec::new();
            for row in rows {
                if let (Some(left), Some(right)) = (
                    parse_number(cell(row, a_index), delimiter),
                    parse_number(cell(row, b_index), delimiter),
                ) {
                    a.push(left);
                    b.push(right);
                }
            }
            let paired = PairedInput {
                a_name: headers[a_index].trim().to_string(),
                a,
                b_name: headers[b_index].trim().to_string(),
                b,
            };
            Ok((Vec::new(), Vec::new(), Some(paired)))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args() -> Args {
        Args::default()
    }

    #[test]
    fn detects_the_delimiter_from_the_header() {
        assert_eq!(detect_delimiter("a,b\n1,2\n"), ',');
        assert_eq!(detect_delimiter("a\tb\n1\t2\n"), '\t');
        assert_eq!(detect_delimiter("a;b\n1;2\n"), ';');
    }

    #[test]
    fn parses_quotes_crlf_and_missing_tails() {
        let records = parse_records("a,b\r\n\"x, y\",\"say \"\"hi\"\"\"\r\n1\r\n", ',');
        assert_eq!(records[1], vec!["x, y".to_string(), "say \"hi\"".to_string()]);
        assert_eq!(records[2], vec!["1".to_string()]);
    }

    #[test]
    fn parses_numbers_with_commas_only_outside_comma_files() {
        assert_eq!(parse_number("3,5", ';'), Some(3.5));
        assert_eq!(parse_number("3,5", ','), None);
        assert_eq!(parse_number(" n/a ", ','), None);
        assert_eq!(parse_number("inf", ','), None);
    }

    #[test]
    fn groups_long_tables_in_first_seen_order() {
        let records = parse_records("group,value\nb,1\na,2\nb,3\n,4\n", ',');
        let (groups, series, paired) = build_inputs(
            &records,
            ',',
            &Args {
                values: vec!["value".into()],
                group: Some("group".into()),
                ..args()
            },
        )
        .expect("groups");
        assert!(series.is_empty());
        assert!(paired.is_none());
        assert_eq!(groups[0].name, "b");
        assert_eq!(groups[0].values, vec![1.0, 3.0]);
        assert_eq!(groups[1].name, "a");
        assert_eq!(groups[2].name, "(ungrouped)");
    }

    #[test]
    fn builds_series_when_an_x_column_is_named() {
        let records = parse_records("group,x,y\na,1,2\na,2,4\nb,1,3\nb,2,6\n", ',');
        let (_, series, _) = build_inputs(
            &records,
            ',',
            &Args {
                values: vec!["y".into()],
                group: Some("group".into()),
                x: Some("x".into()),
                ..args()
            },
        )
        .expect("series");
        assert_eq!(series.len(), 2);
        assert_eq!(series[0].points[1].y, 4.0);
    }

    #[test]
    fn paired_mode_drops_rows_missing_either_side() {
        let records = parse_records("before,after\n1,2\n3,\n,4\n5,6\n", ',');
        let (_, _, paired) = build_inputs(
            &records,
            ',',
            &Args {
                mode: Mode::Paired,
                a: Some("before".into()),
                b: Some("after".into()),
                ..args()
            },
        )
        .expect("paired");
        let paired = paired.expect("paired input");
        assert_eq!(paired.a, vec![1.0, 5.0]);
        assert_eq!(paired.b, vec![2.0, 6.0]);
    }
}
