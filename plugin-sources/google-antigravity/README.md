# Google Antigravity 0.2

This package moves synchronous image requests and response extraction into the
signed `image-wire.json` package asset. It keeps the provider ID and account configuration.
The Token Center host attaches the account credential, submits the request,
settles usage, and returns the image through `/v1/images/generations`.

Install and activate 0.2 before rolling out the host that reads the package
asset. Older hosts accept the package and keep their built-in mapping. The 0.2
mapping has the same input options: one image, `b64_json`, and the configured
aspect ratios. The host adds the OAuth Authorization header from the connected
account. Review older custom headers and move any Authorization override into
the credential before rolling out the new host.
See the [connection guide](../../plugins/google-antigravity) for OAuth and account
setup.

The request envelope follows the existing MTC contract and the [CPA wire
reference](https://github.com/router-for-me/CLIProxyAPI/blob/52532d8f3d082d21360a192c6d76c8783847de97/internal/runtime/executor/antigravity_executor_request.go#L1819).
The [CPA OAuth reference](https://github.com/router-for-me/CLIProxyAPI/blob/52532d8f3d082d21360a192c6d76c8783847de97/internal/auth/antigravity/auth.go#L1195)
documents S256 and the token exchange. The release workflow's synthetic data
uses local fixture credentials and never contacts an upstream account.

### Read-only catalog declaration (0.3.0)

`catalog-wire.json` declares the fixed model-list POST and response projection.
Its SHA-256 digest is included in the manifest approval projection. This source
change does not activate a host consumer or constitute a production signature.
The host must validate the account origin and supply authentication and the
existing project; the declaration grants no arbitrary network, onboarding or
quota operation. Model IDs use UTF-8 byte bounds and case-sensitive `image`
matching. The 4,096-entry bound applies before filtering and the response limit
is exactly 1,048,576 bytes. Offline CI covers malformed responses and boundaries.

Version 0.2 approval does not authorize 0.3: both the package version and manifest
schema projection change. A host consumer must obtain a separately authorized
new revision before using this declaration. Offline identity checks are not an
activation or signature-verification test.
