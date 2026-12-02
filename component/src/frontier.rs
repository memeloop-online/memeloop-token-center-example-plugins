use chrono::NaiveDate;
use serde_json::{Value, json};
use std::collections::BTreeSet;

pub const ROW_LIMIT: usize = 64;
const INVALID: &str = "invalid_payload";

fn between<'a>(input: &'a str, start: &str, end: &str) -> Result<&'a str, &'static str> {
    input.split_once(start).and_then(|(_, tail)| tail.split_once(end)).map(|(field, _)| field).ok_or(INVALID)
}
fn count(input: &str) -> Result<u64, &'static str> {
    if input.is_empty() || input.len() > 5 || input.starts_with('0') || !input.bytes().all(|b| b.is_ascii_digit()) { return Err(INVALID); }
    input.parse().map_err(|_| INVALID)
}
fn percentage(input: &str) -> Result<f64, &'static str> {
    let (digits, decimal) = input.split_once('.').unwrap_or((input, ""));
    if digits.is_empty() || digits.len() > 3 || !digits.bytes().all(|b| b.is_ascii_digit())
        || (input.contains('.') && (decimal.len() != 1 || !decimal.bytes().all(|b| b.is_ascii_digit()))) { return Err(INVALID); }
    let integral: u16 = digits.parse().map_err(|_| INVALID)?;
    let tenth = u16::from(decimal.as_bytes().first().map_or(0, |b| b - b'0'));
    let ticks = integral * 10 + tenth;
    if ticks > 1000 { return Err(INVALID); }
    Ok(f64::from(ticks) / 1000.0)
}
fn valid_label(label: &str) -> bool {
    !label.is_empty() && label.len() <= 80 && label == label.trim()
        && label.bytes().all(|b| (b' '..=b'~').contains(&b) && b != b'<' && b != b'>')
}
fn label(input: &str) -> Result<String, &'static str> {
    // Decode single source HTML entity layer; replace ampersands last.
    let decoded = input.replace("&quot;", "\"").replace("&#x27;", "'").replace("&#39;", "'").replace("&amp;", "&");
    valid_label(&decoded).then_some(decoded).ok_or(INVALID)
}
fn key(model: &str, harness: &str) -> String {
    serde_json::to_string(&[model, harness]).expect("string serialization is infallible")
}
fn sort(rows: &mut [Value]) {
    rows.sort_by(|a,b| b["passRate"].as_f64().partial_cmp(&a["passRate"].as_f64()).unwrap()
        .then_with(|| a["key"].as_str().cmp(&b["key"].as_str())));
}

pub fn read(input: &str) -> Result<(Option<String>, Vec<Value>), String> {
    let figure = between(input, "data-chart=\"board\" role=\"table\" aria-label=\"Leaderboard: ", "</figure>")?;
    let (expected, remaining) = figure.split_once(" configurations, ").ok_or(INVALID)?;
    let expected = count(expected)? as usize;
    let scheduled_runs = count(remaining.split_once(" runs each, sorted by Overall; pass rates in percent\"").ok_or(INVALID)?.0)?;
    let task_count = count(between(figure, "averaged over the <!-- -->", "<!-- --> tasks")?)?;
    let audit = between(figure, "Audited <!-- -->", "<!-- -->. Overall")?;
    let day = NaiveDate::parse_from_str(audit, "%-d %B %Y").map_err(|_| INVALID)?;
    if day.format("%-d %B %Y").to_string() != audit || expected > ROW_LIMIT || scheduled_runs < task_count { return Err(INVALID.into()); }

    let mut keys = BTreeSet::new();
    let mut rows = Vec::with_capacity(expected);
    for row in figure.split("<div class=\"lb-c\" role=\"row\"").skip(1) {
        let model = label(between(row, "<span class=\"nm\">", "</span>")?)?;
        let harness = label(between(row, "<span class=\"sr-only\">, <!-- -->", "</span>")?)?;
        let score = between(row, "<span class=\"lb-v\" role=\"cell\">", "</span></span>")?;
        let (pass_rate, confidence) = score.split_once("<span class=\"sr-only\"> <!-- -->± <!-- -->").ok_or(INVALID)?;
        let pass_rate = percentage(pass_rate)?;
        let confidence = percentage(confidence)?;
        let row_key = key(&model, &harness);
        if rows.len() >= expected || row_key.len() > 180 || !keys.insert(row_key.clone()) { return Err(INVALID.into()); }
        rows.push(json!({"key":row_key,"model":model,"harness":harness,"passRate":pass_rate,
            "confidenceHalfWidth":confidence,"scheduledRuns":scheduled_runs,"taskCount":task_count}));
    }
    if rows.len() != expected { return Err(INVALID.into()); }
    sort(&mut rows);
    Ok((Some(day.format("%Y-%m-%dT00:00:00.000Z").to_string()), rows))
}

pub fn valid(rows: &mut [Value], updated: Option<&str>) -> bool {
    if rows.is_empty() || rows.len() > ROW_LIMIT || !updated.is_some_and(|day| day.ends_with("T00:00:00.000Z")) { return false; }
    let mut keys = BTreeSet::new();
    let mut reference = None;
    let mut previous: Option<(f64,String)> = None;
    for row in rows {
        let Some(map) = row.as_object_mut().filter(|map| map.len() == 7) else { return false; };
        let Some(model) = map.get("model").and_then(Value::as_str).filter(|s| valid_label(s)) else { return false; };
        let Some(harness) = map.get("harness").and_then(Value::as_str).filter(|s| valid_label(s)) else { return false; };
        let Some(row_key) = map.get("key").and_then(Value::as_str).filter(|s| s.len() <= 180 && *s == key(model, harness)) else { return false; };
        if !keys.insert(row_key.to_owned()) { return false; }
        let number = |field| map.get(field).and_then(Value::as_f64).filter(|v| (0.0..=1.0).contains(v));
        let canonical = |value: f64| {
            let scaled = value * 1000.0;
            let nearest = scaled.round();
            // Compact serde decoding can move one ulp; only published 0.1 pp
            // values are accepted, and wire output is reconstructed from ticks.
            ((scaled - nearest).abs() < 2e-13).then_some(nearest / 1000.0)
        };
        let Some(pass) = number("passRate").and_then(canonical) else { return false; };
        let Some(confidence) = number("confidenceHalfWidth").and_then(canonical) else { return false; };
        let Some(scheduled) = map.get("scheduledRuns").and_then(Value::as_u64).filter(|n| (1..=99999).contains(n)) else { return false; };
        let Some(tasks) = map.get("taskCount").and_then(Value::as_u64).filter(|n| (1..=scheduled).contains(n)) else { return false; };
        if reference.is_some_and(|counts| counts != (scheduled, tasks))
            || previous.as_ref().is_some_and(|(score, key)| *score < pass || (*score == pass && key.as_str() > row_key)) { return false; }
        reference = Some((scheduled, tasks));
        previous = Some((pass, row_key.to_owned()));
        // Updating existing fields does not change the contract or sort order.
        *map.get_mut("passRate").unwrap() = json!(pass);
        *map.get_mut("confidenceHalfWidth").unwrap() = json!(confidence);
    }
    true
}
