# Cursor account reads

The import-free component keeps the 0.1.0 catalog export. It orders and
deduplicates public model IDs by returning indexes into the host projection.
Version 0.2.0 also declares `period_usage`. The second export decodes numeric
personal plan evidence: current period end, optional plan end (epoch ms),
included spend and limit, and total, Auto and API usage percentages. It prefers
reported usage, otherwise computes the included ratio when both amounts are
valid. Unknown values stay absent. No currency, token or reset entitlement is
inferred.

The manifest owns provider registration, account schemas, OAuth endpoints,
the PKCE query parameters, pending status, token fields, ordered identity
selectors, refresh exchange, Connect paths, client headers and protobuf field
numbers. Only the host sees the verifier and token response. The host owns
credential custody, identity checks, transport, field isolation and caching.
Neither export receives raw responses, credentials or
account identifiers. This package does not implement AgentService inference.

Polling and rotation prefer `accountId`, `account.id`, `userId`, then `user.id`
over a token subject. An imported store instead requires a JWT subject and an
explicit expiry, ignoring other local settings. The host rejects identity
changes and retains the previous refresh token when the response omits it.
The persisted lifecycle, source binding, account ID and credential generation
are not rewritten when installing this package.

Package `plugin.wasm` alongside `plugin.json`. Use a host that accepts both
operations. Activate the verified package before switching the host. The
provider keeps the existing `cursor` driver and adopts unpinned accounts with
the same configured origin. Existing `model_catalog_binding` digest pins
must be updated by an operator. A 0.1.0 reader alone has no provider
declaration and cannot register accounts on a provider-externalized host.
