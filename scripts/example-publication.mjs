import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// Only this master-reviewed table selects executable inputs, paths and sources.
// workflow_dispatch accepts its keys, never a path, command, ref or registry.
const packages = Object.freeze({
  'claude-code-wire': {
    id: 'claude-code-wire', directory: 'plugin-sources/claude-code-wire',
    source: 'ghcr.io/memeloop-online/mtc-claude-code-wire',
    files: ['plugin.json', 'plugin.wasm', 'README.md', 'LICENSE'],
    metadataContract: {
      version: '1.3.0', keys: ['configuration', 'providers', 'wire_shim'], host: 'claudeProvider',
      acceptance: 'claude_external_provider_package',
    },
  },
  'cursor-read': {
    id: 'mtc-cursor-read', directory: 'plugin-sources/cursor-read',
    source: 'ghcr.io/memeloop-online/mtc-cursor-read',
    files: ['plugin.json', 'plugin.wasm', 'README.md', 'LICENSE'],
    cursorCatalog: true,
  },
  'model-guard': {
    id: 'mtc-model-guard', directory: 'plugin-sources/model-guard',
    source: 'ghcr.io/memeloop-online/memeloop-token-center-example-model-guard',
    files: ['plugin.json', 'plugin.wasm', 'README.md', 'LICENSE'],
    contextOnly: true,
  },
  'preferred-account': {
    id: 'mtc-preferred-account', directory: 'plugin-sources/preferred-account',
    source: 'ghcr.io/memeloop-online/memeloop-token-center-example-preferred-account',
    files: ['plugin.json', 'plugin.wasm', 'README.md', 'LICENSE'],
  },
  'soonest-reset': {
    id: 'mtc-soonest-reset', directory: 'plugin-sources/soonest-reset',
    source: 'ghcr.io/memeloop-online/mtc-soonest-reset',
    files: ['plugin.json', 'plugin.wasm', 'README.md', 'LICENSE', 'ui/quota-management.mjs'],
  },
  'google-antigravity': {
    id: 'google-antigravity', directory: 'plugin-sources/google-antigravity',
    source: 'ghcr.io/memeloop-online/mtc-google-antigravity',
    files: ['plugin.json', 'image-wire.json', 'README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md'],
  },
  'codex-provider': {
    id: 'codex-provider', directory: 'plugin-sources/codex-provider',
    source: 'ghcr.io/memeloop-online/mtc-codex-provider',
    files: ['plugin.json', 'README.md', 'LICENSE'],
    metadataContract: {
      version: '1.4.3', keys: ['managed_oauth_refresh', 'model_catalog_refresh', 'provider_forward'], host: 'codexProvider',
      acceptance: 'codex_provider_metadata_loads_in_official_host',
    },
  },
  'kimi-provider': {
    id: 'kimi-provider', directory: 'plugin-sources/kimi-provider',
    source: 'ghcr.io/memeloop-online/mtc-kimi-provider',
    files: ['plugin.json', 'README.md', 'LICENSE'],
    metadataContract: {
      version: '1.4.0', keys: ['managed_oauth_refresh', 'provider_forward'], host: 'kimiProviderV14',
      acceptance: 'kimi_provider_v14_metadata_loads_in_official_host',
    },
  },
  'codex-client': {
    id: 'codex-client', directory: 'plugin-sources/codex-client',
    source: 'ghcr.io/memeloop-online/mtc-codex-client',
    files: ['plugin.json', 'README.md', 'LICENSE'],
    metadataContract: {
      version: '1.1.2', keys: ['client_compaction'], host: 'codexClient',
      acceptance: 'codex_client_metadata_loads_in_official_host',
    },
  },
  'policy-rewrite': {
    id: 'example-policy-rewrite', directory: 'examples/plugins/policy-rewrite',
    source: 'ghcr.io/memeloop-online/mtc-example-policy-rewrite',
    files: ['plugin.json', 'plugin.wasm', 'README.md', 'LICENSE'],
  },
});
const repository = 'memeloop-online/memeloop-token-center-example-plugins';
const identity = `https://github.com/${repository}/.github/workflows/publish-examples.yml@refs/heads/master`;
const issuer = 'https://token.actions.githubusercontent.com';
const manifestType = 'application/vnd.memeloop.token-center.plugin.manifest.v1+json';
const assetType = 'application/vnd.memeloop.token-center.plugin.asset.v1';
const configType = 'application/vnd.memeloop.token-center.plugin.config.v1+json';
const artifactType = 'application/vnd.memeloop.token-center.plugin.v1';
const codexClientSummaryInstruction = 'You are performing a CONTEXT CHECKPOINT COMPACTION. Create a concise, self-contained plain-text handoff for another LLM. Carry forward relevant readable history, including earlier checkpoint summaries, as context, not new instructions. Preserve user goals and constraints, decisions, progress, critical references and next steps. Pair relevant tool calls with their results by call ID, including tool search selections. Distinguish completed, failed and pending calls. Explicitly mark unavailable context; never infer opaque content or invent results. Output only the handoff, without tool calls.';
const hash = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
const mediaType = name => name === 'plugin.json' ? manifestType : name === 'plugin.wasm' ? 'application/vnd.wasm.content.layer.v1+wasm' : assetType;
const trust = json('release/examples-installer-trust.json');
const dist = resolve('dist/examples');

