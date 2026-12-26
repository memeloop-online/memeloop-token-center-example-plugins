use serde::{Deserialize, Deserializer, de::{IgnoredAny, MapAccess, Visitor}};
use serde_json::{Map, Value};
use std::fmt;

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
