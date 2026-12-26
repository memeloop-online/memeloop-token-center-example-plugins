# Health service-data runtime contract

The manifest selects the real Rust Wasm component in `component/` through
`component_adapter`. The Node runtime remains a reference implementation and
Pages remains a separate public snapshot. The installed UI reads the host
service-data envelope.

## Configuration and authority

`createRuntimeCollector(config, authority, fetch)` is exported from the server
package. `config.sources` is required and nonempty, with no implicit default
registry. Each source declares ID, label, HTTPS page/data/robots URLs, exact data
path, observation lifetime, and one versioned normalizer: `codexradar_four_v1`,
`deepswe_v1`, `aixhan_v1`, or `frontierphysics_v1`. Unknown selectors fail closed.

Authority comes from the verified manifest, never browser or tenant input.
The plugin is `mtc-health-intelligence`; its endpoint groups are listed below.
Every configured origin must already be in the signed HTTP capability.
Configuration cannot grant network authority. Page, data and robots URLs share
an origin; credentials, queries, fragments and redirects are rejected. Robots
denial/unavailability blocks data collection.

The injected transport receives public GET requests, fixed Accept/User-Agent,
omitted credentials, and an abort signal. Operator tokens, tenant secrets,
provider credentials and OAuth state cannot enter configuration or headers.
DNS pinning and public-destination enforcement remain host responsibilities.

## Isolation, timeout and failure cache

Each collector owns its registry, in-flight work, last-good data and negative
cache. Recreate it on configuration/authority revision; never reuse it between
tenant-specific feeds. Public global source records contain no tenant data.
Host durable cache identity includes runtime revision, plugin ID, endpoint ID
and endpoint contract revision. Every API read checks `plugins:read`, endpoint
`metrics:read`, and the service tenant restriction before reading cache. API
responses are private/no-store; service credentials never travel upstream.

Runtime transport uses a 4000 ms per-request timeout, zero automatic retries,
and 1 MiB data body cap. Success caches for 300 seconds. Failure caches for 30
seconds, including forced reads; concurrent reads share work. Failure retains
last-good rows and original timestamps as stale. Without last-good data it
returns error/empty rows. Recovery clears negative cache. Private transport
exception text is discarded.

The UI verifies plugin/endpoint provenance and propagates host stale/unavailable
state even if embedded records say `ok`. Refresh reads cache; it does not execute
collection, bypass backoff or refresh successful collection timestamps.

The pinned host `4c3cb9acb06f86cfdcdfd319b1cfcf1cd924fbdc` omits
`provenance.freshness`. Its `partial`, `source` and millisecond `fetched_at`
fields remain supported: network/cache success displays its records, partial or
stale-cache results retain records as stale, and manifest fallback is unavailable.
Legacy collection times older than twenty minutes or beyond the existing clock
skew allowance downgrade to stale. Explicit modern freshness takes precedence
over this legacy inference; identity checks apply to both response shapes.

## Component ABI and release boundaries

The host already supports `memeloop:token-center@0.2.0`, world
`service-data-plugin`, with `service-data-v1.collect(collector-id, config-json)`
and `normalize(normalizer-id, config-json, collected-json)`. Manifest endpoint
`component_adapter` selects collector/normalizer/config. Host HTTP returns an envelope
with status, headers and `body_base64`. Collect and normalize share one host
execution deadline and body cap. No additional host API or SDK major is needed.

The component accepts only the exact approved configuration in
`component/sources.json`, also embedded in the signed manifest. HTTP uses
fixed public GET/HEAD headers and no automatic retries. HEAD is restricted to the exact robots endpoints: successful HTML metadata and 404/410 skip the robots body, text robots use GET with the existing 65KiB limit, and HEAD 405/501 falls back to bounded GET. Other HEAD failures remain source errors. Robots and data requests for all
the sources and normalization share the host execution deadline; endpoint
`timeout_millis` is 30000, further bounded by the host execution timeout. Ordinary request, robots, JSON and normalization failures are isolated per source with a fixed error code, empty rows and unknown (empty) fetchedAt. Successful sources retain their actual HTTP Date and rows. All sources failing returns an error, preserving the host's durable last-good endpoint snapshot; Wasm traps also remain whole-call failures. Collection emits compact records, with up to 24 probe rows, 64 Radar or FrontierPhysics configurations, or 128 DeepSWE configurations. Normalize validates source order, dates, safe errors and canonical bounded rows.