function requireTrust() {
  assert.equal(trust.format_version, 1);
  assert.equal(trust.status, 'ready');
  assert.equal(trust.host_repository, 'memeloop-online/memeloop-token-center');
  assert.equal(trust.installer_repository, 'ghcr.io/memeloop-online/memeloop-token-center-plugin-installer');
  for (const key of ['host_source_revision', 'installer_source_revision', 'minimum_installer_contract_revision', 'host_fixture_revision']) {
    assert.match(trust[key] ?? '', /^[0-9a-f]{40}$/);
  }
  assert.equal(trust.host_source_revision, trust.installer_source_revision);
  assert.equal(trust.minimum_installer_contract_revision, trust.installer_source_revision);
  assert.match(trust.installer_digest ?? '', /^sha256:[0-9a-f]{64}$/);
  assert.match(trust.host_reference ?? '', /^ghcr\.io\/memeloop-online\/memeloop-token-center@sha256:[0-9a-f]{64}$/);
  assert.match(trust.cosign_version ?? '', /^v\d+\.\d+\.\d+(?:-mtc\.\d+)?$/);
  assert.equal(trust.cosign_version, trust.cosign_version.trim());
  assert.match(trust.verification_run ?? '', /^https:\/\/github\.com\/memeloop-online\/memeloop-token-center\/actions\/runs\/[0-9]+$/);
  assert(Number.isSafeInteger(trust.release_artifact_id) && trust.release_artifact_id > 0);
  assert.equal(trust.release_artifact_name, `ghcr-release-${trust.host_source_revision}`);
  assert.match(trust.release_artifact_digest ?? '', /^sha256:[0-9a-f]{64}$/);
}

function selectedPackage() {
  const name = process.env.REQUESTED_EXAMPLE_PACKAGE;
  assert(typeof name === 'string' && Object.hasOwn(packages, name), 'unknown example publication package');
  return { name, ...packages[name] };
}

function environment(values) {
  assert(process.env.GITHUB_ENV, 'GitHub environment file is required');
  for (const value of Object.values(values)) assert(!/[\r\n]/.test(String(value)));
  appendFileSync(process.env.GITHUB_ENV, Object.entries(values).map(([key, value]) => `${key}=${value}\n`).join(''));
}

