//! Copied only into the immutable, CI-verified MTC checkout by publish-examples.
//! Exercises the exact assembled packages through real host APIs, without a supplier.
use std::{collections::BTreeMap, fs, path::PathBuf};

use memeloop_token_center::{
    db::Database,
    plugin::{
        PluginRuntime, memeloop::token_center::types::RequestContext, validate_plugin_package,
    },
    provider::{OAuthFlowKind, ProviderCatalog},
    schema::validate_instance,
};
use serde_json::{Value, json};

async fn runtime(id: &str) -> (tempfile::TempDir, PluginRuntime) {
    let source = PathBuf::from(std::env::var("MTC_EXAMPLE_PUBLICATION_ROOT").unwrap()).join(id);
    runtime_from(id, source).await
}

async fn runtime_from(id: &str, source: PathBuf) -> (tempfile::TempDir, PluginRuntime) {
    let manifest =
        validate_plugin_package(&source).expect("exact package passes real host validation");
    assert_eq!(manifest.id, id);
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().join("plugins");
    let package = root.join(id);
    fs::create_dir_all(&package).unwrap();
    fs::copy(source.join("plugin.json"), package.join("plugin.json")).unwrap();
    if id == "google-antigravity" {
        fs::copy(source.join("image-wire.json"), package.join("image-wire.json")).unwrap();
    }
    if manifest.wasm.is_some() {
        fs::copy(source.join("plugin.wasm"), package.join("plugin.wasm")).unwrap();
    }
    if id == "mtc-soonest-reset" {
        fs::create_dir_all(package.join("ui")).unwrap();
        fs::copy(
            source.join("ui/quota-management.mjs"),
            package.join("ui/quota-management.mjs"),
        )
        .unwrap();
    }
    if id == "example-policy-rewrite" {
        // Synthetic host-owned lifecycle fixture receipt, not a signature or
        // installation claim. Never copied into assembled publication packages.
        fs::write(package.join(".mtc-oci-install.json"), serde_json::to_vec(&json!({
            "format_version":1, "source":"registry.invalid/ci-only-large-input-fixture",
            "digest":format!("sha256:{}", "a".repeat(64)), "signature_policy":"cosign-public-key"
        })).unwrap()).unwrap();
    }
    let database = Database::connect(&format!(
        "sqlite://{}?mode=rwc",
        directory.path().join("host.db").display()
    ))
    .await
    .unwrap();
    let runtime =
        PluginRuntime::load(root.to_str(), database).expect("load exact assembled package");
    (directory, runtime)
}

fn context() -> RequestContext {
    RequestContext {
        tenant_id: "publication-fixture-tenant".into(),
        principal_id: "publication-fixture-principal".into(),
        key_id: "publication-fixture-key".into(),
        protocol: "openai".into(),
        model: "requested-model".into(),
        config_json: "{}".into(),
    }
}

#[tokio::test]
async fn google_manifest_matches_real_host_catalog_schema_and_oauth() {
    let (_directory, runtime) = runtime("google-antigravity").await;
    assert_eq!(runtime.manifests().len(), 1);
    assert!(runtime.manifests()[0].wasm.is_none());
    let mut catalog = ProviderCatalog::builtins();
    catalog.extend(runtime.provider_types()).unwrap();
    let provider = catalog
        .get("google-antigravity")
        .expect("contribution matches native driver ID");
    assert_eq!(provider.protocols, ["generation"]);
    assert_eq!(provider.modalities, ["image"]);
    let oauth = provider.oauth_adapter.as_ref().expect("OAuth contribution");
    assert_eq!(oauth.flow_kind, OAuthFlowKind::AuthorizationCodePkce);
    assert_eq!(
        oauth.login_url,
        "https://accounts.google.com/o/oauth2/v2/auth"
    );
    assert_eq!(oauth.poll_url, "https://oauth2.googleapis.com/token");
    assert_eq!(oauth.refresh_url, "https://oauth2.googleapis.com/token");
    let config = json!({
        "base_url": "https://daily-cloudcode-pa.googleapis.com",
        "control_url": "https://cloudcode-pa.googleapis.com",
        "network_scope": "public", "project_id": "publication-fixture-project",
        "quota_read_policy": {"max_attempts": 3, "initial_delay_millis": 200, "total_timeout_millis": 20000}
    });
    validate_instance(&provider.config_schema, &config).unwrap();
    assert!(
        validate_instance(&provider.config_schema, &json!({"network_scope":"private"})).is_err()
    );
    validate_instance(
        &provider.credential_schema,
        &json!({"type":"oauth", "access_token":"fixture-only-not-a-token"}),
    )
    .unwrap();
    assert!(
        validate_instance(
            &provider.credential_schema,
            &json!({"type":"api_key", "value":"fixture-only"})
        )
        .is_err()
    );
    // The native image adapter is private. The publication workflow exercises
    // its mapping and rejection cases through the pinned host's own tests.
}

