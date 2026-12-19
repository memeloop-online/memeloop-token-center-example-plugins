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
    "summary_instruction": "You are performing a CONTEXT CHECKPOINT COMPACTION. ..."
  }
}
```

Install only by a verified OCI digest with an official installer and host that
validate `contributions.client_compaction`. Installing the package does not
change provider or account configuration. On a supporting host, an authorized
operator selects the installed `codex-client` package through the account's
`responses_summary_plugin` setting. Dedicated compact endpoints keep precedence
when the account has one.

The package can be installed without `codex-provider` or any subscription
package. Provider forwarding and OAuth refresh remain independently bound by
their own signed declarations.