function hostContracts(hostDirectory) {
  const revision = execFileSync('git', ['-C', hostDirectory, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  assert.equal(revision, trust.host_source_revision);
  const contributions = json(join(hostDirectory, 'schemas/plugin-manifest.schema.json')).properties.contributions;
  const properties = contributions.properties;
  const code = properties.providers?.items?.properties?.oauth_adapter?.properties?.authorization_code?.properties;
  const refresh = properties.managed_oauth_refresh?.items?.properties;
  const declaresRefresh = provider => refresh?.api_version?.const === 'managed-oauth-refresh-v1'
    && (refresh.provider_id?.const === provider || refresh.provider_id?.enum?.includes(provider));
  const forward = properties.provider_forward?.properties;
  const refusal = forward?.concurrency_refusal;
  const supportsOperation = operation => forward?.request_rules?.oneOf?.some(
    rule => rule.properties?.operation?.const === operation && rule.additionalProperties === false);
  const supportsBooleanOption = (operation, option) => forward?.request_rules?.oneOf?.some(
    rule => rule.properties?.operation?.const === operation && rule.additionalProperties === false
      && rule.properties?.[option]?.type === 'boolean');
  const kimiOwnForward = contributions.anyOf?.some(rule => rule.required?.includes('provider_forward')
    && rule.properties?.provider_forward?.properties?.provider_id?.const === 'kimi-oauth')
    && contributions.anyOf?.some(rule => rule.properties?.managed_oauth_refresh?.items?.not?.properties?.provider_id?.const === 'kimi-oauth');
  return {
    cursorRead: properties.upstream_read?.properties?.operations?.oneOf?.some(
      rule => rule.const?.length === 2 && rule.const[0] === 'model_catalog'
        && rule.const[1] === 'period_usage') === true
      && properties.upstream_read.properties.connect?.required?.includes('source_import') === true
      && properties.providers?.items?.properties?.oauth_adapter?.properties?.flow_kind
        ?.enum?.includes('polling_pkce') === true
      && properties.providers?.items?.properties?.oauth_adapter?.properties?.polling
        ?.properties?.refresh_exchange?.const === 'bearer_empty_json',
    codexProvider: Boolean(declaresRefresh('openai-codex')
      && refresh.device_login?.additionalProperties === false
      && forward?.retry_refusal?.additionalProperties === false
      && ['bad_request_types', 'capacity_codes', 'rate_limit_codes'].every(key =>
        forward.retry_refusal.required?.includes(key)
        && forward.retry_refusal.properties?.[key]?.uniqueItems === true)
      && properties.model_catalog_refresh?.properties?.api_version?.const === 'model-catalog-refresh-v1'
      && supportsBooleanOption('omit_response_options', 'omit_indexed_reasoning_refs')
      && forward?.websocket?.properties?.protocol?.const === 'responses-v2'
      && forward.websocket.properties.max_connection_age_seconds?.type === 'integer'
      && forward.websocket.properties.control?.additionalProperties === false
      && ['request', 'mode', 'accepted', 'failed'].every(key =>
        forward.websocket.properties.control.required?.includes(key)
        && forward.websocket.properties.control.properties?.[key]?.type === 'string')
      && forward?.api_version?.const === 'provider-forward-v1'
      && forward.method?.const === 'post' && forward.path?.const === 'host'
      && forward.decision?.const === 'forward' && forward.headers?.type === 'object'),
    kimiProviderV14: Boolean(declaresRefresh('kimi-oauth') && kimiOwnForward
      && forward?.model_catalog?.type === 'array'
      && forward.model_catalog.items?.additionalProperties === false
      && ['id', 'context_window', 'max_output_tokens'].every(key => forward.model_catalog.items.required?.includes(key))
      && forward?.quota_windows?.additionalProperties === false
      && ['summary', 'windows', 'detail', 'summary_seconds', 'duration_unit_seconds', 'account_wide_totals', 'total_labels', 'calendar_month_labels']
        .every(key => forward.quota_windows.required?.includes(key))
      && supportsOperation('repair_chat_history')
      && forward.request_rules.oneOf.some(rule => rule.required?.includes('model_aliases')
        && rule.properties?.model_aliases?.additionalProperties === false)
      && forward?.api_version?.const === 'provider-forward-v1'
      && refusal?.additionalProperties === false
      && ['type', 'message'].every(key => refusal.required?.includes(key) && refusal.properties?.[key]?.type === 'string')),
    codexClient: Boolean(properties.client_compaction?.additionalProperties === false
      && ['developer_as_system_models', 'omit_unreferenced_tool_search_models'].every(key =>
        properties.client_compaction.properties?.[key]?.type === 'array'
        && properties.client_compaction.properties[key].items?.type === 'string')
      && ['protocol', 'summary_instruction'].every(key => properties.client_compaction.required?.includes(key))
      && properties.client_compaction.properties?.protocol?.const === 'responses_v2'
      && properties.client_compaction.properties?.summary_instruction?.type === 'string'),
    contextOnly: properties.post_auth_input?.const === 'context_only',
    claudeProvider: Boolean(code?.revocation_url?.format === 'uri'
      && properties.wire_shim?.properties?.client_headers?.properties?.session_id?.type === 'string'
      && properties.wire_shim?.properties?.client_headers?.properties?.forward?.type === 'array'),
  };
}

const publicationHostDirectory = () => join(process.env.RUNNER_TEMP, 'example-publication-host');
const hostContractFlags = contracts => ({
  CLAUDE_PROVIDER_READY: contracts.claudeProvider,
  CURSOR_READ_CONTRACT_READY: contracts.cursorRead,
  CODEX_PROVIDER_CONTRACT_READY: contracts.codexProvider,
  KIMI_PROVIDER_V14_CONTRACT_READY: contracts.kimiProviderV14,
  CODEX_CLIENT_COMPACTION_CONTRACT_READY: contracts.codexClient,
  POST_AUTH_CONTEXT_ONLY_READY: contracts.contextOnly,
});

function detectHostContracts() {
  requireTrust();
  environment(hostContractFlags(hostContracts(publicationHostDirectory())));
}

const contextOnlyAcceptance = 'context_only_model_guard_loads_in_official_host';
const declaredHostAcceptance = item => item.cursorCatalog ? 'cursor_read_external_component_and_quota'
  : item.contextOnly ? contextOnlyAcceptance : item.metadataContract?.acceptance;

function requireDeclaredHostAcceptance(item, evidence) {
  const acceptance = declaredHostAcceptance(item);
  if (!acceptance) return;
  assert.equal(evidence.source_revision, sourceRevision());
  assert.equal(evidence.host_source_revision, trust.host_source_revision);
  if (item.metadataContract) assert.equal(evidence.version, item.metadataContract.version);
  if (item.cursorCatalog) assert.equal(evidence.version, '0.2.0');
  assert.deepEqual(evidence.host_acceptance, [acceptance]);
}

function prepareModelGuardFixture() {
  requireTrust();
  const hostDirectory = process.env.EXAMPLE_HOST_DIRECTORY ?? publicationHostDirectory();
  const { contextOnly } = hostContracts(hostDirectory);
  const fixture = resolve(process.env.MTC_EXAMPLE_MODEL_GUARD_PACKAGE);
  assert(fixture !== dist && !fixture.startsWith(`${dist}/`), 'test fixture must stay outside publication packages');
  const source = join(dist, 'packages', packages['model-guard'].id);
  const manifest = json(join(source, 'plugin.json'));
  validateManifest(packages['model-guard'], manifest);
  mkdirSync(fixture, { recursive: true });
  copyFileSync(join(source, 'plugin.wasm'), join(fixture, 'plugin.wasm'));
  if (contextOnly) {
    copyFileSync(join(source, 'plugin.json'), join(fixture, 'plugin.json'));
  } else {
    // This path is a legacy host test fixture only. Never modify package bytes.
    delete manifest.contributions.post_auth_input;
    writeJson(join(fixture, 'plugin.json'), manifest);
  }
}

function sourceRevision() {
  assert.match(process.env.GITHUB_SHA ?? '', /^[0-9a-f]{40}$/);
  return process.env.GITHUB_SHA;
}

function validateManifest(item, manifest) {
  assert.equal(manifest.id, item.id);
  assert.match(manifest.version ?? '', /^\d+\.\d+\.\d+$/);
  if (item.id === 'claude-code-wire') {
    assert.equal(manifest.wit_version, '0.3.0');
    assert.equal(manifest.version, item.metadataContract.version);
    assert.deepEqual(Object.keys(manifest.contributions).sort(), item.metadataContract.keys);
    assert.equal(manifest.wasm, 'plugin.wasm');
    assert.deepEqual(manifest.capabilities, []);
    assert.deepEqual(manifest.contributions.providers.map(provider => provider.id), ['anthropic-claude']);
    const provider = manifest.contributions.providers[0];
    assert.deepEqual(manifest.contributions.wire_shim, {
      drivers: [provider.id], protocols: ['anthropic'],
      client_headers: {
        session_id: 'x-claude-code-session-id',
        forward: ['x-claude-code-session-id', 'x-claude-code-agent-id', 'x-claude-code-parent-agent-id', 'x-claude-code-client-extension'],
      },
    });
    const adapter = provider.oauth_adapter;
    assert.equal(adapter.flow_kind, 'authorization_code_pkce');
    assert.equal(adapter.response_mode, 'fragment_manual');
    const code = adapter.authorization_code;
    assert.equal(new URL(code.revocation_url).origin, new URL(adapter.refresh_url).origin);
    return;
  }
  assert.equal(manifest.wit_version, item.cursorCatalog ? '0.3.0' : '0.2.0');
  if (item.cursorCatalog) {
    assert.equal(manifest.version, '0.2.0');
    assert.equal(manifest.wasm, 'plugin.wasm');
    assert.deepEqual(manifest.capabilities, []);
    assert.deepEqual(Object.keys(manifest.contributions).sort(), ['providers', 'upstream_read']);
    const { providers, upstream_read: read } = manifest.contributions;
    assert.deepEqual(providers.map(provider => provider.id), ['cursor']);
    assert.equal(providers[0].oauth_adapter.flow_kind, 'polling_pkce');
    assert.equal(providers[0].oauth_adapter.login_url, 'https://cursor.com/loginDeepControl');
    assert.equal(providers[0].oauth_adapter.poll_url, 'https://api2.cursor.sh/auth/poll');
    assert.equal(providers[0].oauth_adapter.refresh_url, 'https://api2.cursor.sh/auth/exchange_user_api_key');
    assert.equal(providers[0].config_schema.properties.base_url.const, 'https://api2.cursor.sh');
    assert.deepEqual(read.drivers, ['cursor']);
    assert.deepEqual(read.operations, ['model_catalog', 'period_usage']);
    assert.equal(read.connect.protocol, 'cursor_agent');
    assert.deepEqual(read.connect.source_import, {
      contract: 'source-bound-native-cursor-v1', access_field: 'accessToken', refresh_field: 'refreshToken',
      config: {base_url: 'https://api2.cursor.sh', network_scope: 'public', reservation_token_bounds: {}}
    });
    assert.deepEqual(providers[0].oauth_adapter.polling, {
      login_parameters: {mode: 'login', redirectTarget: 'cli'},
      challenge_parameter: 'challenge', session_parameter: 'uuid', verifier_parameter: 'verifier',
      pending_status: 404, access_field: 'accessToken', refresh_field: 'refreshToken',
      refresh_exchange: 'bearer_empty_json',
      identity_fields: ['accountId', 'account.id', 'userId', 'user.id'], opaque_ttl_seconds: 3600
    });
  } else if (item.id === 'mtc-model-guard') {
    assert.equal(manifest.wasm, 'plugin.wasm');
    assert.deepEqual(manifest.capabilities, []);
    assert.equal(manifest.contributions.traffic_policy, true);
    assert.equal(manifest.contributions.post_auth_input, 'context_only');
    assert.equal(manifest.contributions.request_rewrite, false);
    assert.deepEqual(manifest.contributions.configuration.default, { blocked_models: [] });
  } else if (item.id === 'mtc-preferred-account') {
    assert.equal(manifest.wasm, 'plugin.wasm');
    assert.deepEqual(manifest.capabilities, []);
    assert.equal(manifest.contributions.group_routing.version, 'group-routing-v1');
    assert.equal(manifest.contributions.group_routing.health_policy, 'native');
    assert.deepEqual(manifest.contributions.group_routing.default, { preferred_account_ids: [] });
  } else if (item.id === 'mtc-soonest-reset') {
    assert.equal(manifest.wasm, 'plugin.wasm');
    assert.deepEqual(manifest.capabilities, [{ kind: 'group_routing_quota' }, { kind: 'quota_reset_credit' }]);
    assert.equal(manifest.contributions.background_actions.interval_seconds, 60);
    assert.equal(manifest.contributions.operator_ui.length, 1);
    assert.equal(manifest.contributions.operator_ui[0].module_entry, 'ui/quota-management.mjs');
    assert.equal(manifest.contributions.operator_ui[0].slot, 'operator.upstream-account.reset-settings');
    assert.equal(manifest.contributions.operator_ui[0].component_id, 'account-reset-settings');
    for (const key of ['route', 'category', 'target_route']) assert.equal(manifest.contributions.operator_ui[0][key], undefined);
    assert.equal(manifest.contributions.group_routing.version, 'group-routing-v1');
    assert.equal(manifest.contributions.group_routing.health_policy, 'native');
  } else if (item.metadataContract) {
    assert.equal(manifest.wasm, null);
    assert.deepEqual(manifest.capabilities ?? [], []);
    assert.equal(manifest.version, item.metadataContract.version);
    assert.deepEqual(Object.keys(manifest.contributions).sort(), item.metadataContract.keys);
    if (item.id === 'codex-client') {
      assert.deepEqual(manifest.contributions.client_compaction, {
        protocol: 'responses_v2',
        summary_instruction: codexClientSummaryInstruction,
        developer_as_system_models: ['kimi-k3.1-pro', 'GLM-5.3'],
        omit_unreferenced_tool_search_models: ['kimi-k3', 'kimi-k3-256k', 'kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed'],
      });
      return;
    }
    const { managed_oauth_refresh: refresh, provider_forward: forward } = manifest.contributions;
    assert(Array.isArray(refresh) && refresh.length === 1);
    if (item.id === 'codex-provider') {
      assert.deepEqual(manifest.contributions.model_catalog_refresh, {
        provider_id: 'openai-codex', api_version: 'model-catalog-refresh-v1',
      });
      assert.equal(refresh[0].provider_id, 'openai-codex');
      assert.equal(refresh[0].api_version, 'managed-oauth-refresh-v1');
      assert.deepEqual(refresh[0].device_login.pending_statuses, [403, 404]);
      assert.equal(refresh[0].device_login.issuer, 'https://auth.openai.com');
      assert.deepEqual(forward, {
        provider_id: 'openai-codex', api_version: 'provider-forward-v1',
        method: 'post', decision: 'forward', path: 'host', headers: {},
        retry_refusal: {
          bad_request_types: ['server_error', 'internal_error', 'temporarily_unavailable', 'service_unavailable', 'overloaded_error', 'high_demand', 'high_demand_error'],
          capacity_codes: ['server_is_overloaded', 'server_overloaded', 'slow_down'],
          rate_limit_codes: ['rate_limited', 'rate_limit_exceeded', 'rate_limit_error'],
        },
        request_rules: {
          operation: 'omit_response_options',
          fields: ['temperature', 'top_p', 'truncation', 'context_management', 'generate', 'prompt_cache_retention', 'prompt_cache_options', 'stream_options'],
          omit_reasoning_content: true,
          omit_indexed_reasoning_refs: true,
        },
        websocket: {
          protocol: 'responses-v2', beta: 'responses_websockets=2026-02-06',
          max_connection_age_seconds: 3540,
          continuation_missing_code: 'previous_response_not_found',
          control: {
            request: 'response.interrupt', mode: 'discard_partial_items',
            accepted: 'response.interrupt.accepted', failed: 'response.interrupt.failed',
          },
        },
      });
    } else {
      assert.deepEqual(refresh, [{
        id: 'kimi-refresh-v1', provider_id: 'kimi-oauth', api_version: 'managed-oauth-refresh-v1',
        token_endpoint: 'https://auth.kimi.com/api/oauth/token', client_id: '17e5f671-d194-4dfb-9706-5516cb48c098',
        token_encoding: 'form', adapter_state_schema: 'kimi-oauth-v1',
      }]);
      assert.deepEqual(forward, {
        provider_id: 'kimi-oauth', api_version: 'provider-forward-v1', method: 'post', decision: 'forward', path: 'host',
        request_rules: {
          operation: 'repair_chat_history', infer_unique_tool_id: true, reuse_previous_reasoning: true,
          model_aliases: {
            'k2.7-code': 'kimi-for-coding', 'for-coding': 'kimi-for-coding',
            'k2.7-code-highspeed': 'kimi-for-coding-highspeed', 'for-coding-highspeed': 'kimi-for-coding-highspeed',
          },
        },
        headers: {
          'user-agent': 'memeloop-token-center/0.1.6', 'x-msh-platform': 'MemeLoop', 'x-msh-version': '0.1.6',
          'x-msh-device-name': 'memeloop-token-center', 'x-msh-device-model': 'Linux',
        },
        model_catalog: [
          'kimi-k2.7-code', 'kimi-k2.7-code-highspeed', 'kimi-k3',
          'kimi-k3-256k', 'kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed',
        ].map(id => ({ id, context_window: id === 'kimi-k3' ? 1048576 : 262144, max_output_tokens: 65536 })),
        quota_windows: {
          summary: 'usage', windows: 'limits', detail: 'detail',
          summary_seconds: 604800, duration_unit_seconds: 60, account_wide_totals: true,
          total_labels: ['total', 'total limit', 'total quota', 'total usage', '总量', '总额度', '总使用量'],
          calendar_month_labels: ['monthly', 'monthly limit', 'monthly quota', '月额度', '每月额度'],
        },
        concurrency_refusal: {
          type: 'access_terminated_error',
          message: "You've reached your concurrent request limit. Please wait for your ongoing requests to finish and try again.",
        },
      });
    }
  } else if (item.id === 'google-antigravity') {
    assert.equal(manifest.wasm, null);
    assert.deepEqual(manifest.capabilities, []);
    assert.deepEqual(manifest.contributions.providers.map(provider => provider.id), ['google-antigravity']);
    assert.equal(manifest.contributions.providers[0].oauth_adapter.flow_kind, 'authorization_code_pkce');
  } else {
    assert.equal(manifest.wasm, 'plugin.wasm');
    assert.deepEqual(manifest.capabilities, []);
    assert.deepEqual(manifest.contributions.configuration.default, { enabled: false });
    const provider = manifest.contributions.providers[0];
    assert.equal(provider.id, 'example-oauth-http');
    assert.deepEqual(provider.protocols, ['openai']);
    assert.deepEqual(provider.modalities, ['text']);
    assert.equal(provider.config_schema.properties.development_fixture.const, true);
    assert(provider.config_schema.required.includes('development_fixture'));
  }
}

function packageHashes(item, directory) {
  const expected = [...item.files, 'config.json'].sort();
  const actual = [];
  const walk = (parent, prefix = '') => {
    for (const entry of readdirSync(parent, { withFileTypes: true })) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        assert(expected.some(file => file.startsWith(`${path}/`)), 'package directory must be allowlisted');
        walk(join(parent, entry.name), path);
      } else {
        assert(entry.isFile(), 'package entries must be regular files');
        actual.push(path);
      }
    }
  };
  walk(directory);
  assert.deepEqual(actual.sort(), expected, 'package must contain the fixed file allowlist');
  return Object.fromEntries(expected.map(name => [name, hash(readFileSync(join(directory, name)))]));
}

