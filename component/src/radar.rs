use crate::date;
use serde::{Deserialize, Deserializer, de::{MapAccess, Visitor, value::MapAccessDeserializer}};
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

// Derived structs also accept positional sequences. Require named fields at
// each object boundary, forwarding the original map without buffering it.
struct Object<T>(T);

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Object<T> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Named<T>(std::marker::PhantomData<T>);
        impl<'de, T: Deserialize<'de>> Visitor<'de> for Named<T> {
            type Value = Object<T>;
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("a Radar object with named fields")
            }
            fn visit_map<M: MapAccess<'de>>(self, map: M) -> Result<Self::Value, M::Error> {
                T::deserialize(MapAccessDeserializer::new(map)).map(Object)
            }
        }
        d.deserialize_map(Named::<T>(std::marker::PhantomData))
    }
}

// Skip per-task results, pricing and provenance while decoding the feed.
// Keep Value for selected scalars so fractional counts and wrong types fail
// the same validation as the public adapter.
#[derive(Deserialize)]
struct Board {
    schema: Value, protocol: Value, publication_status: Value, all_graded: Value,
    expected: Value, graded: Value, configurations: Value, round_id: Value,
    author_test_interval: Object<Interval>, score_snapshot_at: Value, rows: Vec<Object<Row>>,
}
#[derive(Deserialize)]
struct Interval { started_at: Value, completed_at: Value }
#[derive(Deserialize)]
struct Row { model: Value, effort: Value, combined: Object<Score>, pelican: Object<Score> }
#[derive(Deserialize)]
struct Score { score: Value }

pub fn rows(bytes: &[u8]) -> Result<(Option<String>, Vec<Value>), String> {
    let Object(body): Object<Board> = serde_json::from_slice(bytes)
        .map_err(|e| if e.is_data() { INVALID } else { "invalid_json" })?;
    let expected = count(&body.expected);
    if body.schema != SCHEMA || body.protocol != PROTOCOL
        || body.publication_status != "complete" || body.all_graded != true
        || expected.is_none() || count(&body.graded) != expected
    {
        return Err(INVALID.into());
    }
    let round = token(&body.round_id).ok_or(INVALID)?;
    let Object(interval) = body.author_test_interval;
    let started = timestamp(&interval.started_at).ok_or(INVALID)?;
    let completed = timestamp(&interval.completed_at).ok_or(INVALID)?;
    let snapshot = timestamp(&body.score_snapshot_at).ok_or(INVALID)?;
    let inputs = &body.rows;
    if inputs.is_empty() || inputs.len() > MAX_CONFIGURATIONS
        || count(&body.configurations) != Some(inputs.len() as u64)
        || started > completed || completed > snapshot
    {
        return Err(INVALID.into());
    }
    let mut keys = BTreeSet::new();
    let mut result = Vec::with_capacity(inputs.len());
    for Object(row) in inputs {
        let model = token(&row.model).ok_or(INVALID)?;
        let effort = token(&row.effort).ok_or(INVALID)?;
        let key = format!(r#"["{model}","{effort}"]"#);
        if !keys.insert(key.clone()) {
            return Err(INVALID.into());
        }
        result.push(json!({"key":key, "model":model, "effort":effort,
            "combinedScore":score(&row.combined.0.score).ok_or(INVALID)?,
            "pelicanScore":score(&row.pelican.0.score).ok_or(INVALID)?,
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
    if input.len() > MAX_CONFIGURATIONS || first["authorCompletedAt"].as_str() != updated
        || first["protocol"] != PROTOCOL || token(&first["roundId"]).is_none() {
        return false;
    }
    for field in ["authorStartedAt","authorCompletedAt","scoreSnapshotAt"] {
        if timestamp(&first[field]).as_deref() != first[field].as_str() || !first[field].is_string() {
            return false;
        }
    }
    if first["authorStartedAt"].as_str() > updated || updated > first["scoreSnapshotAt"].as_str() {
        return false;
    }
    let mut keys = BTreeSet::new();
    let mut previous: Option<(f64, &str)> = None;
    for row in input {
        let (Some(model), Some(effort), Some(key), Some(points)) = (
            token(&row["model"]), token(&row["effort"]), row["key"].as_str(), score(&row["combinedScore"])
        ) else { return false; };
        if row.as_object().map(|m| m.len()) != Some(10)
            || key != format!(r#"["{model}","{effort}"]"#) || !keys.insert(key)
            || score(&row["pelicanScore"]).is_none()
            || !row["combinedScore"].is_f64() || !row["pelicanScore"].is_f64()
            || previous.is_some_and(|(last, k)| last < points || (last == points && k >= key))
            || ["roundId","protocol","authorStartedAt","authorCompletedAt","scoreSnapshotAt"]
                .iter().any(|&name| row[name] != first[name])
        { return false; }
        previous = Some((points,key));
    }
    true
}
