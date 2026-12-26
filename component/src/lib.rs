use base64::{Engine as _, engine::general_purpose::STANDARD};
use chrono::{DateTime, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
wit_bindgen::generate!({ path: "../wit", world: "service-data-plugin" });
mod frontier;
mod object;
mod radar;
struct Collector;
export!(Collector);

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Source {
    source: String, label: String, page_url: String, endpoint: String,
    robots_url: String, data_path: String, max_observation_age_seconds: u64, normalizer: String,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Config { sources: Vec<Source> }
fn config(input: &str) -> Result<(Config, &'static str), String> {
    let value: Value = serde_json::from_str(input).map_err(|_| "invalid_config")?;
    let approved: Value = serde_json::from_str(include_str!("../sources.json")).unwrap();
    let all = approved["sources"].as_array().unwrap();
    let configured = value["sources"].as_array().ok_or("invalid_config")?;
    let collector = if configured == &all[..3] { "health-three-source-v1" }
        else if configured == &all[3..] { "frontierphysics-v1" }
        else { return Err("unapproved_source_config".into()); };
    Ok((serde_json::from_value(value).map_err(|_| "invalid_config")?, collector))
}
fn date(value: &Value) -> Option<String> {
    DateTime::parse_from_rfc3339(value.as_str()?).ok().map(|v| v.with_timezone(&chrono::Utc).to_rfc3339_opts(SecondsFormat::Millis, true))
}
fn text(value: &Value) -> String {
    clean_text(value.as_str())
}
fn clean_text(value: Option<&str>) -> String {
    let raw = value.unwrap_or("");
    if raw.len() <= 160 && raw.is_ascii() && !raw.bytes().any(|b| b.is_ascii_control()) {
        return raw.trim().to_owned();
    }
    let mut cleaned: String = raw.chars().map(|c| if c.is_control() { ' ' } else { c }).take(160).collect();
    if cleaned.trim().len() == cleaned.len() { return cleaned; }
    cleaned.truncate(cleaned.trim_end().len());
    cleaned.drain(..cleaned.len()-cleaned.trim_start().len());
    cleaned
}
fn samples(value: &Value) -> Value { value.as_f64().filter(|v| v.is_finite() && *v >= 0.0).map_or(Value::Null, |v| json!(v.min(1e9).floor() as u64)) }
fn fraction(value: &Value) -> Option<f64> {
    let v = value.as_f64()?;
    let v = if v > 1.0 { v / 100.0 } else { v };
    (0.0..=1.0).contains(&v).then_some(v)
}
fn bounded(value: &Value, max: f64) -> Value {
    value.as_f64().filter(|v| *v >= 0.0 && *v <= max).map_or(Value::Null, |v| json!(v))
}
mod aixhan;
mod deepswe;

fn json_rows(source: &Source, body: &[u8]) -> Result<(Option<String>, Vec<Value>), String> {
    if source.normalizer == "codexradar_four_v1" { return radar::rows(body); }
    if source.normalizer == "deepswe_v1" {
        match serde_json::from_slice(body) {
            Ok(object::Object(data)) => return deepswe::rows(source, data),
            Err(error) if !error.is_data() => return Err("invalid_json".into()),
            Err(_) => {} // Keep the tolerant path for malformed individual rows.
        }
    }
    if source.normalizer == "aixhan_v1" {
        // The typed fast path ignores fields outside the projection. If an
        // individual field changes type, preserve the tolerant legacy parsing.
        match serde_json::from_slice(body) {
            Ok(object::Object(data)) => return aixhan::rows(data),
            Err(error) if !error.is_data() => return Err("invalid_json".into()),
            Err(_) => {}
        }
    }
    let body: Value = serde_json::from_slice(body).map_err(|_| "invalid_json")?;
    rows(source, &body)
}

fn rows(source: &Source, body: &Value) -> Result<(Option<String>, Vec<Value>), String> {
    let (key, updated) = match source.normalizer.as_str() {
        "deepswe_v1" => ("rows", date(&body["generated_at"])),
        "aixhan_v1" => ("providerTimelines", None),
        _ => return Err("invalid_normalizer".into()),
    };
    let input = body[key].as_array().ok_or("invalid_payload")?;
    let mut result = Vec::new();
    let mut ranked = Vec::new();
    for item in input {
        if source.normalizer == "aixhan_v1" {
            if !item.is_object() { continue; }
            let mut newest: Option<(Option<String>, &Value)> = None;
            let mut history: Vec<(String, &Value)> = Vec::with_capacity(6);
            let mut date_cache = std::collections::BTreeMap::<&str, Option<String>>::new();
            for value in item.get("latest").filter(|v| v.is_object()).into_iter()
                .chain(item["items"].as_array().into_iter().flatten().filter(|v| v.is_object())) {
                let checked = value["checkedAt"].as_str().and_then(|raw|
                    date_cache.entry(raw).or_insert_with(|| date(&value["checkedAt"])).as_deref());
                if let Some(at) = checked {
                    if !history.iter().any(|(seen,_)| seen == at) {
                        let position = history.iter().position(|(seen,_)| seen.as_str() < at).unwrap_or(history.len());
                        if position < 6 {
                            history.insert(position, (at.to_owned(),value));
                            history.truncate(6);
                        }
                    }
                }
                // Prefer the declared latest observation on timestamp ties, like the TS adapter.
                if newest.as_ref().is_none_or(|(best,_)| checked > best.as_deref()) {
                    newest = Some((checked.map(str::to_owned),value));
                }
            }
            let Some((_,latest)) = newest else { continue; };
            let mut name = text(&latest["name"]);
            if name.is_empty() { name = text(&item["name"]); }
            let status = text(&latest["status"]).to_lowercase();
            if name.is_empty() || status.is_empty() { continue; }
            let status = match status.as_str() { "operational" | "degraded" | "error" => status.as_str(), _ => "unknown" };
            let id = text(&latest["id"]);
            let mut row = json!({"key": if id.is_empty() { &name } else { &id }, "name": name,
                "model": nullable_text(&latest["model"]), "providerType": nullable_text(&latest["type"]),
                "status": status, "latencyMs": bounded(&latest["latencyMs"], 86400000.0),
                "pingLatencyMs": bounded(&latest["pingLatencyMs"], 86400000.0),
                "checkedAt": date(&latest["checkedAt"]), "message": nullable_text(&latest["message"])});
            // The bounded history is newest first; equal timestamps retain latest/first.
            for (index,(at,observation)) in history.iter().take(6).enumerate() {
                row[format!("sample{index}At")] = json!(at);
                let status = text(&observation["status"]).to_lowercase();
                row[format!("sample{index}Status")] = json!(match status.as_str() {
                    "operational" | "degraded" | "error" => status.as_str(), _ => "unknown" });
                row[format!("sample{index}LatencyMs")] = bounded(&observation["latencyMs"],86400000.0);
            }
            result.push(row);
        } else {
            let model = text(&item["model"]);
            let mut effort = text(&item["reasoning_effort"]);
            if effort.is_empty() { effort = "unspecified".into(); }
            if model.is_empty() { continue; }
            let Some(rate) = fraction(&item["pass_rate"]) else { continue; };
            let config = text(&item["config"]);
            let harness = text(&item["harness"]);
            let id: String = if !config.is_empty() { config.clone() } else {
                let mut key = format!("{model}:{effort}");
                if !harness.is_empty() { key.push(':'); key.push_str(&harness); }
                key.chars().take(180).collect()
            };
            ranked.push((rate,id,item,model,effort,config,harness));
        }
    }
    // Stable ties preserve input order. Build the thirteen output fields only
    // for the retained rows; the remaining candidates need only their rank.
    ranked.sort_by(|a,b| b.0.partial_cmp(&a.0).unwrap().then_with(|| a.1.cmp(&b.1)));
    for (rate,id,item,model,effort,config,harness) in ranked.into_iter().take(24) {
        result.push(json!({"key":id,"model":model,"effort":effort,"passRate":rate,
            "harness":(!harness.is_empty()).then_some(harness),"config":(!config.is_empty()).then_some(config),
            "provider":nullable_text(&item["provider"]),"costBasis":nullable_text(&item["cost_basis"]),
            "passAt4":fraction(&item["pass_at_4"]),"averageCostUsd":bounded(&item["mean_cost_usd"],1e6),
            "outputTokens":bounded(&item["mean_output_tokens"],f64::MAX),
            "agentSteps":bounded(&item["mean_agent_steps"],f64::MAX),"samples":samples(&item["n_attempted"])}));
    }
    if !input.is_empty() && result.is_empty() { return Err("invalid_payload".into()); }
    if source.normalizer == "aixhan_v1" {
        fn rank(v: &Value) -> usize { match v["status"].as_str() { Some("error")=>0,Some("degraded")=>1,Some("unknown")=>2,_=>3 } }
        result.sort_by(|a,b| rank(a).cmp(&rank(b)).then_with(|| a["key"].as_str().cmp(&b["key"].as_str())));
    }
    let updated = if source.normalizer == "aixhan_v1" { result.iter().filter_map(|v| v["checkedAt"].as_str()).max().map(str::to_owned) } else { updated };
    result.truncate(24);
    Ok((updated, result))
}
fn nullable_text(value: &Value) -> Value { let v = text(value); if v.is_empty() { Value::Null } else { json!(v) } }
fn robots_allowed(body: &str, path: &str) -> bool {
    let mut active = false;
    let mut directives = false;
    let mut best: Option<(usize,bool)> = None;
    for line in body.lines().take(2000) {
        let line = line.split('#').next().unwrap_or("").trim();
        if line.is_empty() { continue; }
        let Some((name,value)) = line.split_once(':') else { continue; };
        let name = name.trim().to_ascii_lowercase();
        let value = value.trim();
        if name == "user-agent" {
            if directives { active = false; directives = false; }
            active |= value == "*";
        } else {
            directives = true;
            if !active || (name != "allow" && name != "disallow") { continue; }
            if !value.is_empty() && path.starts_with(value) {
                let allowed = name == "allow";
                if best.is_none_or(|(len,yes)| value.len() > len || (value.len() == len && allowed && !yes)) { best = Some((value.len(),allowed)); }
            }
        }
    }
    best.is_none_or(|(_,yes)| yes)
}
// Borrow the potentially large base64 body rather than copying it into a JSON Value.
#[derive(Deserialize)]
struct HttpEnvelope<'a> {
    status: u64,
    headers: Value,
    #[serde(borrow)]
    body_base64: Option<&'a str>,
}
// Only exact, static host errors cross the source boundary as finite codes.
// Request failures share one code for connection errors and timeouts.
fn host_failure(error: String) -> &'static str {
    match error.as_str() {
        "plugin HTTP destination is unavailable or unsafe" => "network_destination",
        "plugin HTTP request failed" => "network_request",
        "plugin HTTP response read failed" => "network_response_read",
        "plugin HTTP response exceeds its configured body limit" => "body_limit",
        "plugin execution deadline exceeded" => "network_deadline",
        _ => "network",
    }
}
fn request(url: &str, robots: bool, html: bool, attempts: &mut u32) -> Result<(Vec<u8>, Option<String>), String> {
    let headers = json!({"accept":if robots {"text/plain"} else if html {"text/html"} else {"application/json"},
        "user-agent":concat!("mtc-health-intelligence/", env!("CARGO_PKG_VERSION"), " (public-readonly)")}).to_string();
    if robots {
        // Metadata-only preflight avoids downloading HTML app shells as robots text.
        // Unsupported HEAD falls back to the same bounded GET rules below.
        *attempts += 1;
        let bytes = memeloop::token_center::host::http_request("HEAD",url,&headers,&[]).map_err(host_failure)?;
        let envelope: HttpEnvelope = serde_json::from_slice(&bytes).map_err(|_| "invalid_http_envelope")?;
        match envelope.status {
            404 | 410 => return Ok((vec![],None)),
            405 | 501 => {},
            200..=299 => {
                if envelope.headers["content-type"].as_str().unwrap_or("").to_lowercase().contains("text/html") {
                    return Ok((vec![],None));
                }
            },
            _ => return Err("http_status".into()),
        }
    }
    *attempts += 1;
    let bytes = memeloop::token_center::host::http_request("GET",url,&headers,&[]).map_err(host_failure)?;
    let envelope: HttpEnvelope = serde_json::from_slice(&bytes).map_err(|_| "invalid_http_envelope")?;
    let status = envelope.status;
    if robots && (status == 404 || status == 410) { return Ok((vec![],None)); }
    if !(200..300).contains(&status) { return Err("http_status".into()); }
    let content_type = envelope.headers["content-type"].as_str().unwrap_or("").to_lowercase();
    if html {
        if content_type.split(';').next().map(str::trim) != Some("text/html") { return Err("content_type".into()); }
    } else if content_type.contains("text/html") {
        if robots { return Ok((vec![],None)); }
        return Err("content_type".into());
    }
    let body = STANDARD.decode(envelope.body_base64.ok_or("invalid_http_envelope")?).map_err(|_| "invalid_http_envelope")?;
    if body.len() > if robots {65536} else {1048576} { return Err("body_limit".into()); }
    let fetched = envelope.headers["date"].as_str().and_then(|v| DateTime::parse_from_rfc2822(v).ok()).map(|v| v.with_timezone(&chrono::Utc).to_rfc3339_opts(SecondsFormat::Millis,true));
    Ok((body,fetched))
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CompactSource {
    source: String,
    fetched_at: Option<String>,
    source_updated_at: Option<String>,
    rows: Vec<Value>,
    error: Option<String>,
    attempts: u32,
}
// collect and normalize run on one fresh component instance. Reuse only
// exact compact bytes, once, never raw HTTP bodies. Independent calls and
// any changed input still deserialize normally. Both paths validate rows.
struct Handoff { bytes: String, sources: Vec<CompactSource> }
thread_local! {
    static HANDOFF: std::cell::Cell<Option<Handoff>> = const { std::cell::Cell::new(None) };
}
const SOURCE_ERRORS: &[&str] = &["network", "network_destination", "network_request",
    "network_response_read", "network_deadline", "invalid_http_envelope", "http_status", "body_limit",
    "content_type", "robots_unavailable", "robots_denied", "missing_source_date", "invalid_json", "invalid_payload"];
// Rebuild only the bounded canonical rows through the same normalizers. Equality
// rejects extra fields, altered keys, out-of-range numbers and unsorted rows.
fn valid_compact_rows(source: &Source, value: &mut CompactSource) -> bool {
    if source.normalizer == "frontierphysics_v1" {
        return frontier::valid(&mut value.rows, value.source_updated_at.as_deref());
    }
    if source.normalizer == "codexradar_four_v1" {
        return radar::valid(&value.rows, value.source_updated_at.as_deref());
    }
    if value.rows.len() > 24 { return false; }
    let input: Vec<Value> = value.rows.iter().map(|r| match source.normalizer.as_str() {
        "deepswe_v1" => json!({"model":r["model"],"reasoning_effort":r["effort"],"pass_rate":r["passRate"],
            "pass_at_4":r["passAt4"],"mean_cost_usd":r["averageCostUsd"],"mean_output_tokens":r["outputTokens"],
            "mean_agent_steps":r["agentSteps"],"n_attempted":r["samples"],
            "harness":r["harness"],"config":r["config"],"provider":r["provider"],"cost_basis":r["costBasis"]}),
        _ => {
            let history: Vec<Value> = (0..6).filter_map(|index| {
                r.get(format!("sample{index}At")).map(|at| json!({"checkedAt":at,
                    "status":r[format!("sample{index}Status")], "latencyMs":r[format!("sample{index}LatencyMs")]}))
            }).collect();
            json!({"items":history,"latest":{"id":r["key"],"name":r["name"],"model":r["model"],"type":r["providerType"],
            "status":r["status"],"latencyMs":r["latencyMs"],"pingLatencyMs":r["pingLatencyMs"],
            "checkedAt":r["checkedAt"],"message":r["message"]}})
        },
    }).collect();
    let key = match source.normalizer.as_str() { "deepswe_v1" => "rows", _ => "providerTimelines" };
    let mut body = json!({});
    body[key] = Value::Array(input);
    // sourceUpdatedAt covers all original observations, including rows removed
    // by the 24-row ranking cap; its canonical date is validated separately.
    rows(source, &body).is_ok_and(|(_, rows)| rows == value.rows)
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PublicSource<'a> {
    id: &'a str, label: &'a str, page_url: &'a str, endpoint: &'a str, status: &'a str,
    fetched_at: String, source_updated_at: Option<String>, max_observation_age_seconds: u64,
    attempts: u32, error: Option<String>, rows: Vec<Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PublicSnapshot<'a> {
    schema_version: u8, generated_at: String, sources: Vec<PublicSource<'a>>,
}

impl exports::memeloop::token_center::service_data_v1::Guest for Collector {
    fn collect(id: String, input: String) -> Result<String,String> {
        HANDOFF.set(None);
        let (config, collector) = config(&input)?;
        if id != collector { return Err("invalid_collector".into()); }
        let mut values = Vec::new();
        let mut successful = 0;
        for source in config.sources {
            let mut attempts = 0;
            let result = (|| -> Result<_, String> {
                let (robots,_) = request(&source.robots_url,true,false,&mut attempts)?;
                if !robots_allowed(std::str::from_utf8(&robots).map_err(|_| "robots_unavailable")?,&source.data_path) { return Err("robots_denied".into()); }
                let html = source.normalizer == "frontierphysics_v1";
                let (body,fetched) = request(&source.endpoint,false,html,&mut attempts)?;
                let fetched = fetched.ok_or("missing_source_date")?;
                let (updated, rows) = if html {
                    frontier::read(std::str::from_utf8(&body).map_err(|_| "invalid_payload")?)?
                } else {
                    json_rows(&source,&body)?
                };
                Ok((fetched,updated,rows))
            })();
            let value = match result {
                Ok((fetched,updated,rows)) => {
                    successful += 1;
                    CompactSource { source:source.source, fetched_at:Some(fetched), source_updated_at:updated, rows, error:None, attempts }
                },
                Err(error) => CompactSource { source:source.source, fetched_at:None, source_updated_at:None,
                    rows:vec![], error:Some(if SOURCE_ERRORS.contains(&error.as_str()) {error} else {"invalid_payload".into()}), attempts },
            };
            values.push(value);
        }
        if successful == 0 { return Err("all_sources_failed".into()); }
        let output = serde_json::to_string(&values).map_err(|_| "component_output")?;
        if output.len() > 1048576 { return Err("body_limit".into()); }
        if output.len() <= 65_536 && id == "health-three-source-v1" {
            HANDOFF.set(Some(Handoff { bytes: output.clone(), sources: values }));
        }
        Ok(output)
    }
    fn normalize(id: String, input: String, collected: String) -> Result<String,String> {
        let handoff = HANDOFF.take();
        if id != "health-snapshot-v1" { return Err("invalid_normalizer".into()); }
        let (config, _) = config(&input)?;
        if collected.len() > 1048576 { return Err("body_limit".into()); }
        let values = match handoff {
            Some(saved) if saved.bytes == collected => saved.sources,
            _ => serde_json::from_str(&collected).map_err(|_| "invalid_payload")?,
        };
        if values.len() != config.sources.len() { return Err("invalid_payload".into()); }
        let mut snapshots = Vec::new();
        let mut generated: Option<String> = None;
        for (source,mut value) in config.sources.iter().zip(values) {
            if value.source != source.source || !(1..=3).contains(&value.attempts) { return Err("invalid_payload".into()); }
            let (status,fetched) = if let Some(error) = &value.error {
                if !SOURCE_ERRORS.contains(&error.as_str()) || value.fetched_at.is_some() || value.source_updated_at.is_some() || !value.rows.is_empty() {
                    return Err("invalid_payload".into());
                }
                ("error", String::new())
            } else {
                let fetched = DateTime::parse_from_rfc3339(value.fetched_at.as_deref().ok_or("invalid_source_date")?)
                    .map_err(|_| "invalid_source_date")?.with_timezone(&chrono::Utc);
                let observed = value.source_updated_at.as_deref().map(DateTime::parse_from_rfc3339)
                    .transpose().map_err(|_| "invalid_payload")?.map(|v| v.with_timezone(&chrono::Utc));
                if observed.map(|v| v.to_rfc3339_opts(SecondsFormat::Millis,true)) != value.source_updated_at || !valid_compact_rows(source,&mut value) {
                    return Err("invalid_payload".into());
                }
                // Match shared/freshness.ts using the response clock: a successful
                // fetch does not refresh an old benchmark observation.
                let mut status = "ok";
                if let Some(observed) = observed {
                    let age = fetched - observed;
                    if age > chrono::Duration::seconds(source.max_observation_age_seconds as i64)
                        || age < -chrono::Duration::minutes(5)
                    {
                        status = "stale";
                    }
                }
                let fetched = fetched.to_rfc3339_opts(SecondsFormat::Millis,true);
                if generated.as_ref().is_none_or(|v| &fetched > v) { generated = Some(fetched.clone()); }
                (status, fetched)
            };
            snapshots.push(PublicSource { id: &source.source, label: &source.label, page_url: &source.page_url,
                endpoint: &source.endpoint, status, fetched_at: fetched, source_updated_at: value.source_updated_at,
                max_observation_age_seconds: source.max_observation_age_seconds, attempts: value.attempts,
                error: value.error, rows: value.rows });

        }
        let generated = generated.ok_or("all_sources_failed")?;
        let output = serde_json::to_string(&PublicSnapshot { schema_version: 1, generated_at: generated, sources: snapshots }).map_err(|_| "component_output")?;
        if output.len() > 1048576 { return Err("body_limit".into()); }
        Ok(output)
    }
}