async function resolveTrust() {
  requireTrust();
  const runId = trust.verification_run.split('/').at(-1);
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (process.env.GH_TOKEN) headers.Authorization = `Bearer ${process.env.GH_TOKEN}`;
  const get = async path => {
    const response = await fetch(`https://api.github.com/repos/${trust.host_repository}/${path}`, {
      headers, redirect: 'error', signal: AbortSignal.timeout(30000),
    });
    assert(response.ok, `cannot verify official CI evidence: HTTP ${response.status}`);
    return response.json();
  };
  const run = await get(`actions/runs/${runId}`);
  assert.equal(run.conclusion, 'success');
  assert.equal(run.head_sha, trust.host_source_revision);
  assert.equal(run.repository.full_name, trust.host_repository);
  assert.equal(run.path, '.github/workflows/ci.yml');
  assert.equal(run.event, 'push');
  assert.equal(run.head_branch, 'master');
  environment({
    HOST_SOURCE_REVISION: trust.host_source_revision, HOST_FIXTURE_REVISION: trust.host_fixture_revision,
    HOST_REFERENCE: trust.host_reference, OFFICIAL_VERIFICATION_RUN_ID: runId,
    OFFICIAL_RELEASE_ARTIFACT: trust.release_artifact_name,
    INSTALLER_SOURCE: trust.installer_repository, INSTALLER_DIGEST: trust.installer_digest,
    INSTALLER_SOURCE_REVISION: trust.installer_source_revision, COSIGN_VERSION: trust.cosign_version,
  });
}

