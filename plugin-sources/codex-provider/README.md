# Codex provider forwarding and refresh

The package defines the form exchange used to refresh an existing `openai-codex`
account. The host validates the package declaration and account binding, sends
the exchange through its existing OAuth executor, and rotates the credential
under the same account generation checks. The package has no component and does
not receive tokens or request bodies.

Install only by a verified OCI digest, with a host and official installer that
support all declarations. Installing a package does not rewrite accounts.
The 1.4 device recipe binds new logins at creation. Previously unbound native
accounts adopt the sole approved device recipe on successful refresh.
The `managed-oauth-refresh-v1` binding remains independent of forwarding.

Version 1.3 declares `model-catalog-refresh-v1`. Activating the verified
package schedules host discovery for all active `openai-codex` accounts,
including existing accounts. No account credential or catalog data enters
the package. Existing snapshots, attempt timestamps and leases stay in place.
Activate the new package with the supporting host before enabling its worker.
Removing the grant stops future scheduled batches without deleting snapshots.

Version 1.4 declares the response-scoped WebSocket control and acknowledgement
mapping. It requires a host with `provider_forward.websocket.control` support.
The host compiles the signed metadata once and forwards controls only over
the current authenticated WebSocket. No per-frame component call is needed.

Version 1.4.1 adds `omit_reasoning_content: true` to the existing
`omit_response_options` rule for `openai-codex` requests. A supporting host
omits replayed reasoning content without copying the reasoning text into the
summary. The rule applies only to the Codex upstream.

Version 1.4.2 adds `omit_indexed_reasoning_refs: true` to the same rule.
During replay, a supporting host removes `reasoning` items whose
`encrypted_content` is a canonical 8-4-4-4-12 hyphenated UUID followed by `-`
and a decimal index. It preserves other opaque ciphertext and all message and
tool items. The rule applies only to the Codex upstream.

Version 1.4.3 retires idle upstream WebSockets after 59 minutes, one minute
before the provider's connection limit. Active turns finish normally. A new
standalone turn opens a fresh socket; a continuation on a retired socket uses
the existing `previous_response_not_found` recovery path.

## Upgrade and rollback

1. Keep the signed `codex-provider` 1.4.2 reference (`OLD`) and the verified
   1.4.3 reference (`NEW`) in a private change record. Both must be immutable
   OCI digests from `ghcr.io/memeloop-online/mtc-codex-provider`. Require a
   trusted host and installer with `model-catalog-refresh-v1` support and the
   official host acceptance receipt before switching. Never substitute a tag.
2. Stop admitting new device logins before changing the host or grant.
   Keep the current worker, host and package together while pending sessions
   finish or expire. Allow ready sessions to commit through the same worker,
   even after the user-code deadline. Confirm every ready session is consumed
   or terminal and every pending session has completed or expired. Resolve
   unknown exchanges without resending the code. Do not switch with a backlog.
   Stage the new control plane with application plugin revisions enabled.
   Drain affected forwarding traffic and OAuth work before changing the active
   grant. Wait for in-flight refresh receipts to finish. Keep the previous
   inventory available for rollback. Activate the verified `NEW` grant.
3. For each account with a refresh pin to `OLD`, use the global provider
   operator's `PUT /internal/v1/upstreams/{id}` with the current name, tenant
   external ID and `expected_updated_at`. Omit `config`. Set
   `oauth_refresh_binding` to `package_id=codex-provider`,
   `recipe_id=codex-refresh-v1`, `package_digest=NEW`,
   `migrate_from_digest=OLD` and the current `expected_credential_generation`.
   This replaces both existing same-package pins in one transaction without
   changing the credential generation, token material or proxy. An account
   with only forwarding uses the ordinary complete configuration update with
   `config.provider_forward.package_digest=NEW`; never add a missing grant.
   Unbound accounts need no write. Check receipts and save the new revisions
   privately. On conflict, reload and reconcile before resuming.
4. Check that migrated generations and proxy metadata are unchanged. Confirm
   successful snapshots and forwarding/refresh pins before routing traffic.
   Before rolling workers, compare the active head at `GET /internal/v1/plugin-runtime`
   with the approved publication receipt and confirm that the inventory contains
   `codex-provider` 1.4.3 at `NEW`. Stop the rollout on a missing or different
   revision. `MTC_REQUIRED_MODEL_CATALOG_DRIVERS=openai-codex` enables an alert
   for a missing grant; it does not prevent unrelated worker or API duties.
   Verify a scheduled attempt before retiring the previous deployment.
5. To roll back, drain the affected paths, restore the `OLD` grant on the
   migration-capable control plane, reverse `OLD` and `NEW` in step 3 using
   current revisions, and repeat the snapshot checks. Restore the previous
   worker and host together before reopening logins. Version 1.4.2 restores
   the previous WebSocket reuse policy.

Version 1.2 declares which optional Responses fields to omit on HTTP requests
and the Responses v2 WebSocket negotiation and continuation error metadata.
The HTTP omission policy cannot relax host privacy or token reservations.
A POST-only 1.1 binding cannot authorize an upgrade on a host requiring
explicit WebSocket permission. On a host supporting Codex
forwarding, a global operator can bind `config.provider_forward` to the exact
`package_id` and `package_digest` or remove it with `null`. The plan approves
the host-selected Responses POST before HTTP dispatch or WebSocket adaptation.
The host owns the upgrade, request identity, session, authorization, payload,
retry and accounting. No static headers are added.
