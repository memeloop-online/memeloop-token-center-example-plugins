use super::{bounded, date, fraction, nullable_text, object::Object, samples, text};
use serde::{Deserialize, Deserializer, de::{self, IgnoredAny, MapAccess, SeqAccess, Visitor, value::MapAccessDeserializer}};
use serde_json::{Value, json};
use std::fmt;

pub const MAX_CONFIGURATIONS: usize = 128;

fn key(model: &str, effort: &str, config: &str, harness: &str) -> String {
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
struct Payload {
    #[serde(default)]
    generated_at: Value,
    #[serde(deserialize_with = "bounded_rows")]
    rows: Vec<Projected>,
}

// Do not ask serde to allocate a Vec for the entire input. SeqAccess calls
// Reject only if another element exists, before reading any of its contents.
fn bounded_rows<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<Projected>, D::Error> {
    struct Reject;
    impl<'de> Deserialize<'de> for Reject {
        fn deserialize<D: Deserializer<'de>>(_: D) -> Result<Self, D::Error> {
            Err(de::Error::custom("too many DeepSWE configurations"))
        }
    }
    struct Rows;
    impl<'de> Visitor<'de> for Rows {
        type Value = Vec<Projected>;
        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("a bounded DeepSWE configuration array")
        }
        fn visit_seq<A: SeqAccess<'de>>(self, mut input: A) -> Result<Self::Value, A::Error> {
            let mut rows = Vec::new();
            while rows.len() < MAX_CONFIGURATIONS {
                let Some(Row(row)) = input.next_element()? else { return Ok(rows); };
                rows.push(row);
            }
            input.next_element::<Reject>()?;
            Ok(rows)
        }
    }
    d.deserialize_seq(Rows)
}

// Non-object entries count towards the limit and yield no score. Handle
// them in the same pass: a bad row must never trigger a whole-body retry.
struct Row(Projected);
impl<'de> Deserialize<'de> for Row {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Entry;
        impl<'de> Visitor<'de> for Entry {
            type Value = Row;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { f.write_str("a DeepSWE entry") }
            fn visit_map<M: MapAccess<'de>>(self, input: M) -> Result<Row, M::Error> {
                Projected::deserialize(MapAccessDeserializer::new(input)).map(Row)
            }
            fn visit_unit<E: de::Error>(self) -> Result<Row, E> { Ok(Row(Projected::default())) }
            fn visit_str<E: de::Error>(self, _: &str) -> Result<Row, E> { self.visit_unit() }
            fn visit_bool<E: de::Error>(self, _: bool) -> Result<Row, E> { self.visit_unit() }
            fn visit_i64<E: de::Error>(self, _: i64) -> Result<Row, E> { self.visit_unit() }
            fn visit_u64<E: de::Error>(self, _: u64) -> Result<Row, E> { self.visit_unit() }
            fn visit_f64<E: de::Error>(self, _: f64) -> Result<Row, E> { self.visit_unit() }
            fn visit_seq<A: SeqAccess<'de>>(self, mut input: A) -> Result<Row, A::Error> {
                while input.next_element::<IgnoredAny>()?.is_some() {}
                self.visit_unit()
            }
        }
        d.deserialize_any(Entry)
    }
}

// Fixed slots avoid allocating and looking up a map of source field names
// per configuration. Retain original scalar types and skip unused arrays.
#[derive(Default, Deserialize)]
#[serde(default)]
struct Projected {
    model: Value, reasoning_effort: Value, pass_rate: Value, config: Value, harness: Value,
    provider: Value, cost_basis: Value, pass_at_4: Value, mean_cost_usd: Value,
    mean_output_tokens: Value, mean_agent_steps: Value, n_attempted: Value,
}

pub fn rows(bytes: &[u8]) -> Result<(Option<String>, Vec<Value>), String> {
    let Object(body): Object<Payload> = serde_json::from_slice(bytes)
        .map_err(|error| if error.is_data() { "invalid_payload" } else { "invalid_json" })?;
    let mut ranked = Vec::with_capacity(body.rows.len());
    for item in &body.rows {
        let model = text(&item.model);
        if model.is_empty() { continue; }
        let Some(rate) = fraction(&item.pass_rate) else { continue; };
        let mut effort = text(&item.reasoning_effort);
        if effort.is_empty() { effort = "unspecified".into(); }
        let config = text(&item.config);
        let harness = text(&item.harness);
        let id = key(&model, &effort, &config, &harness);
        ranked.push((rate,id,item,model,effort,config,harness));
    }
    if !body.rows.is_empty() && ranked.is_empty() { return Err("invalid_payload".into()); }
    ranked.sort_by(|a,b| b.0.partial_cmp(&a.0).unwrap().then_with(|| a.1.cmp(&b.1)));
    let rows = ranked.into_iter().map(|(rate,id,item,model,effort,config,harness)| {
        json!({"key":id,"model":model,"effort":effort,"passRate":rate,
            "harness":(!harness.is_empty()).then_some(harness),"config":(!config.is_empty()).then_some(config),
            "provider":nullable_text(&item.provider),"costBasis":nullable_text(&item.cost_basis),
            "passAt4":fraction(&item.pass_at_4),"averageCostUsd":bounded(&item.mean_cost_usd,1e6),
            "outputTokens":bounded(&item.mean_output_tokens,f64::MAX),
            "agentSteps":bounded(&item.mean_agent_steps,f64::MAX),"samples":samples(&item.n_attempted)})
    }).collect();
    Ok((date(&body.generated_at), rows))
}