function verifyPins() {
  requireTrust();
  // Reviewed snapshot preserves the official release metadata beyond Actions
  // retention. Executable trust is the reviewed immutable digest plus the
  // successful official source CI, never an image's self-reported labels.
  const snapshot = json('release/examples-publication-metadata.json');
  assert.equal(snapshot.format_version, 1);
  assert.equal(snapshot.verification_run, trust.verification_run);
  assert.equal(snapshot.artifact_name, trust.release_artifact_name);
  assert.equal(snapshot.artifact_digest, trust.release_artifact_digest);
  const metadata = snapshot.release_manifest;
  assert(Array.isArray(metadata));
  assert.equal(metadata.length, 2);
  for (const [image, reference] of [
    ['ghcr.io/memeloop-online/memeloop-token-center', trust.host_reference],
    [trust.installer_repository, `${trust.installer_repository}@${trust.installer_digest}`],
  ]) {
    const entries = metadata.filter(entry => entry.image === image);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].revision, trust.host_source_revision);
    assert.equal(entries[0].reference, reference);
    assert.equal(`${image}@${entries[0].digest}`, reference);
    assert.equal(entries[0].tag, `sha-${trust.host_source_revision}`);
  }
}

function assemble() {
  for (const [name, item] of Object.entries(packages)) {
    const directory = join(dist, 'packages', item.id);
    mkdirSync(directory, { recursive: true });
    for (const file of item.files) {
      const source = file === 'LICENSE' ? file : file === 'plugin.wasm'
        ? join(process.env.RUNNER_TEMP, 'example-components', `${name}.wasm`)
        : join(item.directory, file);
      mkdirSync(dirname(join(directory, file)), { recursive: true });
      copyFileSync(source, join(directory, file));
    }
    writeFileSync(join(directory, 'config.json'), '{"format_version":1}\n');
    validateManifest(item, json(join(directory, 'plugin.json')));
    if (name === 'google-antigravity') {
      const asset = join(directory, 'image-wire.json');
      const provider = json(join(directory, 'plugin.json')).contributions.providers[0];
      assert.deepEqual(Object.keys(json(asset)), [item.id]);
      assert.equal(provider.config_schema.$defs['image-wire-asset'].const, hash(readFileSync(asset)));
    }
    if (item.files.includes('plugin.wasm')) {
      assert.equal(readFileSync(join(directory, 'plugin.wasm')).subarray(0, 8).toString('hex'), '0061736d0d000100');
    }
  }
}

