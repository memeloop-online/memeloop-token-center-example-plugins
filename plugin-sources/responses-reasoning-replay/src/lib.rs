//! Normalize replayed Responses reasoning items at the MTC request boundary.
//!
//! Some Responses-compatible providers return readable reasoning in
//! `reasoning.content`, while the official Responses replay schema allows an
//! empty content array only. This guest preserves readable `reasoning_text` as
//! `summary_text` when the item has no summary, then removes `content`.

wit_bindgen::generate!({ path: "../../../wit/token-center.wit", world: "plugin" });

use memeloop::token_center::types::{Decision, Metering, RequestContext};
use serde_json::Value;

fn summary_is_empty(item: &serde_json::Map<String, Value>) -> bool {
    match item.get("summary") {
        None | Some(Value::Null) => true,
        Some(Value::Array(summary)) => summary.is_empty(),
        Some(_) => false,
    }
}

fn promoted_summary(content: &Value) -> Vec<Value> {
    let Some(parts) = content.as_array() else {
        return Vec::new();
    };
    parts
        .iter()
        .filter_map(|part| {
            let part = part.as_object()?;
            let kind = part.get("type").and_then(Value::as_str)?;
            if !matches!(kind, "reasoning_text" | "text") {
                return None;
            }
            let text = part.get("text").and_then(Value::as_str)?;
            if text.trim().is_empty() {
                return None;
            }
            Some(serde_json::json!({
                "type": "summary_text",
                "text": text,
            }))
        })
        .collect()
}

/// Rewrite only the Responses `input` history accepted by Codex clients.
///
/// The host exposes both Chat Completions and Responses as protocol `openai`,
/// so the payload shape is part of the protocol boundary. A Chat request has
/// `messages` rather than `input` and remains untouched.
fn normalize_responses_input(request: &mut Value) -> bool {
    let Some(input) = request.get_mut("input").and_then(Value::as_array_mut) else {
        return false;
    };

    let mut changed = false;
    for item in input {
        let Some(item) = item.as_object_mut() else {
            continue;
        };
        if item.get("type").and_then(Value::as_str) != Some("reasoning") {
            continue;
        }
        let Some(content) = item.get("content") else {
            continue;
        };
        let Some(parts) = content.as_array() else {
            continue;
        };
        if parts.is_empty() {
            continue;
        }

        let summary = summary_is_empty(item)
            .then(|| promoted_summary(content))
            .unwrap_or_default();
        item.remove("content");
        if !summary.is_empty() {
            item.insert("summary".into(), Value::Array(summary));
        }
        changed = true;
    }
    changed
}

fn decide(protocol: &str, request_json: &str) -> Result<Decision, String> {
    let mut request: Value =
        serde_json::from_str(request_json).map_err(|_| "invalid request JSON".to_owned())?;
    let changed = protocol == "openai" && normalize_responses_input(&mut request);
    let request_json = changed
        .then(|| {
            serde_json::to_string(&request).map_err(|_| "request serialization failed".to_owned())
        })
        .transpose()?;

    Ok(Decision {
        allow: true,
        reason: None,
        model: None,
        upstream_account_id: None,
        request_json,
    })
}

struct ResponsesReasoningReplay;

impl exports::memeloop::token_center::traffic_policy::Guest for ResponsesReasoningReplay {
    fn post_auth(context: RequestContext, request_json: String) -> Result<Decision, String> {
        decide(&context.protocol, &request_json)
    }
}

// WIT 0.2's existing world requires these exports. The manifest declares no
// provider, so the host never calls them; fail explicitly if invoked directly.
impl exports::memeloop::token_center::upstream_provider::Guest for ResponsesReasoningReplay {
    fn list_models(_: String) -> Result<String, String> {
        Err("not a provider".into())
    }
    fn quote(_: RequestContext, _: String) -> Result<Metering, String> {
        Err("not a provider".into())
    }
    fn prepare(_: RequestContext, _: String, _: String) -> Result<String, String> {
        Err("not a provider".into())
    }
    fn normalize(_: RequestContext, _: String) -> Result<String, String> {
        Err("not a provider".into())
    }
}

// Component ABI symbols are valid Wasm exports, not native ELF symbol names.
// Keep native algorithm tests linkable while exporting the actual component.
#[cfg(target_arch = "wasm32")]
export!(ResponsesReasoningReplay);

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn moves_readable_reasoning_into_an_empty_summary_and_removes_content() {
        let mut request = json!({
            "model": "gpt-test",
            "input": [
                {"type": "message", "role": "user", "content": "continue"},
                {
                    "type": "reasoning",
                    "id": "rs_test",
                    "summary": [],
                    "content": [
                        {"type": "reasoning_text", "text": "first detail"},
                        {"type": "text", "text": "second detail"}
                    ],
                    "encrypted_content": "opaque"
                },
                {
                    "type": "reasoning",
                    "summary": [{"type": "summary_text", "text": "existing"}],
                    "content": [{"type": "reasoning_text", "text": "do not duplicate"}]
                }
            ]
        });

        assert!(normalize_responses_input(&mut request));
        let first = &request["input"][1];
        assert!(first.get("content").is_none());
        assert_eq!(
            first["summary"],
            json!([
                {"type": "summary_text", "text": "first detail"},
                {"type": "summary_text", "text": "second detail"}
            ])
        );
        assert_eq!(first["encrypted_content"], "opaque");

        let second = &request["input"][2];
        assert!(second.get("content").is_none());
        assert_eq!(
            second["summary"],
            json!([{"type": "summary_text", "text": "existing"}])
        );
    }

    #[test]
    fn changes_nothing_outside_openai_responses_reasoning_history() {
        for (protocol, request) in [
            ("openai", json!({"input": "plain"})),
            (
                "openai",
                json!({"messages":[{"role":"assistant","reasoning_content":"done"}]}),
            ),
            (
                "openai",
                json!({"input":[{"type":"reasoning","content":[]}]}),
            ),
            (
                "anthropic",
                json!({"input":[{"type":"reasoning","content":[{"type":"text","text":"x"}]}]}),
            ),
        ] {
            let decision = decide(protocol, &request.to_string()).unwrap();
            assert!(decision.allow);
            assert!(decision.request_json.is_none());
        }
    }

    #[test]
    fn returns_the_rewritten_wire_request_for_codex_replay() {
        let mut input = (0..9)
            .map(|index| {
                json!({
                    "type": "message",
                    "role": if index % 2 == 0 { "user" } else { "assistant" },
                    "content": [{"type":"input_text","text":format!("message {index}")}]
                })
            })
            .collect::<Vec<_>>();
        input.push(json!({
            "type": "reasoning",
            "summary": [],
            "content": [{"type":"reasoning_text","text":"synthetic"}]
        }));
        let request = json!({
            "model": "gpt-test",
            "input": input
        });

        let decision = decide("openai", &request.to_string()).unwrap();
        let rewritten: Value = serde_json::from_str(&decision.request_json.unwrap()).unwrap();
        assert_eq!(rewritten["input"].as_array().unwrap().len(), 10);
        assert_eq!(
            rewritten["input"][9]["summary"],
            json!([{"type": "summary_text", "text": "synthetic"}])
        );
        assert!(rewritten["input"][9].get("content").is_none());
        assert_eq!(
            rewritten["input"].as_array().unwrap()[..9],
            request["input"].as_array().unwrap()[..9]
        );
    }
}
