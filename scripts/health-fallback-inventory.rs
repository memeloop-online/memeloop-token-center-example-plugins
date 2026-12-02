// Compiled only in CI against the pinned host source. The receipt represents
// a disposable preinstalled inventory, without claiming an OCI signature.
use memeloop_token_center::{
    db::Database,
    plugin::{PluginRuntime, lifecycle::manifest_digest},
};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::path::Path;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args().nth(1).ok_or("plugin directory required")?;
    let path = Path::new(&path);
    let root = path
        .parent()
        .and_then(Path::to_str)
        .ok_or("missing inventory root")?;
    let wasm = std::fs::read(path.join("plugin.wasm"))?;
    let digest = format!("sha256:{:x}", Sha256::digest(wasm));
    let provenance = json!({"format_version":1,"source":"ci-disposable-fixture","digest":digest,"signature_policy":"cosign-public-key"});
    std::fs::write(
        path.join(".mtc-oci-install.json"),
        serde_json::to_vec(&provenance)?,
    )?;

    let db = Database::connect("sqlite::memory:").await?;
    let runtime = PluginRuntime::load(Some(root), db)
        .map_err(|_| "host could not load the staged inventory")?;
    let manifests = runtime.manifests();
    let [manifest] = manifests.as_slice() else {
        return Err("expected exactly one plugin".into());
    };
    let digest = manifest_digest(manifest).map_err(|_| "host rejected manifest digest")?;
    let identities = runtime.package_identities();
    let identity = identities
        .get(&manifest.id)
        .ok_or("host omitted package identity")?;
    println!(
        "{}",
        json!({"published-snapshot-ci":{"root":"/work/plugins","grants":{manifest.id.clone():[
            {"version":manifest.version,"capabilities":manifest.capabilities,"manifest_digest":digest,"identity":identity}
        ]}}})
    );
    Ok(())
}