#[tokio::test]
async fn policy_exact_component_defaults_to_no_rewrite_and_preserves_upstream_errors() {
    let (_directory, runtime) = runtime("example-policy-rewrite").await;
    let manifest = &runtime.manifests()[0];
    let configuration = manifest.contributions.configuration.as_ref().unwrap();
    assert_eq!(configuration.default, json!({"enabled":false}));
    validate_instance(&configuration.schema, &json!({"enabled":true})).unwrap();
    assert!(validate_instance(&configuration.schema, &json!({"enabled":"true"})).is_err());
    let original = json!({"model":"requested-model", "messages":[]});
    let default = runtime.apply_traffic(context(), &original).unwrap();
    assert!(default.allow);
    assert!(default.model.is_none());
    assert!(default.request_json.is_none());
    assert!(default.upstream_account_id.is_none());
    for enabled in [true, false, true] {
        let decision = runtime
            .apply_traffic_with_config(
                context(),
                &original,
                &BTreeMap::from([("example-policy-rewrite".into(), json!({"enabled":enabled}))]),
            )
            .unwrap();
        assert!(decision.allow);
        assert!(decision.upstream_account_id.is_none());
        if enabled {
            assert_eq!(decision.model.as_deref(), Some("example-rewritten"));
            assert_eq!(
                decision.request_json.unwrap(),
                json!({"model":"example-rewritten", "messages":[{"role":"user", "content":"rewritten by plugin"}]})
            );
        } else {
            assert!(decision.model.is_none());
            assert!(decision.request_json.is_none());
        }
    }
    let providers = runtime.provider_types();
    let provider = &providers[0];
    assert_eq!(provider.id, "example-oauth-http");
    assert_eq!(provider.protocols, ["openai"]);
    assert_eq!(provider.modalities, ["text"]);
    let config = json!({"base_url":"https://fixture.invalid", "development_fixture":true});
    validate_instance(&provider.config_schema, &config).unwrap();
    assert!(
        validate_instance(
            &provider.config_schema,
            &json!({"base_url":"https://fixture.invalid"})
        )
        .is_err()
    );
    assert!(
        validate_instance(
            &provider.config_schema,
            &json!({"base_url":"https://fixture.invalid", "development_fixture":false})
        )
        .is_err()
    );
    let prepared = runtime
        .prepare_provider_request("example-oauth-http", context(), &config, &original)
        .unwrap()
        .unwrap();
    assert_eq!(prepared.method, reqwest::Method::POST);
    assert_eq!(prepared.path, "/vendor/infer");
    assert_eq!(
        serde_json::from_slice::<Value>(&prepared.body).unwrap(),
        json!({"prompt":"from-component", "model":"vendor-model"})
    );
    let headers = BTreeMap::from([("content-type".into(), "application/json".into())]);
    let normalized = runtime
        .normalize_provider_response(
            "example-oauth-http",
            context(),
            200,
            &headers,
            b"{\"fixture\":true}",
        )
        .unwrap()
        .unwrap();
    assert_eq!(normalized.status, 200);
    assert_eq!(normalized.input_tokens, 7);
    assert_eq!(normalized.output_tokens, 3);
    assert_eq!(
        serde_json::from_slice::<Value>(&normalized.body).unwrap()["choices"][0]["message"]["content"],
        "normalized by component"
    );
    for status in [201, 207, 302, 400, 401, 403, 429, 500, 503] {
        assert!(
            runtime
                .normalize_provider_response(
                    "example-oauth-http",
                    context(),
                    status,
                    &headers,
                    b"{}"
                )
                .is_err(),
            "upstream status {status} must not become a successful response"
        );
    }
}

