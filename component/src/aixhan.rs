use crate::object::Object;
use chrono::{DateTime, SecondsFormat, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use std::borrow::Cow;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Payload<'a> {
    #[serde(borrow)]
    provider_timelines: Vec<Object<Timeline<'a>>>,
}

#[derive(Deserialize)]
struct Timeline<'a> {
    #[serde(borrow, default)]
    name: Option<Cow<'a, str>>,
    #[serde(borrow, default)]
    latest: Option<Object<Observation<'a>>>,
    #[serde(borrow, default)]
    items: Vec<Object<Observation<'a>>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Observation<'a> {
    #[serde(borrow, default)]
    id: Option<Cow<'a, str>>,
    #[serde(borrow, default)]
    name: Option<Cow<'a, str>>,
    #[serde(borrow, default)]
    model: Option<Cow<'a, str>>,
    #[serde(rename = "type", borrow, default)]
    provider_type: Option<Cow<'a, str>>,
    #[serde(borrow, default)]
    status: Option<Cow<'a, str>>,
    #[serde(borrow, default)]
    message: Option<Cow<'a, str>>,
    #[serde(borrow, default)]
    checked_at: Option<Cow<'a, str>>,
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

fn parse_date<'a>(value: &'a str, day: &mut Option<(&'a [u8], i64)>) -> Option<DateTime<Utc>> {
    let raw = value.as_bytes();
    let time = clock(raw);
    if let (Some(t), Some((reference, midnight))) = (time, *day)
        && raw[..11] == reference[..11] && raw[19..] == reference[19..]
    {
        return DateTime::from_timestamp_millis(midnight+t);
    }
    let parsed = DateTime::parse_from_rfc3339(value).ok()?.with_timezone(&Utc);
    if let Some(t) = time { *day = Some((raw,parsed.timestamp_millis()-t)); }
    Some(parsed)
}

pub fn rows(body: Payload<'_>) -> Result<(Option<String>, Vec<Value>), String> {
    let mut result = Vec::new();
    let mut updated = None;
    let mut day = None;
    for Object(timeline) in &body.provider_timelines {
        let mut newest = None;
        let mut newest_ms = None;
        let mut history = Vec::with_capacity(7);
        for Object(observation) in timeline.latest.iter().chain(&timeline.items) {
            let parsed = observation.checked_at.as_deref().and_then(|v| parse_date(v,&mut day));
            let ms = parsed.map(|at| at.timestamp_millis());
            if let (Some(ms),Some(at)) = (ms,parsed) {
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
        let checked = at.map(date);
        if checked > updated { updated = checked.clone(); }
        let key = optional(observation.id.as_deref()).unwrap_or_else(|| name.clone());
        let mut row = json!({"key":key,"name":name,"model":optional(observation.model.as_deref()),
            "providerType":optional(observation.provider_type.as_deref()),"status":status(&current.to_lowercase()),
            "latencyMs":latency(observation.latency_ms),"pingLatencyMs":latency(observation.ping_latency_ms),
            "checkedAt":checked,"message":optional(observation.message.as_deref())});
        for (index, (_, at, previous)) in history.into_iter().enumerate() {
            row[format!("sample{index}At")] = if index == 0 { row["checkedAt"].clone() } else { Value::String(date(at)) };
            row[format!("sample{index}Status")] = json!(status(&super::clean_text(previous.status.as_deref()).to_lowercase()));
            row[format!("sample{index}LatencyMs")] = json!(latency(previous.latency_ms));
        }
        result.push(row);
    }
    if !body.provider_timelines.is_empty() && result.is_empty() { return Err("invalid_payload".into()); }
    result.sort_by(|a,b| {
        fn rank(row: &Value) -> u8 { match row["status"].as_str() {
            Some("error") => 0, Some("degraded") => 1, Some("unknown") => 2, _ => 3
        }}
        rank(a).cmp(&rank(b)).then_with(|| a["key"].as_str().cmp(&b["key"].as_str()))
    });
    result.truncate(24);
    Ok((updated, result))
}
