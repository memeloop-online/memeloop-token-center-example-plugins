# Google Antigravity 0.2

This package moves synchronous image requests and response extraction into the
provider manifest. It keeps the existing provider ID and account configuration.
The Token Center host attaches the account credential, submits the request,
settles usage, and returns the image through `/v1/images/generations`.

Install on a host that supports the `image_wire` manifest contribution. Use the
[0.1 package](../../plugins/google-antigravity) with older hosts. The 0.2 image
mapping has the same input options: one image, `b64_json`, and the configured
aspect ratios. Existing OAuth and account configuration instructions are in the
0.1 package's README.

The request envelope follows the existing MTC contract and the [CPA wire
reference](https://github.com/router-for-me/CLIProxyAPI/blob/52532d8f3d082d21360a192c6d76c8783847de97/internal/runtime/executor/antigravity_executor_request.go#L1819).
The [CPA OAuth reference](https://github.com/router-for-me/CLIProxyAPI/blob/52532d8f3d082d21360a192c6d76c8783847de97/internal/auth/antigravity/auth.go#L1195)
documents S256 and the token exchange. The release workflow's synthetic data
uses local fixture credentials and never contacts an upstream account.