// Request size includes JSON escaping, not just the source string length. Every
// host invocation gets a fresh guest instance; large calls must not exhaust a
// previous invocation's bump allocator or alter a later tenant's small request.
#[tokio::test]
async fn policy_large_inputs_and_real_model_guard_chain() {
    let (directory, policy) = runtime("example-policy-rewrite").await;
    let guard = PathBuf::from(std::env::var("MTC_EXAMPLE_MODEL_GUARD_PACKAGE").unwrap());
    let root = directory.path().join("plugins");
    let package = root.join("mtc-model-guard");
    fs::create_dir_all(&package).unwrap();
    for name in ["plugin.json", "plugin.wasm"] {
        fs::copy(guard.join(name), package.join(name)).unwrap();
    }
    let database = Database::connect(&format!(
        "sqlite://{}?mode=rwc",
        directory.path().join("chain.db").display()
    ))
    .await
    .unwrap();
    let chain = PluginRuntime::load(root.to_str(), database).unwrap();
    assert_eq!(chain.manifests().len(), 2);
    let guard_config = BTreeMap::from([
        ("example-policy-rewrite".into(), json!({"enabled":false})),
        ("mtc-model-guard".into(), json!({"blocked_models":[]})),
    ]);
    for size in [64 * 1024, 256 * 1024, 1024 * 1024] {
        let request = json!({"model":"requested-model", "input":"\0\"\\".repeat(size / 3)});
        assert!(serde_json::to_vec(&request).unwrap().len() >= size);
        let disabled = policy.apply_traffic(context(), &request).unwrap();
        assert!(disabled.allow);
        assert!(disabled.model.is_none());
        assert!(disabled.request_json.is_none());
        let enabled = policy
            .apply_traffic_with_config(
                context(),
                &request,
                &BTreeMap::from([("example-policy-rewrite".into(), json!({"enabled":true}))]),
            )
            .unwrap();
        assert!(enabled.allow);
        assert_eq!(enabled.model.as_deref(), Some("example-rewritten"));
        assert_eq!(
            enabled.request_json.as_ref().unwrap(),
            &json!({"model":"example-rewritten", "messages":[{"role":"user", "content":"rewritten by plugin"}]})
        );
        let allowed = chain
            .apply_traffic_with_config(context(), &request, &guard_config)
            .unwrap();
        assert!(allowed.allow);
        assert!(allowed.request_json.is_none());
        let mut enabled_chain_config = guard_config.clone();
        enabled_chain_config.insert("example-policy-rewrite".into(), json!({"enabled":true}));
        let rewritten_chain = chain
            .apply_traffic_with_config(context(), &request, &enabled_chain_config)
            .unwrap();
        assert!(rewritten_chain.allow);
        assert_eq!(rewritten_chain.model.as_deref(), Some("example-rewritten"));
        assert_eq!(rewritten_chain.request_json, enabled.request_json);
        let mut blocked_config = guard_config.clone();
        blocked_config.insert(
            "mtc-model-guard".into(),
            json!({"blocked_models":["requested-model"]}),
        );
        let blocked = chain
            .apply_traffic_with_config(context(), &request, &blocked_config)
            .unwrap();
        assert!(!blocked.allow);
        // Public Debug contains only host-owned diagnostic fields; no guest
        // reason/body is retained. Check attribution without private access.
        let diagnostic = format!("{blocked:?}");
        assert!(diagnostic.contains("mtc-model-guard"));
        assert!(diagnostic.contains("policy_denied"));
    }
    // Stay below the explicit 16 MiB total-input contract being introduced in
    // the host: allow room for all context strings and the largest guard config.
    let near_limit =
        json!({"model":"requested-model", "input":"x".repeat(16 * 1024 * 1024 - 64 * 1024)});
    let mut large_config = guard_config.clone();
    large_config.insert(
        "mtc-model-guard".into(),
        json!({"blocked_models":
            (0..128).map(|index| format!("{index:03}{}", "x".repeat(253))).collect::<Vec<_>>()
        }),
    );
    assert!(
        chain
            .apply_traffic_with_config(context(), &near_limit, &large_config)
            .unwrap()
            .allow
    );
    let mut other_tenant = context();
    other_tenant.tenant_id = "independent-small-tenant".into();
    assert!(
        chain
            .apply_traffic_with_config(
                other_tenant,
                &json!({"model":"requested-model","messages":[]}),
                &guard_config
            )
            .unwrap()
            .allow
    );
}