DeepSWE uses the [v1.1 leaderboard](https://deepswe.datacurve.ai/artifacts/v1.1/leaderboard-live.json)
linked by the [official site](https://deepswe.datacurve.ai/). Its `generated_at`
is the generation time of the board, not the latest job's finish time, a
[changelog](https://deepswe.datacurve.ai/changelog) date or a successful collection.
If absent the time remains unknown. A board older than 30 days remains visible
as old even after a successful fetch. Each record represents one configuration;
the chart ranks the returned configurations independently for each metric before
showing the top twelve. An oversized board fails that source rather than
silently dropping lower pass-rate configurations from the cost and Pass@4 rankings.
The Wasm reader stops when a 129th entry is encountered, before decoding that
entry. Non-object entries count against the bound and do not trigger a retry
through an unbounded JSON tree.

The verify workflow replays the same live Radar and AixHan responses with
80, 96 and 128 DeepSWE configurations. It keeps all published configurations
and adds marked copies of complete rows in a temporary directory only. If the
board already exceeds a target, that case keeps all published rows. Each
case gets a fresh instance and the same shared collect/normalize budget.
`health-growth-evidence.json` records the measured fuel and input sizes; each
supported growth case must leave at least 10% fuel. A separate 1 MiB array
of tiny entries must fail only DeepSWE and preserve both companion outputs.
These are measured workloads, not guarantees for arbitrary upstream shapes.

The WIT has no clock import. The component requires a valid upstream HTTP Date
for each successful data response and uses it for embedded `fetchedAt`; the
host envelope's `fetched_at` remains the authoritative collection time. Missing
Date fails closed. Upstream Date is not proof of local completion time. The UI
continues to evaluate source observation age and host freshness separately.

The existing verify workflow builds the actual component, executes it in
Wasmtime with 100,000,000 fuel, 32 MiB memory and a 30,000 ms epoch/HTTP deadline
per endpoint. Collect and normalize share one store without resets. CI replays
the same public Radar and AixHan responses alongside DeepSWE at 80, 96 and
128 configurations. Only extra configurations are synthetic; original rows,
timestamps and ranks by each selected metric are checked. Each endpoint must
retain at least 10% fuel in every growth case. A separate 1 MiB small-object
array must return `invalid_payload` without affecting either companion feed.
The decoder stops on the presence of entry 129, including for mixed arrays;
it never retries the board as a generic JSON tree. The HTTP envelope is still
decoded in full. Other legal-size payloads can exhaust an endpoint's budget.
Scenarios cover mixed-offset latest-observation ordering,
robots denial with zero data calls, malformed base64, missing Date, HTML, HTTP
status and redacted transport failures. CI compares normalized rows with the Node
reference, and checks WIT equality against the pinned host. The exact manifest, fallback
and component output are checked against authoritative host/installer schemas
using their pinned JSON Schema engine. These schema checks are not an official
signed-install receipt. Installer trust pins verified master artifact run
39623307318, source 48231e8409528d10072d2ca695ea4a2657dc17c7, with actual
Cosign v3.1.4. Its installer OCI index is pinned by digest; official image
SBOM/provenance verification is separate from the plugin package signature. The publish
workflow packages those Wasm bytes, signs the exact OCI digest, and reinstalls
with the official pinned installer on a GitHub Actions runner. Component build
and release evidence include the Wasm digest. No local build/install is needed.

A PR CI artifact is an unsigned review package. Signed publication requires the
existing master-only publish workflow after reviewed merge. That gate is not
executed by this PR. Fixture execution does not verify live collection within the host deadline. Exact signed
artifact installation, live source collection, deadline suitability and cache
failure/recovery verification remain preproduction acceptance boundaries.


FrontierPhysics reads the published audited leaderboard at
[BenchFlow](https://www.benchflow.ai/frontierphysics). The collector accepts
`text/html` only for this fixed endpoint, reads the visible audited board
without executing scripts, verifies the advertised row count and units, and
rejects partial or duplicate configurations. The figures preserve Overall pass
rate, the published 95% interval half-width, and the audit's calendar date.
Scheduled runs and the task count describe the evaluation design. The site
excludes infrastructure failures from scoring, so scheduled runs are not a
scored denominator. The fixture uses synthetic names and numbers. The
FrontierPhysics task repository's code license does not establish a license for
the website; the plugin links to the source and does not package its HTML.


The installed UI reads three independent service-data endpoints.
`health-intelligence` serves Radar and AixHan. `deepswe` and `frontierphysics`
each serve one leaderboard with their own refresh lease, deadline, cache entry
and failure backoff. The UI displays each result as soon as it arrives.
The old combined three-source collector is retained for parity checks but is
not selected by the manifest. The public Pages snapshot still aggregates all sources.


Codex Radar uses its public four-task results feed. The adapter accepts a completed
round with all declared configurations present and returns the published combined
and pelican task scores on their own 0–100 scales. The scoring protocol, round,
author test interval, and score snapshot time accompany each configuration.
Collection time is separate. Earlier IQ records are not carried into this feed;
other sources keep their own cached records and collection timestamps.
