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
