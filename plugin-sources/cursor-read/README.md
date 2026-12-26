# Cursor account reads

The import-free component keeps the 0.1.0 catalog export. It orders and
deduplicates public model IDs by returning indexes into the host projection.
Version 0.2.0 also declares `cursor_quota`. The second export decodes numeric
personal plan evidence: current period end, optional plan end (epoch ms),
included spend and limit, and total, Auto and API usage percentages. It prefers
reported usage, otherwise computes the included ratio when both amounts are
valid. Unknown values stay absent. No currency, token or reset entitlement is
inferred.

The host owns OAuth, account identity, RPC transport, wire field isolation,
plan names and caching. Neither export receives raw responses, credentials or
account identifiers. This package does not implement AgentService inference.

Package `plugin.wasm` alongside `plugin.json`. Use a host that accepts both
operations. Activate the verified package and explicitly bind its package ID
and OCI digest in the account's `model_catalog_binding` for quota reads.
An existing digest pin must be updated by the operator after an upgrade.
