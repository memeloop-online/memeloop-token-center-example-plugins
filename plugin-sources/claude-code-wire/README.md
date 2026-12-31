# Claude request privacy plugin

[中文说明](README.zh-CN.md)

This MTC plugin removes the optional `metadata.user_id` tracking field from outbound Anthropic Messages requests. It preserves model selection, system instructions, messages, tools, and unknown protocol fields. Requests without the field retain their exact original bytes. It does not add client fingerprints, billing markers, session identifiers, or headers.

The plugin declares no capabilities and performs no network, filesystem, logging, or storage calls. It receives only the request already supplied by the gateway. It cannot stop telemetry sent directly by a client through a different connection, or remove secrets from the user's prompts.

The verified manifest designates `x-claude-code-session-id` as a conversation hint, below explicit conversation and thread IDs. Only `anthropic-claude` can receive the four listed inbound client headers (session, agent, parent agent and client extension). The gateway never passes their values to the component. Telemetry, analytics and undeclared client extensions are excluded.

## Configuration

Both options default to `true`:

| Option | Behavior |
| --- | --- |
| `enabled` | Enable request privacy processing. Disable for exact pass-through. |
| `remove_user_id` | Remove `metadata.user_id`. Disable when the client explicitly requires that field. |

Unknown configuration fields and malformed JSON return a generic error without echoing input.

## Login and installation

Version 1.3.0 contributes `anthropic-claude` for a user's own Claude Code subscription.
Connect accounts using the plugin's OAuth flow. The host handles manual PKCE, identity checks, refresh, revocation, model pagination
and Responses translation through Anthropic Messages. Anthropic receives inference
content; removing `metadata.user_id` does not guarantee zero leakage.

OAuth login belongs to MTC's account connection flow and must be approved by the account owner. The plugin neither receives nor manages subscription credentials. Removing metadata does not establish account entitlement or guarantee that an upstream accepts a request.

Use `plugin.wasm` and `plugin.json` from the same reviewed CI artifact or release. Validate against the target MTC version in an isolated environment before enabling it for an account. Do not combine old fingerprint-rewriting builds or manifests with this component.

Unsigned CI archives are for review only. The protected master workflow
`publish-examples.yml` can sign `ghcr.io/memeloop-online/mtc-claude-code-wire`
only after the pinned official host accepts the exact assembled package. Use the
digest and workflow identity from its clean-install release descriptor. The
standalone repository's historical signatures do not authorize this source.
