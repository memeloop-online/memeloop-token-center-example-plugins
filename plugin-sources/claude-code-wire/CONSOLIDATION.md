# Source consolidation

Imported from memeloop-online/claude-code-wire commit a73e9bd8c9781ec90fe4a683f8a8ab716c757dbb (v1.1.0), under the included Apache-2.0 license. Source, manifest, WIT, credentials contract and existing functionality are preserved. The guest build gains --locked; the upstream componentizer has no tracked lockfile and retains its original resolution behavior.

This standalone workspace remains independent of the health-intelligence build. The dedicated workflow only runs tests, builds and uploads review artifacts with read-only repository permissions. It does not publish or sign releases.

Existing releases and their installation trust remain at https://github.com/memeloop-online/claude-code-wire/releases/tag/v1.1.0 and remain the rollback source. This import changes no account, route, signing identity, registry or production deployment. A future release from this repository requires explicit pairing of its publication and verification identities before adoption. The built-in anthropic-claude driver remains separate and is not removed by this import.
