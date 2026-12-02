// Compiled only in CI against the pinned host source. This creates a synthetic
// receipt for a disposable preinstalled inventory; it is not a signing receipt.
use memeloop_token_center::plugin::{lifecycle::manifest_digest, validate_plugin_package};
use serde_json::json;
use std::path::Path;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args().nth(1).ok_or("plugin directory required")?;
    let manifest =
        validate_plugin_package(Path::new(&path)).map_err(|_| "host rejected staged package")?;
    let digest = manifest_digest(&manifest).map_err(|_| "host rejected manifest digest")?;
    let wasm = std::fs::read(Path::new(&path).join("plugin.wasm"))?;
    use sha2::{Digest, Sha256};
    let component = format!("sha256:{:x}", Sha256::digest(wasm));
    let provenance = json!({"format_version":1,"source":"ci-disposable-fixture","digest":component,"signature_policy":"cosign-public-key"});
    std::fs::write(
        Path::new(&path).join(".mtc-oci-install.json"),
        serde_json::to_vec(&provenance)?,
    )?;
    println!(
        "{}",
        json!({"published-snapshot-ci":{"root":"/work/plugins","grants":{manifest.id.clone():[
            {"version":manifest.version,"capabilities":manifest.capabilities,"manifest_digest":digest,
             "identity":{"component_sha256":component,"provenance":provenance}}
        ]}}})
    );
    Ok(())
}