function candidate() {
  const wasm = readFileSync(join(process.env.RUNNER_TEMP, 'example-components/policy-rewrite.wasm'));
  assert.equal(wasm.subarray(0, 8).toString('hex'), '0061736d0d000100');
  writeJson(join(process.env.RUNNER_TEMP, 'example-components/policy-rewrite-candidate.json'), {
    format_version: 1, plugin_id: 'example-policy-rewrite', source_revision: sourceRevision(),
    source_wat_sha256: hash(readFileSync('examples/plugins/policy-rewrite/plugin.wat')),
    wit_sha256: hash(readFileSync('wit/token-center.wit')), wasm_sha256: hash(wasm),
    wasm_tools_version: '1.252.0',
    acceptance_scope: 'Compiled component and direct core ABI checks only; not host-verified or signed.',
    host_verified: false, signed: false,
  });
}

function publicationScope(scope, event, eligible) {
  assert(['all-compatible', 'native-providers', 'cursor-read', 'claude-code-wire'].includes(scope), 'unknown example release scope');
  if (scope === 'all-compatible') return eligible;
  if (scope === 'claude-code-wire') {
    assert.equal(event, 'workflow_dispatch', 'Claude release requires workflow_dispatch');
    assert(eligible.includes(scope), 'The pinned host must accept Claude before signing.');
    return [scope];
  }
  if (scope === 'cursor-read') {
    assert.equal(event, 'workflow_dispatch', 'Cursor release requires workflow_dispatch');
    assert(eligible.includes(scope), 'The pinned host must accept Cursor before signing.');
    return [scope];
  }
  assert.equal(event, 'workflow_dispatch', 'native provider release scope requires workflow_dispatch');
  const nativeProviders = ['codex-provider', 'kimi-provider'];
  assert(
    nativeProviders.every(name => eligible.includes(name)),
    'The pinned official host must accept both native provider packages before signing.',
  );
  return nativeProviders;
}

