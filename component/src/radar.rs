use crate::date;
use serde_json::{Value, json};
use std::collections::BTreeSet;

const SCHEMA: &str = "codex-four-task-results/1";
const PROTOCOL: &str = "codex-four-weighted-150-v2";
const MAX_CONFIGURATIONS: usize = 64;
const INVALID: &str = "invalid_payload";

fn token(value: &Value) -> Option<&str> {
    value.as_str().filter(|s| {
        (1..=80).contains(&s.len())
            && s.bytes().all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
    })
}

fn timestamp(value: &Value) -> Option<String> {
    let input = value.as_str()?;
    if !input.is_ascii() || input.len() < 20 || input.as_bytes()[10] != b'T'
        || input.contains('z') || input.as_bytes()[17] > b'5'
    {
        return None;
    }
    let suffix = &input[19..];
    let zone = suffix.find(['Z', '+', '-'])?;
    if zone > 0 && (zone > 10 || !suffix.starts_with('.')
        || zone == 1 || !suffix.as_bytes()[1..zone].iter().all(u8::is_ascii_digit))
    {
        return None;
    }
    date(value).filter(|s| s.len() == 24)
}

fn score(value: &Value) -> Option<f64> {
    value.as_f64().filter(|s| (0.0..=100.0).contains(s))
}

fn count(value: &Value) -> Option<u64> {
    value.as_f64().filter(|n| (1.0..=9_007_199_254_740_991.0).contains(n) && n.fract() == 0.0)
        .map(|n| n as u64)
}

pub fn rows(body: &Value) -> Result<(Option<String>, Vec<Value>), String> {
    let expected = count(&body["expected"]);
    if body["schema"] != SCHEMA || body["protocol"] != PROTOCOL
        || body["publication_status"] != "complete" || body["all_graded"] != true
        || expected.is_none() || count(&body["graded"]) != expected
    {
        return Err(INVALID.into());
    }
    let round = token(&body["round_id"]).ok_or(INVALID)?;
    let started = timestamp(&body["author_test_interval"]["started_at"]).ok_or(INVALID)?;
    let completed = timestamp(&body["author_test_interval"]["completed_at"]).ok_or(INVALID)?;
    let snapshot = timestamp(&body["score_snapshot_at"]).ok_or(INVALID)?;
    let inputs = body["rows"].as_array().ok_or(INVALID)?;
    if inputs.is_empty() || inputs.len() > MAX_CONFIGURATIONS
        || count(&body["configurations"]) != Some(inputs.len() as u64)
        || started > completed || completed > snapshot
    {
        return Err(INVALID.into());
    }
    let mut keys = BTreeSet::new();
    let mut result = Vec::with_capacity(inputs.len());
    for row in inputs {
        let model = token(&row["model"]).ok_or(INVALID)?;
        let effort = token(&row["effort"]).ok_or(INVALID)?;
        let key = format!(r#"["{model}","{effort}"]"#);
        if !keys.insert(key.clone()) {
            return Err(INVALID.into());
        }
        result.push(json!({"key":key, "model":model, "effort":effort,
            "combinedScore":score(&row["combined"]["score"]).ok_or(INVALID)?,
            "pelicanScore":score(&row["pelican"]["score"]).ok_or(INVALID)?,
            "roundId":round, "protocol":PROTOCOL, "authorStartedAt":started,
            "authorCompletedAt":completed, "scoreSnapshotAt":snapshot}));
    }
    result.sort_by(|a, b| b["combinedScore"].as_f64().unwrap()
        .partial_cmp(&a["combinedScore"].as_f64().unwrap()).unwrap()
        .then_with(|| a["key"].as_str().cmp(&b["key"].as_str())));
    Ok((Some(completed), result))
}

pub fn valid(input: &[Value], updated: Option<&str>) -> bool {
    let Some(first) = input.first() else { return false; };
    if input.len() > MAX_CONFIGURATIONS || first["authorCompletedAt"].as_str() != updated {
        return false;
    }
    let projected: Vec<Value> = input.iter().map(|row| json!({
        "model": row["model"], "effort": row["effort"],
        "combined": {"score": row["combinedScore"]}, "pelican": {"score": row["pelicanScore"]},
    })).collect();
    rows(&json!({
        "schema":SCHEMA, "protocol":first["protocol"], "publication_status":"complete", "all_graded":true,
        "expected":input.len(), "graded":input.len(), "configurations":input.len(), "round_id":first["roundId"],
        "author_test_interval":{"started_at":first["authorStartedAt"], "completed_at":first["authorCompletedAt"]},
        "score_snapshot_at":first["scoreSnapshotAt"], "rows":projected,
    })).is_ok_and(|(_, canonical)| canonical.as_slice() == input)
}
