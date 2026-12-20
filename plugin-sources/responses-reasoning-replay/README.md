# Responses Reasoning Replay

This WIT 0.2 traffic-policy component normalizes replayed reasoning items before
MTC forwards an OpenAI Responses request. It does not select a provider,
account, model, or route.

The component receives a request only after key authentication. When
`context.protocol` is `openai` and the body contains an `input` array, each
`reasoning` item with a non-empty `content` array is normalized as follows:

- If `summary` is absent or empty, non-empty `reasoning_text` and `text` parts
  are copied to the protocol's `summary_text` shape in their original order.
- The `content` field is removed. The item, identifier, existing summary, and
  encrypted content remain in place.
- Messages, tools, model selection, Chat Completions `messages`, other input
  item types, and requests with an already empty reasoning content array are
  unchanged.

If no reasoning item changes, the hook returns no replacement JSON, so the host
continues with the original request. The guest logs nothing, makes no host calls,
and has no network or KV capability. It never receives credentials.

Installing and approving the signed package is the activation boundary for the
traffic hook. There is no configuration surface. Removing the package removes
the hook; the host continues to enforce route authorization, model selection,
body admission, and upstream transport policy unchanged.

Source lives outside the runtime `plugins/` inventory. A package is loadable
only after CI builds the Wasm component and the publication flow signs the
complete package. Build and test inputs are this directory, its locked crate,
and the root [`wit/token-center.wit`](../../wit/token-center.wit).