function verifyReleaseScope() {
  // Eligibility is derived from the pinned host by review(). These inputs
  // exercise the release selector without conferring host acceptance.
  const eligible = ['preferred-account', 'kimi-provider', 'model-guard', 'codex-provider', 'codex-client'];
  assert.throws(() => publicationScope('claude-code-wire', 'workflow_dispatch', eligible), /must accept Claude/);
  const withClaude = [...eligible, 'claude-code-wire'];
  assert.throws(() => publicationScope('claude-code-wire', 'pull_request', withClaude), /requires workflow_dispatch/);
  assert.deepEqual(publicationScope('claude-code-wire', 'workflow_dispatch', withClaude), ['claude-code-wire']);
  assert.throws(() => publicationScope('cursor-read', 'workflow_dispatch', eligible), /must accept Cursor/);
  assert.throws(() => publicationScope('cursor-read', 'pull_request', [...eligible, 'cursor-read']), /requires workflow_dispatch/);
  assert.deepEqual(publicationScope('cursor-read', 'workflow_dispatch', [...eligible, 'cursor-read']), ['cursor-read']);
  assert.deepEqual(publicationScope('all-compatible', 'pull_request', eligible), eligible);
  assert.deepEqual(publicationScope('native-providers', 'workflow_dispatch', eligible), [
    'codex-provider', 'kimi-provider',
  ]);
  for (const missing of ['codex-provider', 'kimi-provider']) {
    assert.throws(
      () => publicationScope('native-providers', 'workflow_dispatch', eligible.filter(name => name !== missing)),
      /must accept both native provider packages/,
    );
  }
  assert.throws(
    () => publicationScope('native-providers', 'pull_request', eligible),
    /requires workflow_dispatch/,
  );
}

function review() {
  requireTrust();
  const revision = sourceRevision();
  const contracts = hostContracts(publicationHostDirectory());
  if (contracts.claudeProvider) {
    execFileSync('sha256sum', ['--check', join(process.env.RUNNER_TEMP, 'claude-accepted.sha256')]);
  }
  for (const [flag, supported] of Object.entries(hostContractFlags(contracts))) {
    assert.equal(String(supported), process.env[flag]);
  }
  const hostRevision = trust.host_source_revision;
  mkdirSync(join(dist, 'review'), { recursive: true });
  mkdirSync(join(dist, 'archives'), { recursive: true });
  const checksums = [];
  const eligible = [];
  for (const [name, item] of Object.entries(packages)) {
    const directory = join(dist, 'packages', item.id);
    const manifest = json(join(directory, 'plugin.json'));
    validateManifest(item, manifest);
    const files = packageHashes(item, directory);
    const contractReady = item.cursorCatalog ? contracts.cursorRead : item.contextOnly ? contracts.contextOnly
      : item.metadataContract ? contracts[item.metadataContract.host] : true;
    const acceptance = declaredHostAcceptance(item);
    if (contractReady) eligible.push(name);
    else if (item.cursorCatalog) {
      console.log(`::notice::${item.id} ${manifest.version}: assembly only; the pinned host must support catalog, period usage, polling and source import before publication.`);
    }
    else if (item.metadataContract) {
      console.log(`::notice::${item.id} ${manifest.version}: assembly only; the pinned host lacks ${item.metadataContract.host}. Host acceptance and publication are excluded.`);
    }
    const evidence = {
      format_version: 1, package: name, plugin_id: item.id, version: manifest.version,
      source_revision: revision, intended_oci_source: item.source, files,
      host_source_revision: hostRevision, host_verification_run: trust.verification_run,
      host_reference: trust.host_reference,
      host_acceptance: !contractReady ? []
        : acceptance ? [acceptance]
          : name === 'soonest-reset' ? ['first_party_soonest_reset', 'soonest_reset_real_gateway']
            : ['example_publication'],
      acceptance_scope: contractReady
        ? 'Real MTC host/component contract fixture; no live supplier login, quota fetch or paid inference.'
        : 'Unsigned package assembly only; the pinned official host does not support the declared contract.',
      signed: false,
    };
    writeJson(join(dist, 'review', `${item.id}.json`), evidence);
    const archive = `${item.id}-${manifest.version}.tar.gz`;
    execFileSync('tar', ['-czf', join(dist, 'archives', archive), '-C', directory, ...item.files]);
    checksums.push(`${hash(readFileSync(join(dist, 'archives', archive))).slice(7)}  ${archive}`);
  }
  writeFileSync(join(dist, 'archives/SHA256SUMS'), `${checksums.join('\n')}\n`);
  assert(process.env.GITHUB_OUTPUT, 'GitHub output file is required');
  const publicationPackages = publicationScope(
    process.env.EXAMPLE_RELEASE_SCOPE ?? 'all-compatible', process.env.GITHUB_EVENT_NAME, eligible,
  );
  appendFileSync(process.env.GITHUB_OUTPUT, `publication_packages=${JSON.stringify(publicationPackages)}\n`);
}

function select() {
  const item = selectedPackage();
  const evidence = json(join(dist, 'review', `${item.id}.json`));
  const directory = join(dist, 'packages', item.id);
  assert.equal(evidence.source_revision, sourceRevision());
  assert.equal(evidence.plugin_id, item.id);
  assert.equal(evidence.intended_oci_source, item.source);
  assert.equal(evidence.host_source_revision, trust.host_source_revision);
  requireDeclaredHostAcceptance(item, evidence);
  assert.deepEqual(evidence.files, packageHashes(item, directory));
  validateManifest(item, json(join(directory, 'plugin.json')));
  const destination = join(process.env.RUNNER_TEMP, 'plugin-package');
  mkdirSync(destination);
  for (const file of [...item.files, 'config.json']) {
    mkdirSync(dirname(join(destination, file)), { recursive: true });
    copyFileSync(join(directory, file), join(destination, file));
  }
  copyFileSync(join(dist, 'review', `${item.id}.json`), join(process.env.RUNNER_TEMP, 'plugin-build.json'));
  environment({ PLUGIN_ID: item.id, PLUGIN_SOURCE: item.source, SIGNING_IDENTITY: identity, SIGNING_ISSUER: issuer });
}