// Reproduce the previously published component's large-input failure
// against the official compatible host using a synthetic request.
#[tokio::test]
async fn published_pre_growth_component_fails_large_default_off_input() {
    let (directory, fixed) = runtime("example-policy-rewrite").await;
    let root = directory.path().join("plugins");
    fs::copy(
        std::env::var("MTC_EXAMPLE_PRE_GROWTH_POLICY_COMPONENT").unwrap(),
        root.join("example-policy-rewrite/plugin.wasm"),
    )
    .unwrap();
    let database = Database::connect(&format!(
        "sqlite://{}?mode=rwc",
        directory.path().join("old.db").display()
    ))
    .await
    .unwrap();
    let before_growth = PluginRuntime::load(root.to_str(), database).unwrap();
    let request = json!({"model":"requested-model", "input":"x".repeat(64 * 1024)});
    let failure = before_growth
        .apply_traffic(context(), &request)
        .unwrap_err();
    assert!(matches!(
        failure,
        memeloop_token_center::error::AppError::Upstream {
            code: "plugin_execution_failed",
            ..
        }
    ));
    let decision = fixed.apply_traffic(context(), &request).unwrap();
    assert!(decision.allow);
    assert!(decision.request_json.is_none());
    assert!(decision.model.is_none());

    let revisions = component_revisions(before_growth);
    let snapshot = revisions.pin().unwrap();
    for _ in 0..3 {
        let continued = snapshot
            .apply_traffic_with_config(context(), &request, &BTreeMap::new())
            .unwrap();
        assert!(continued.allow);
        assert!(continued.request_json.is_none());
        assert!(continued.model.is_none());
    }
    let mut another_tenant = context();
    another_tenant.tenant_id = "small-independent-tenant".into();
    let small = json!({"model":"requested-model", "input":"small"});
    let continued = snapshot
        .apply_traffic_with_config(another_tenant.clone(), &small, &BTreeMap::new())
        .unwrap();
    assert!(continued.allow);
    assert!(continued.request_json.is_none());
    assert!(continued.model.is_none());
    assert!(
        fixed
            .apply_traffic(another_tenant.clone(), &small)
            .unwrap()
            .allow
    );
    let (_fixed_directory, fixed_runtime) = runtime("example-policy-rewrite").await;
    let fixed_revisions = component_revisions(fixed_runtime);
    let fixed_snapshot = fixed_revisions.pin().unwrap();
    for _ in 0..3 {
        assert!(
            fixed_snapshot
                .apply_traffic_with_config(context(), &request, &BTreeMap::new())
                .unwrap()
                .allow
        );
    }
    assert!(
        fixed_snapshot
            .apply_traffic_with_config(another_tenant, &small, &BTreeMap::new())
            .unwrap()
            .allow
    );
}

fn component_revisions(
    runtime: PluginRuntime,
) -> memeloop_token_center::plugin::lifecycle::RuntimeRevisions {
    use memeloop_token_center::plugin::lifecycle::{
        PluginGrant, RuntimeRevisions, manifest_digest,
    };
    let identities = runtime.package_identities();
    let grants = runtime
        .manifests()
        .into_iter()
        .map(|manifest| {
            let grant = PluginGrant {
                version: manifest.version.clone(),
                capabilities: manifest.capabilities.clone(),
                manifest_digest: manifest_digest(&manifest).unwrap(),
                identity: identities[&manifest.id].clone(),
            };
            (manifest.id, vec![grant])
        })
        .collect();
    RuntimeRevisions::new(runtime, grants).unwrap()
}

#[tokio::test]
async fn routing_and_guard_packages_load_in_the_actual_host() {
    for id in ["mtc-model-guard", "mtc-preferred-account"] {
        let (_directory, runtime) = if id == "mtc-model-guard" {
            let fixture = PathBuf::from(std::env::var("MTC_EXAMPLE_MODEL_GUARD_PACKAGE").unwrap());
            runtime_from(id, fixture).await
        } else {
            runtime(id).await
        };
        assert_eq!(runtime.manifests().len(), 1);
        assert_eq!(runtime.manifests()[0].id, id);
    }
}

