# Cursor model catalog

This component orders and deduplicates Cursor model IDs projected by the host.
The guest receives only model IDs and returns indexes into that input. It has
no host imports and does not receive the supplier response or credentials.

Package the compiled WebAssembly component as `plugin.wasm` alongside
`plugin.json` for a host with the upstream read contribution.
