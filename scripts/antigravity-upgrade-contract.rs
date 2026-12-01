//! CI-only lifecycle fixture. This is local host-approved provenance, not a
//! production signature or publication assertion. All phases reuse one database.
use super::*;
use crate::{AppState, config::Config};

#[tokio::test]
async fn antigravity_cross_host_revision_contract() {
    let root = PathBuf::from(std::env::var_os("MTC_UPGRADE_ROOT").unwrap());
    let phase = std::env::var("MTC_UPGRADE_PHASE").unwrap();
    let inventory_root = root.join("inventory");
    let package = inventory_root.join("google-antigravity");
    let inventory_file = root.join("inventory.json");
    let mut config = Config::for_test(format!("sqlite://{}?mode=rwc", root.join("upgrade.db").display()));
    config.plugin_dir = inventory_root.to_str().map(str::to_owned);
    if phase == "old-publish" {
        std::fs::create_dir_all(&package).unwrap();
        let source = PathBuf::from(std::env::var_os("MTC_IMAGE_WIRE_PACKAGE").unwrap());
        for file in ["plugin.json", "image-wire.json"] {
            std::fs::copy(source.join(file), package.join(file)).unwrap();
        }
        std::fs::write(package.join(".mtc-oci-install.json"), serde_json::to_vec(&json!({
            "format_version":1,"source":"ghcr.io/example/test-inventory",
            "digest":format!("sha256:{}", "a".repeat(64)),"signature_policy":"cosign-public-key"
        })).unwrap()).unwrap();
        let state = AppState::initialize(config.clone()).await.unwrap();
        let trusted = tests::inventory(&state.db, &[("antigravity-upgrade", inventory_root.clone())]);
        std::fs::write(&inventory_file, serde_json::to_vec(&trusted).unwrap()).unwrap();
    }
    config.plugin_inventory_file = Some(inventory_file.to_str().unwrap().to_owned());
    let state = AppState::initialize(config).await.unwrap();
    let authority = state.application_plugins.clone().unwrap();
    if phase == "old-publish" {
        authority.stage("antigravity-upgrade").await.unwrap();
        let receipt = authority.publish(PublishApplicationPlugin {
            inventory_id:"antigravity-upgrade".into(), expected_revision:0
        }, "upgrade-contract-publish").await.unwrap();
        assert_eq!(receipt.revision, 1);
        std::fs::write(root.join("receipt.json"), serde_json::to_vec(&receipt).unwrap()).unwrap();
    }
    let pin = authority.pin().await.unwrap();
    let expected: serde_json::Value = serde_json::from_slice(&std::fs::read(root.join("receipt.json")).unwrap()).unwrap();
    assert_eq!(serde_json::to_value(&pin.receipt).unwrap(), expected);
    assert_eq!(pin.receipt.revision, expected["revision"].as_i64().unwrap());
    assert_eq!(pin.receipt.inventory_id, "antigravity-upgrade");
    if phase == "candidate-verify" {
        let asset = package.join("image-wire.json");
        let original = std::fs::read(&asset).unwrap();
        let mut changed = original.clone();
        changed.push(b' ');
        std::fs::write(&asset, changed).unwrap();
        assert!(authority.stage("antigravity-upgrade").await.is_err());
        std::fs::remove_file(&asset).unwrap();
        assert!(authority.stage("antigravity-upgrade").await.is_err());
        std::fs::write(&asset, original).unwrap();
        authority.stage("antigravity-upgrade").await.unwrap();
    }
    if phase == "candidate-publish" || phase == "candidate-rollback" {
        let receipt = if phase == "candidate-publish" {
            authority.stage("antigravity-upgrade").await.unwrap();
            authority.publish(PublishApplicationPlugin {
                inventory_id: "antigravity-upgrade".into(), expected_revision: 1,
            }, "upgrade-contract-second-publish").await.unwrap()
        } else {
            authority.rollback(RollbackApplicationPlugin {
                target_revision: 1, expected_revision: 2,
            }, "upgrade-contract-rollback").await.unwrap()
        };
        assert_eq!(receipt.revision, if phase == "candidate-publish" { 2 } else { 3 });
        if phase == "candidate-rollback" { assert_eq!(receipt.reason, "rollback"); }
        assert_eq!(serde_json::to_value(&authority.pin().await.unwrap().receipt).unwrap(), serde_json::to_value(&receipt).unwrap());
        std::fs::write(root.join("receipt.json"), serde_json::to_vec(&receipt).unwrap()).unwrap();
    }
    std::fs::write(root.join(format!("{phase}.json")), serde_json::to_vec(&json!({
        "phase":phase,"receipt":serde_json::from_slice::<serde_json::Value>(&std::fs::read(root.join("receipt.json")).unwrap()).unwrap(),"scope":"local host-approved fixture; no production signature"
    })).unwrap()).unwrap();
}