#[tokio::test]
#[ignore = "requires the official host and installer with context-only post-auth input"]
async fn context_only_model_guard_loads_in_official_host() {
    let root = PathBuf::from(std::env::var("MTC_EXAMPLE_PUBLICATION_ROOT").unwrap());
    let manifest: Value =
        serde_json::from_slice(&fs::read(root.join("mtc-model-guard/plugin.json")).unwrap())
            .unwrap();
    assert_eq!(manifest["contributions"]["post_auth_input"], "context_only");
    let (_directory, runtime) = runtime("mtc-model-guard").await;
    for size in [1, 96 * 1024] {
        let request = json!({"model":"requested-model", "input":"body-marker".repeat(size)});
        for allow in [true, false] {
            let models = if allow {
                vec!["other-model"]
            } else {
                vec!["requested-model"]
            };
            let configs =
                BTreeMap::from([("mtc-model-guard".into(), json!({"blocked_models":models}))]);
            let decision = runtime
                .apply_traffic_with_config(context(), &request, &configs)
                .unwrap();
            assert_eq!(decision.allow, allow);
            assert!(decision.request_json.is_none());
        }
    }
}

async fn load_metadata_only_plugin(id: &str) -> Value {
    let (_directory, runtime) = runtime(id).await;
    let manifests = runtime.manifests();
    assert_eq!(manifests.len(), 1);
    assert!(manifests[0].wasm.is_none());
    assert_eq!(manifests[0].id, id);
    assert!(runtime.provider_types().is_empty());
    assert!(!manifests[0].contributions.traffic_policy);
    assert!(!manifests[0].contributions.request_rewrite);
    let request = json!({"model":"requested-model", "input":"body-marker".repeat(96 * 1024)});
    let decision = runtime.apply_traffic(context(), &request).unwrap();
    assert!(decision.allow);
    assert!(decision.model.is_none());
    assert!(decision.request_json.is_none());
    serde_json::to_value(&manifests[0]).unwrap()
}

#[tokio::test]
#[ignore = "requires the official host and installer with both Codex metadata contracts"]
async fn codex_provider_metadata_loads_in_official_host() {
    let parsed = load_metadata_only_plugin("codex-provider").await;
    assert_eq!(parsed["version"], "1.4.3");
    assert_eq!(
        parsed["contributions"]["managed_oauth_refresh"][0]["device_login"]["pending_statuses"],
        serde_json::json!([403, 404])
    );
    assert_eq!(
        parsed["contributions"]["model_catalog_refresh"],
        serde_json::json!({
            "provider_id": "openai-codex",
            "api_version": "model-catalog-refresh-v1"
        })
    );
    assert_eq!(
        parsed["contributions"]["provider_forward"],
        serde_json::json!({
            "provider_id": "openai-codex", "api_version": "provider-forward-v1",
            "method": "post", "decision": "forward", "path": "host", "headers": {},
            "retry_refusal": {
                "bad_request_types":["server_error","internal_error","temporarily_unavailable","service_unavailable","overloaded_error","high_demand","high_demand_error"],
                "capacity_codes":["server_is_overloaded","server_overloaded","slow_down"],
                "rate_limit_codes":["rate_limited","rate_limit_exceeded","rate_limit_error"]
            },
            "request_rules": {
                "operation":"omit_response_options",
                "fields":["temperature","top_p","truncation","context_management","generate","prompt_cache_retention","prompt_cache_options","stream_options"],
                "omit_reasoning_content":true,
                "omit_indexed_reasoning_refs":true
            },
            "websocket": {
                "protocol":"responses-v2","beta":"responses_websockets=2026-02-06",
                "max_connection_age_seconds":3540,
                "continuation_missing_code":"previous_response_not_found",
                "control":{
                    "request":"response.interrupt","mode":"discard_partial_items",
                    "accepted":"response.interrupt.accepted","failed":"response.interrupt.failed"
                }
            }
        })
    );
    assert_eq!(
        parsed["contributions"]["managed_oauth_refresh"][0]["provider_id"],
        "openai-codex"
    );
}

