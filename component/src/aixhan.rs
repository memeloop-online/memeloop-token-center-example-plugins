use crate::object::Object;
use chrono::{DateTime, SecondsFormat, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use std::borrow::Cow;

// Serde's borrowed Cow specialization applies to a direct field, not an
// Option<Cow<str>>. Keep the borrow inside the option so the 1,680 historical
// observations do not allocate every string. Escaped JSON still owns its text.
#[derive(Deserialize)]
#[serde(transparent)]
struct Text<'a>(#[serde(borrow)] Cow<'a, str>);

impl std::ops::Deref for Text<'_> {
    type Target = str;
    fn deref(&self) -> &str { &self.0 }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Payload<'a> {
    #[serde(borrow)]
    provider_timelines: Vec<Object<Timeline<'a>>>,
}

#[derive(Deserialize)]
struct Timeline<'a> {
    #[serde(borrow, default)]
    name: Option<Text<'a>>,
    #[serde(borrow, default)]
    latest: Option<Object<Observation<'a>>>,
    #[serde(borrow, default)]
    items: Vec<Object<Observation<'a>>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Observation<'a> {
    #[serde(borrow, default)]
    id: Option<Text<'a>>,
    #[serde(borrow, default)]
    name: Option<Text<'a>>,
    #[serde(borrow, default)]
    model: Option<Text<'a>>,
    #[serde(rename = "type", borrow, default)]
    provider_type: Option<Text<'a>>,
    #[serde(borrow, default)]
    status: Option<Text<'a>>,
    #[serde(borrow, default)]
    message: Option<Text<'a>>,
    #[serde(borrow, default)]
    checked_at: Option<Text<'a>>,
    #[serde(default)]
    latency_ms: Option<f64>,
    #[serde(default)]
    ping_latency_ms: Option<f64>,
}

fn optional(value: Option<&str>) -> Option<String> {
    let text = super::clean_text(value);
    (!text.is_empty()).then_some(text)
}
fn latency(value: Option<f64>) -> Option<f64> {
    value.filter(|v| (0.0..=86_400_000.0).contains(v))
}
fn status(value: &str) -> &str {
    match value { "operational" | "degraded" | "error" => value, _ => "unknown" }
}
pub(super) fn rank(row: &Value) -> u8 {
    match row["status"].as_str() {
        Some("error") => 0, Some("degraded") => 1, Some("unknown") => 2, _ => 3
    }
}
/// Render only retained observations. Compare at the same millisecond precision as the output.
fn date(value: DateTime<Utc>) -> String {
    value.to_rfc3339_opts(SecondsFormat::Millis, true)
}

// Reuse a chrono-validated calendar day and offset across the dashboard.
// Fractions, leap seconds, mixed zones and day boundaries use the full parser.
fn clock(raw: &[u8]) -> Option<i64> {
    if raw.len() != 25 || raw[13] != b':' || raw[16] != b':' { return None; }
    let pair = |i: usize| {
        let a = raw[i].wrapping_sub(b'0');
        let b = raw[i+1].wrapping_sub(b'0');
        if a > 9 || b > 9 { return None; }
        Some(i64::from(a * 10 + b))
    };
    let (h,m,s) = (pair(11)?,pair(14)?,pair(17)?);
    if h >= 24 || m >= 60 || s >= 60 { return None; }
    Some(((h*60+m)*60+s)*1000)
}

fn parse_date<'a>(value: &'a str, day: &mut Option<(&'a [u8], i64)>) -> Option<(i64, Option<DateTime<Utc>>)> {
    let raw = value.as_bytes();
    let time = clock(raw);
    if let (Some(t), Some((reference, midnight))) = (time, *day)
        && raw[..11] == reference[..11] && raw[19..] == reference[19..]
    {
        // Most entries are older than the retained history. Rank these by
        // milliseconds without converting them back into calendar dates.
        return Some((midnight+t, None));
    }
    let parsed = DateTime::parse_from_rfc3339(value).ok()?.with_timezone(&Utc);
    if let Some(t) = time { *day = Some((raw,parsed.timestamp_millis()-t)); }
    Some((parsed.timestamp_millis(), Some(parsed)))
}

