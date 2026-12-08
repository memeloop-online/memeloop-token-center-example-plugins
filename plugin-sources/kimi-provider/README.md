# Kimi provider forwarding

The package defines the static headers for the existing `kimi-oauth` account.
The host supplies the account authorization and device identity and forwards the
request and response directly. The package has no component, selects no new
destination, and does not receive credentials or request bodies.

Install only by a verified OCI digest, with a host and official installer that
support `provider-forward-v1`. Activate the signed package before an authorized
operator pins its package ID and digest on an existing account. This declaration
covers static inference headers; device login and refresh remain outside its
scope.
