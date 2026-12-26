use serde::{Deserialize, Deserializer, de::{IgnoredAny, MapAccess, Visitor}};
use serde_json::{Map, Value};
use std::fmt;

pub const MAX_CONFIGURATIONS: usize = 128;

pub fn key(model: &str, effort: &str, config: &str, harness: &str) -> String {
    if !config.is_empty() { return config.to_owned(); }
    let mut key = format!("{model}:{effort}");
    if !harness.is_empty() { key.push(':'); key.push_str(harness); }
    key.chars().take(180).collect()
}

// Validate both the exact-byte handoff and independent normalize calls without
// constructing a second full leaderboard and sorting it again.
pub fn valid(rows: &[Value]) -> bool {
    if rows.len() > MAX_CONFIGURATIONS { return false; }
    let mut previous: Option<(f64, &str)> = None;
    for row in rows {
        let Some(fields) = row.as_object() else { return false; };
        if fields.len() != 13 { return false; }
        for name in ["model", "effort", "harness", "config", "provider", "costBasis"] {
            match fields.get(name) {
                Some(Value::String(s)) if super::canonical_text(s) => {}
                Some(Value::Null) if name != "model" && name != "effort" => {}
                _ => return false,
            }
        }
        let (Some(id), Some(rate)) = (row["key"].as_str(), row["passRate"].as_f64()) else { return false; };
        let string = |name: &str| row[name].as_str().unwrap_or("");
        let matches_key = match row["config"].as_str() {
            Some(config) => id == config,
            None => id == key(string("model"), string("effort"), "", string("harness")),
        };
        if !matches_key
            || !row["passRate"].is_f64() || !(0.0..=1.0).contains(&rate)
            || previous.is_some_and(|(last, k)| last < rate || (last == rate && k > id))
        { return false; }
        previous = Some((rate, id));
        for (name, max) in [("passAt4", 1.0), ("averageCostUsd", 1e6),
            ("outputTokens", f64::MAX), ("agentSteps", f64::MAX)] {
            let Some(v) = fields.get(name) else { return false; };
            if !v.is_null() && !(v.is_f64() && v.as_f64().is_some_and(|n| (0.0..=max).contains(&n))) {
                return false;
            }
        }
        let Some(samples) = fields.get("samples") else { return false; };
        if !samples.is_null() && !samples.as_u64().is_some_and(|n| n <= 1_000_000_000) { return false; }
    }
    true
}

#[derive(Deserialize)]
pub struct Payload {
    #[serde(default)]
    generated_at: Value,
    rows: Vec<Projected>,
}

struct Projected(Value);

// Do not build a Value tree for confidence intervals, attempt arrays or
// unused cost distributions. Keep the original scalar types for validation.
impl<'de> Deserialize<'de> for Projected {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Fields;
        impl<'de> Visitor<'de> for Fields {
            type Value = Projected;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("DeepSWE row")
            }
            fn visit_map<M: MapAccess<'de>>(self, mut input: M) -> Result<Projected, M::Error> {
                let mut row = Map::new();
                while let Some(key) = input.next_key::<&str>()? {
                    match key {
                        "model" | "reasoning_effort" | "pass_rate" | "config" | "harness"
                        | "provider" | "cost_basis" | "pass_at_4" | "mean_cost_usd"
                        | "mean_output_tokens" | "mean_agent_steps" | "n_attempted" => {
                            row.insert(key.to_owned(), input.next_value()?);
                        }
                        _ => { input.next_value::<IgnoredAny>()?; }
                    }
                }
                Ok(Projected(Value::Object(row)))
            }
        }
        d.deserialize_map(Fields)
    }
}

pub fn rows(source: &super::Source, data: Payload) -> Result<(Option<String>, Vec<Value>), String> {
    let mut body = Value::Object(Map::new());
    body["generated_at"] = data.generated_at;
    body["rows"] = Value::Array(data.rows.into_iter().map(|row| row.0).collect());
    super::rows(source, &body)
}