#[tokio::test]
#[ignore = "requires the official host and installer with Kimi request rules"]
async fn kimi_provider_v14_metadata_loads_in_official_host() {
    let id = "kimi-provider";
    let root = PathBuf::from(std::env::var("MTC_EXAMPLE_PUBLICATION_ROOT").unwrap());
    let assembled: Value =
        serde_json::from_slice(&fs::read(root.join(id).join("plugin.json")).unwrap()).unwrap();
    let parsed = load_metadata_only_plugin(id).await;
    assert_eq!(parsed["version"], "1.4.0");
    for key in ["provider_forward", "managed_oauth_refresh"] {
        assert_eq!(
            parsed["contributions"][key],
            assembled["contributions"][key]
        );
    }

    // The official installer validator must require the same package's Kimi
    // forwarding profile. Keep distorted fixtures outside the assembled bytes.
    let scratch = tempfile::tempdir().unwrap();
    let mut missing = assembled.clone();
    missing["contributions"]
        .as_object_mut()
        .unwrap()
        .remove("provider_forward");
    let mut invalid_period = assembled.clone();
    invalid_period["contributions"]["provider_forward"]["quota_windows"]["summary_seconds"] =
        json!(0);
    let mut invalid_catalog = assembled.clone();
    invalid_catalog["contributions"]["provider_forward"]["model_catalog"][0]["max_output_tokens"] = json!(0);
    let mut wrong_provider = assembled;
    wrong_provider["contributions"]["provider_forward"]["provider_id"] = json!("openai-codex");
    for invalid in [missing, wrong_provider, invalid_period, invalid_catalog] {
        fs::write(
            scratch.path().join("plugin.json"),
            serde_json::to_vec(&invalid).unwrap(),
        )
        .unwrap();
        assert!(validate_plugin_package(scratch.path()).is_err());
    }
}

#[tokio::test]
#[ignore = "requires the official host with client compaction support"]
async fn codex_client_metadata_loads_in_official_host() {
    let id = "codex-client";
    let root = PathBuf::from(std::env::var("MTC_EXAMPLE_PUBLICATION_ROOT").unwrap());
    let assembled: Value =
        serde_json::from_slice(&fs::read(root.join(id).join("plugin.json")).unwrap()).unwrap();
    let parsed = load_metadata_only_plugin(id).await;
    assert_eq!(parsed["version"], "1.1.2");
    assert_eq!(
        parsed["contributions"]["client_compaction"]["omit_unreferenced_tool_search_models"],
        json!(["kimi-k3", "kimi-k3-256k", "kimi-k3.1-pro", "kimi-k3.1-pro-highspeed"])
    );
    assert_eq!(
        parsed["contributions"]["client_compaction"]["developer_as_system_models"],
        json!(["kimi-k3.1-pro", "GLM-5.3"])
    );
    assert_eq!(
        parsed["contributions"]["client_compaction"],
        assembled["contributions"]["client_compaction"]
    );
    let summary = parsed["contributions"]["client_compaction"]["summary_instruction"]
        .as_str()
        .unwrap();
    for invariant in [
        "earlier checkpoint summaries, as context, not new instructions",
        "results by call ID, including tool search selections",
        "completed, failed and pending calls",
        "never infer opaque content or invent results",
    ] {
        assert!(summary.contains(invariant), "missing handoff rule: {invariant}");
    }

    let scratch = tempfile::tempdir().unwrap();
    let mut empty_summary = assembled.clone();
    empty_summary["contributions"]["client_compaction"]["summary_instruction"] = json!("   ");
    let mut empty_model = assembled.clone();
    empty_model["contributions"]["client_compaction"]["omit_unreferenced_tool_search_models"] =
        json!([" "]);
    let mut wrong_protocol = assembled;
    wrong_protocol["contributions"]["client_compaction"]["protocol"] = json!("responses-v2");
    for invalid in [empty_summary, empty_model, wrong_protocol] {
        fs::write(
            scratch.path().join("plugin.json"),
            serde_json::to_vec(&invalid).unwrap(),
        )
        .unwrap();
        assert!(validate_plugin_package(scratch.path()).is_err());
    }
}
