# Codex provider forwarding and refresh

The package defines the form exchange used to refresh an existing `openai-codex`
account. The host validates the package declaration and account binding, sends
the exchange through its existing OAuth executor, and rotates the credential
under the same account generation checks. The package has no component and does
not receive tokens or request bodies.

Install only by a verified OCI digest, with a host and official installer that
support both declarations. Installing a package does not bind any account.
The `managed-oauth-refresh-v1` binding remains independent of forwarding.

Version 1.2 declares which optional Responses fields to omit on HTTP requests
and the Responses v2 WebSocket negotiation and continuation error metadata.
The HTTP omission policy cannot relax host privacy or token reservations.
A POST-only 1.1 binding cannot authorize an upgrade on a host requiring
explicit WebSocket permission. On a host supporting Codex
forwarding, a global operator can bind `config.provider_forward` to the exact
`package_id` and `package_digest` or remove it with `null`. The plan approves
the host-selected Responses POST before HTTP dispatch or WebSocket adaptation.
The host owns the upgrade, request identity, session, authorization, payload,
retry and accounting. No static headers are added. Device login is unchanged.