pub fn rows(body: Payload<'_>) -> Result<(Option<String>, Vec<Value>), String> {
    let mut result = Vec::new();
    let mut updated = None;
    let mut day = None;
    for Object(timeline) in &body.provider_timelines {
        let mut newest = None;
        let mut newest_ms = None;
        let mut history: Vec<(i64, Option<DateTime<Utc>>, &Observation<'_>)> = Vec::with_capacity(7);
        for Object(observation) in timeline.latest.iter().chain(&timeline.items) {
            let parsed = observation.checked_at.as_deref().and_then(|v| parse_date(v,&mut day));
            let ms = parsed.map(|(ms,_)| ms);
            if let Some((ms,at)) = parsed {
                if history.len() == 6 && history[5].0 >= ms { continue; }
                // Preserve the declared latest/first observation on timestamp ties.
                match history.binary_search_by(|(saved, _, _)| ms.cmp(saved)) {
                    Err(index) if index < 6 => {
                        history.insert(index, (ms, at, observation));
                        history.truncate(6);
                    }
                    _ => {}
                }
            }
            if newest.is_none() || ms > newest_ms {
                newest = Some((parsed, observation));
                newest_ms = ms;
            }
        }
        let Some((at, observation)) = newest else { continue; };
        let name = optional(observation.name.as_deref()).or_else(|| optional(timeline.name.as_deref()));
        let Some(name) = name else { continue; };
        let Some(current) = optional(observation.status.as_deref()) else { continue; };
        // Preserve chrono's representation for the full parser (e.g. leap seconds).
        let render = |(ms, at): (i64, Option<DateTime<Utc>>)| {
            date(at.unwrap_or_else(|| DateTime::from_timestamp_millis(ms).unwrap()))
        };
        let checked = at.map(render);
        if checked > updated { updated = checked.clone(); }
        let key = optional(observation.id.as_deref()).unwrap_or_else(|| name.clone());
        let mut row = json!({"key":key,"name":name,"model":optional(observation.model.as_deref()),
            "providerType":optional(observation.provider_type.as_deref()),"status":status(&current.to_lowercase()),
            "latencyMs":latency(observation.latency_ms),"pingLatencyMs":latency(observation.ping_latency_ms),
            "checkedAt":checked,"message":optional(observation.message.as_deref())});
        for (index, (ms, at, previous)) in history.into_iter().enumerate() {
            row[format!("sample{index}At")] = if index == 0 { row["checkedAt"].clone() } else { Value::String(render((ms, at))) };
            row[format!("sample{index}Status")] = json!(status(&super::clean_text(previous.status.as_deref()).to_lowercase()));
            row[format!("sample{index}LatencyMs")] = json!(latency(previous.latency_ms));
        }
        result.push(row);
    }
    if !body.provider_timelines.is_empty() && result.is_empty() { return Err("invalid_payload".into()); }
    result.sort_by(|a,b| rank(a).cmp(&rank(b)).then_with(|| a["key"].as_str().cmp(&b["key"].as_str())));
    result.truncate(24);
    Ok((updated, result))
}

// Validate the compact representation in place. Reconstructing a second
// dashboard here used to reparse, sort and serialize all six samples per row.
pub(super) fn valid(rows: &[Value]) -> bool {
    if rows.len() > 24 { return false; }
    let mut previous = None;
    for row in rows {
        let Some(fields) = row.as_object() else { return false; };
        for name in ["key", "name", "model", "providerType", "message"] {
            match fields.get(name) {
                Some(Value::String(s)) if super::canonical_text(s) => {}
                Some(Value::Null) if name != "key" && name != "name" => {}
                _ => return false,
            }
        }
        let order = (rank(row), row["key"].as_str());
        if previous.is_some_and(|last| last > order) { return false; }
        previous = Some(order);
        let valid_status = |value: &Value| value.as_str().is_some_and(|s| status(s) == s);
        let valid_latency = |value: &Value| value.is_null() || (value.is_f64() && latency(value.as_f64()).is_some());
        if !valid_status(&row["status"]) || !fields.get("latencyMs").is_some_and(valid_latency)
            || !fields.get("pingLatencyMs").is_some_and(valid_latency) { return false; }
        let Some(checked) = fields.get("checkedAt") else { return false; };
        if checked.is_null() {
            if fields.len() != 9 { return false; }
            continue;
        }
        if row["sample0At"] != *checked || row["sample0Status"] != row["status"]
            || row["sample0LatencyMs"] != row["latencyMs"] { return false; }
        let mut newer = None;
        let mut expected_fields = 9;
        for index in 0..6 {
            let Some(at) = fields.get(&format!("sample{index}At")) else { break; };
            let Some(raw) = at.as_str() else { return false; };
            if newer.is_some_and(|last| last <= raw) || super::date(at).as_deref() != Some(raw)
                || !fields.get(&format!("sample{index}Status")).is_some_and(valid_status)
                || !fields.get(&format!("sample{index}LatencyMs")).is_some_and(valid_latency) { return false; }
            newer = Some(raw);
            expected_fields += 3;
        }
        if fields.len() != expected_fields { return false; }
    }
    true
}
