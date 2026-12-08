# Codex provider refresh

The package defines the form exchange used to refresh an existing `openai-codex`
account. The host validates the package declaration and account binding, sends
the exchange through its existing OAuth executor, and rotates the credential
under the same account generation checks. The package has no component and does
not receive tokens or request bodies.

Install only by a verified OCI digest, with a host and official installer that
support `managed-oauth-refresh-v1`. Installing a package does not bind any
account. This declaration covers background refresh; device login and inference
remain outside its scope.
