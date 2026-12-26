use super::{bounded, date, fraction, nullable_text, object::Object, samples, text};
use serde::Deserialize;
use serde_json::{Value, json};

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
    rows: Vec<Object<Projected>>,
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
    let Object(body): Object<Payload> = match serde_json::from_slice(bytes) {
        Ok(body) => body,
        Err(error) if !error.is_data() => return Err("invalid_json".into()),
        Err(_) => {
            // Preserve the tolerant path for individual non-object rows.
            // They count towards the input bound but cannot produce a score.
            let mut raw: Value = serde_json::from_slice(bytes).map_err(|_| "invalid_json")?;
            for row in raw.get_mut("rows").and_then(Value::as_array_mut).ok_or("invalid_payload")? {
                if !row.is_object() { *row = json!({}); }
            }
            serde_json::from_value(raw).map_err(|_| "invalid_payload")?
        }
    };
    if body.rows.len() > MAX_CONFIGURATIONS { return Err("invalid_payload".into()); }
    let mut ranked = Vec::with_capacity(body.rows.len());
    for Object(item) in &body.rows {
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