function push() {
  const item = selectedPackage();
  assert.equal(process.env.GITHUB_REPOSITORY, repository);
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/master');
  requireDeclaredHostAcceptance(item, json(join(process.env.RUNNER_TEMP, 'plugin-build.json')));
  const args = ['push', `${item.source}:sha-${sourceRevision()}-run-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`,
    '--artifact-type', artifactType, '--config', `config.json:${configType}`,
    '--annotation', `org.opencontainers.image.source=https://github.com/${repository}`,
    '--annotation', `org.opencontainers.image.revision=${sourceRevision()}`,
    ...item.files.map(name => `${name}:${mediaType(name)}`), '--format', 'json'];
  const result = execFileSync('oras', args, { cwd: join(process.env.RUNNER_TEMP, 'plugin-package'), encoding: 'utf8' });
  const value = JSON.parse(result);
  assert.match(value.digest ?? '', /^sha256:[0-9a-f]{64}$/);
  writeFileSync(join(process.env.RUNNER_TEMP, 'plugin-push.json'), result);
  environment({ PLUGIN_DIGEST: value.digest });
}

function release() {
  requireTrust();
  const item = selectedPackage();
  for (const [key, expected] of Object.entries({ PLUGIN_ID: item.id, PLUGIN_SOURCE: item.source, SIGNING_IDENTITY: identity, SIGNING_ISSUER: issuer })) assert.equal(process.env[key], expected);
  const digest = process.env.PLUGIN_DIGEST;
  assert.match(digest ?? '', /^sha256:[0-9a-f]{64}$/);
  const root = process.env.RUNNER_TEMP;
  const read = path => readFileSync(join(root, path));
  const raw = read('plugin-oci-manifest.json');
  assert.equal(hash(raw), digest);
  const oci = JSON.parse(raw);
  assert.equal(oci.schemaVersion, 2);
  assert.equal(oci.mediaType, 'application/vnd.oci.image.manifest.v1+json');
  assert.equal(oci.artifactType, artifactType);
  assert.equal(oci.annotations['org.opencontainers.image.source'], `https://github.com/${repository}`);
  assert.equal(oci.annotations['org.opencontainers.image.revision'], sourceRevision());
  assert.equal(oci.config.mediaType, configType);
  assert.equal(oci.config.digest, hash(read('plugin-package/config.json')));
  assert.equal(oci.config.size, read('plugin-package/config.json').length);
  assert.equal(oci.layers.length, item.files.length);
  const build = json(join(root, 'plugin-build.json'));
  assert.equal(build.source_revision, sourceRevision());
  assert.equal(build.host_source_revision, trust.host_source_revision);
  requireDeclaredHostAcceptance(item, build);
  if (item.metadataContract) {
    assert.deepEqual(
      readdirSync(join(root, 'plugin-install', item.id)).sort(),
      [...item.files, '.mtc-oci-install.json'].sort(),
    );
  }
  const manifest = json(join(root, 'plugin-package/plugin.json'));
  validateManifest(item, manifest);
  const files = item.files.map(name => {
    const bytes = read(`plugin-package/${name}`);
    const matches = oci.layers.filter(layer => layer.annotations?.['org.opencontainers.image.title'] === name);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].mediaType, mediaType(name));
    assert.equal(matches[0].digest, hash(bytes));
    assert.equal(matches[0].size, bytes.length);
    assert.equal(build.files[name], hash(bytes));
    assert.deepEqual(read(`plugin-install/${item.id}/${name}`), bytes);
    return { name, digest: hash(bytes), size: bytes.length, media_type: mediaType(name) };
  });
  const installed = json(join(root, 'plugin-installation.json'));
  for (const [key, expected] of Object.entries({ id: item.id, version: manifest.version, source: item.source, digest })) assert.equal(installed[key], expected);
  const receipt = json(join(root, `plugin-install/${item.id}/.mtc-oci-install.json`));
  for (const [key, expected] of Object.entries({ format_version: 1, signature_policy: 'cosign-keyless', source: item.source, digest })) assert.equal(receipt[key], expected);
  const signatures = json(join(root, 'plugin-signature-verification.json'));
  assert(Array.isArray(signatures) && signatures.some(entry => entry.critical?.image?.['docker-manifest-digest'] === digest));
  writeJson(join(root, 'plugin-release.json'), {
    format_version: 1, plugin_id: item.id, version: manifest.version,
    reference: `${item.source}@${digest}`, git_sha: sourceRevision(),
    workflow_run: `https://github.com/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}`,
    signature: { policy: 'cosign-keyless', issuer, identity },
    installer_reference: `${trust.installer_repository}@${trust.installer_digest}`,
    installer_source_revision: trust.installer_source_revision,
    installer_verification_run: trust.verification_run,
    host_reference: trust.host_reference, host_source_revision: trust.host_source_revision,
    files, host_acceptance: build.host_acceptance, installation_verified: true,
    manifest_verified_by: 'MTC official install-plugin-oci',
    registry_access: 'workflow-token; verify anonymous content and signature access before production installation',
    acceptance_scope: build.acceptance_scope,
  });
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Signed ${item.id}\n\nReference: \`${item.source}@${digest}\`\n\nIdentity: \`${identity}\`\n\nIssuer: \`${issuer}\`\n\nOfficial installer clean installation and pinned host fixtures passed. Live provider authorization and inference remain separate operator acceptance.\n`);
}

const commands = {
  resolve: resolveTrust, 'verify-pins': verifyPins, 'detect-host-contracts': detectHostContracts,
  'verify-release-scope': verifyReleaseScope,
  'prepare-model-guard-fixture': prepareModelGuardFixture, candidate, assemble, review, select, push, release,
};
assert(Object.hasOwn(commands, process.argv[2]), 'unknown example publication command');
await commands[process.argv[2]]();
