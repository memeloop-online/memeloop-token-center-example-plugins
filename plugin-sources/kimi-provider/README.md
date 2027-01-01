# Kimi provider

Version 1.4 supplies `model_catalog` for both supported coding protocols.
Model IDs, context sizes and output limits come from the account's pinned
package. Update the host and installer before activating this digest. An
unavailable catalog leaves the last successful snapshot marked stale.

The forwarding profile also supplies a signed `quota_windows` mapping.
The host reads the existing [Kimi Code usage response](https://github.com/MoonshotAI/kimi-cli/blob/main/src/kimi_cli/ui/shell/usage.py)
locally: `usage` defaults to a week and `limits` entries can carry `detail`
and window metadata. A duration of 300 with no unit retains the five-hour
default. Exact total or monthly labels are classification rules, not a promise
that those windows exist. An explicit one-month window uses the supplier's reset,
never a fixed number of days. Missing allowances stay unknown. Updating the
account's verified forwarding digest selects the mapping; it grants no extra
network destinations. The signed mapping opts eligible accounts into background
quota refresh even without a routing strategy. Only explicitly exhausted totals
or calendar months with no conflicting scope can lower account preference.
The host retains exhausted accounts as fallbacks and expires this ordering with
the observation or supplier reset.

Version 1.2 enables inference of a missing tool result ID for one pending call
and reuse of prior reasoning within the same Chat history. The host applies
these rules locally, including after a Responses-to-Chat conversion.
The signed alias table authorizes wire spellings for the standard and high-speed
coding tiers separately. It cannot redirect a request to another priced model.

The package supplies the static request headers, the exact Kimi concurrency
refusal pattern, and the OAuth refresh form for `kimi-oauth` accounts. It has no
Wasm component. The host owns credentials, device identity, destinations,
request and response streams, and retry decisions. It treats a matching 403 as
evidence; its existing safety checks still decide whether to retry.

Install by verified OCI digest with an official installer and host that support
both declarations. Approve and activate the package in the application. Then an
authorized operator can bind forwarding under `config.provider_forward` and
refresh under `oauth_refresh_binding` in the existing account update API. These
bindings are independent: enabling forwarding does not authorize renewal. The
refresh binding selects `kimi-refresh-v1`; the host adds the account's device
identity and refresh token and uses its existing lease and send checks. Device
login stays with the host.
