# Codex client compaction policy

`codex-client` is an independent signed declaration for Codex Responses v2
context compaction. It provides the summary instruction used when a compatible
host bridges a client compaction trigger through regular Responses streaming.

The package contains a static manifest and documentation. It has no Wasm
component, host capability, network access, provider, OAuth recipe, forwarding
rule, or account binding. The package never receives conversation text or
credentials. The host owns summary request construction, streaming, checkpoint
encoding, restoration, and all authentication and accounting.

The manifest declares:

```json
{
  "client_compaction": {
    "protocol": "responses_v2",
    "developer_as_system_models": ["kimi-k3.1-pro", "GLM-5.3"],
    "omit_unreferenced_tool_search_models": ["kimi-k3", "kimi-k3-256k", "kimi-k3.1-pro", "kimi-k3.1-pro-highspeed"],
    "summary_instruction": "You are performing a CONTEXT CHECKPOINT COMPACTION. ..."
  }
}
```

Install only by a verified OCI digest with an official installer and host that
validate `contributions.client_compaction`. Installing the package does not
change provider or account configuration. On a supporting host, an authorized
operator activates the verified client policy in the host catalog.
Dedicated compact endpoints keep precedence
when the account has one.

Publish version 1.1.2 only after a signed host supports both model lists.
For exact entries in `omit_unreferenced_tool_search_models`, the host omits
unused `tool_search` declarations in `tools` and `additional_tools`. Required
or explicit search choices, search history and unresolved references prevent
omission. A function named `tool_search` is not a built-in search declaration.
This list is independent of `developer_as_system_models` and applies to native
HTTP Responses, not to the host's Responses-to-Chat conversion.

The instruction guides **new** summaries. It cannot decode an existing
foreign checkpoint or rewrite a saved session. A compatible host must carry
readable summaries forward as untrusted history and keep tool/result pairs.
Opaque-only checkpoints and active unsupported tools require an authorized
native route or an explicit incompatibility error, never silent removal.

For compatible HTTP Responses requests selecting this plugin, the host maps
developer messages to system messages only for the exact upstream IDs listed.
Message order, content, tool calls and results are preserved. Native GPT
requests are unchanged.

The package can be installed without `codex-provider` or any subscription
package. Provider forwarding and OAuth refresh remain independently bound by
their own signed declarations.
