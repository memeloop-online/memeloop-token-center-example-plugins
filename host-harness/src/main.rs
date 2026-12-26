use base64::{Engine as _, engine::general_purpose::STANDARD};
use sha2::{Digest, Sha256};
use serde_json::{Value, json};
use std::time::{Duration, Instant};
use wasmtime::{Config, Engine, Store, StoreLimits, StoreLimitsBuilder};
use wasmtime::component::{Component, HasSelf, Linker};
wasmtime::component::bindgen!({ path: "../wit", world: "service-data-plugin" });
const FUEL: u64 = 100_000_000;
const MEMORY: usize = 32 * 1024 * 1024;
const BODY_LIMIT: usize = 1_048_576;
const TIMEOUT: Duration = Duration::from_millis(30000);
const EPOCH_TICK: Duration = Duration::from_millis(10);
struct State {
    mode: &'static str, calls: usize, data_calls: usize, robots_gets: usize, robots: &'static str,
    limits: StoreLimits, deadline: Instant, host_failure: Option<(String, bool)>,
    live: std::collections::BTreeMap<String,(Vec<u8>, Value)>,
}
impl memeloop::token_center::host::Host for State {
    fn log(&mut self, _: String, _: String) {}
    fn kv_get(&mut self, _: String) -> Result<Option<Vec<u8>>, String> { Err("unexpected KV".into()) }
    fn kv_put(&mut self, _: String, _: Vec<u8>) -> Result<(), String> { Err("unexpected KV".into()) }
    fn http_request(&mut self, method: String, url: String, headers: String, body: Vec<u8>) -> Result<Vec<u8>, String> {
        if Instant::now() >= self.deadline { return Err("plugin execution deadline exceeded".into()); }
        self.calls += 1;
        assert!(method == "HEAD" || method == "GET");
        assert!(body.is_empty());
        let headers: Value = serde_json::from_str(&headers).unwrap();
        assert_eq!(headers.as_object().unwrap().len(), 2);
        if self.mode == "frontier_live" {
            assert!(matches!(headers["user-agent"].as_str(), Some("mtc-health-intelligence/1.5.2 (public-readonly)" | "mtc-health-intelligence/1.5.1 (public-readonly)")));
        } else { assert_eq!(headers["user-agent"], "mtc-health-intelligence/1.5.2 (public-readonly)"); }
        let config: Value = serde_json::from_str(include_str!("../../component/sources.json")).unwrap();
        let source = config["sources"].as_array().unwrap().iter()
            .find(|s| s["endpoint"] == url || s["robotsUrl"] == url).expect("exact approved URL");
        let robots = source["robotsUrl"] == url;
        let frontier = source["source"] == "frontierphysics";
        assert_eq!(headers["accept"], if robots { "text/plain" } else if frontier { "text/html" } else { "application/json" });
        assert!(robots || method == "GET", "HEAD is only for exact robots endpoints");
        if robots && method == "GET" { self.robots_gets += 1; }
        if !robots { self.data_calls += 1; }
        if self.mode == "frontier_live" {
            assert!(frontier);
            let key = if !robots { "page" } else if method == "HEAD" { "head" } else { "robots" };
            let (body, mut envelope) = self.live.remove(key).unwrap();
            assert!(body.len() <= BODY_LIMIT);
            envelope["body_base64"] = json!(STANDARD.encode(body));
            return Ok(serde_json::to_vec(&envelope).unwrap());
        }
        if source["source"] == "aixhan" && let Some((error, fail_head)) = &self.host_failure {
            if (*fail_head && robots && method == "HEAD") || (!*fail_head && !robots) {
                return Err(error.clone());
            }
        }
        if robots && method == "HEAD" && self.mode == "head_network" { return Err("private transport exception".into()); }
        if !robots && self.mode == "network" { return Err("private transport exception".into()); }
        if !robots && self.mode == "live_radar" {
            let (bytes, headers) = self.live.remove(source["source"].as_str().unwrap())
                .expect("each live response must be consumed exactly once");
            assert!(bytes.len() <= BODY_LIMIT, "unchanged host response body cap");
            return Ok(serde_json::to_vec(&json!({
                "status": 200, "headers": headers, "body_base64": STANDARD.encode(bytes),
            })).unwrap());
        }
        let mut bytes = if robots { if self.mode == "robots_denied_one" && source["source"] == "codexradar" {b"User-agent: *\nDisallow: /\n".to_vec()} else {self.robots.as_bytes().to_vec()} }
            else { std::fs::read(format!("test/fixtures/{}.{}", source["source"].as_str().unwrap(), if frontier { "html" } else { "json" })).unwrap() };
        if !robots && self.mode == "mixed" && source["source"] == "aixhan" {
            bytes = serde_json::to_vec(&json!({"providerTimelines":[
                {"latest":{"id":"mixed-one","name":"older","status":"error","checkedAt":"2026-09-07T15:00:00+08:00"},
                 "items":[{"id":"mixed-one","name":"earlier-tie","status":"error","checkedAt":"2026-09-07T08:00:00Z"},
                          {"id":"mixed-one","name":"newer","status":"operational","checkedAt":"2026-09-07T16:00:00+08:00"}]},
                {"items":[{"id":"mixed-two","name":"second","status":"degraded","checkedAt":"2026-09-07T08:30:00Z"}]}
            ]})).unwrap();
        }
        if robots && method == "GET" && matches!(self.mode, "robots_html_large" | "robots_text_large") {
            bytes = vec![b'x'; if self.mode == "robots_html_large" {916_003} else {65_537}];
        }
        if frontier && !robots && self.mode == "public_sizes" {
            // Synthetic document at published size. Force the scanner through a
            // pre-board section and through padding within every leaderboard row.
            const SIZE: usize = 471_098;
            let fixture = std::str::from_utf8(&bytes).unwrap();
            let row = "<div class=\"lb-c\" role=\"row\">";
            let row_pad = format!("{row}<!--{}-->", "x".repeat(5_800));
            let board = fixture.replace(row, &row_pad);
            let overhead = "<html><body><!----></body></html>".len();
            assert!(board.len() < SIZE - overhead);
            let prefix = "x".repeat(SIZE - board.len() - overhead);
            let document = format!("<html><body><!--{prefix}-->{board}</body></html>");
            assert_eq!(document.len(), SIZE);
            bytes = document.into_bytes();
        } else if !frontier && !robots && matches!(self.mode, "public_sizes" | "near_cap") {
            bytes = public_size_fixture(source["source"].as_str().unwrap(), bytes, self.mode == "near_cap");
        }
        if !robots && self.mode == "body_cap" && source["source"] == "codexradar" { return Err("plugin HTTP response exceeds its configured body limit".into()); }
        if !robots && self.mode == "partial_deepswe_array" && source["source"] == "deepswe" {
            bytes = serde_json::to_vec(&json!(["2026-12-26T00:00:00Z",[{"model":"m","pass_rate":0.5}]])).unwrap();
        }
        if !robots && self.mode == "partial_deepswe_limit" && source["source"] == "deepswe" {
            bytes = serde_json::to_vec(&json!({"rows":(0..129).map(|i|
                json!({"model":format!("model-{i}"),"pass_rate":0.5})).collect::<Vec<_>>()})).unwrap();
        }
        if !robots && self.mode == "partial_deepswe_stop" && source["source"] == "deepswe" {
            // The 129th item is intentionally truncated. Parsing its contents
            // or retrying a full Value tree would return invalid_json instead.
            bytes = format!(r#"{{"rows":[{}{{"model":"#, "{},".repeat(128)).into_bytes();
        }
        if !robots && self.mode == "mixed" && source["source"] == "deepswe" {
            let mut value: Value = serde_json::from_slice(&bytes).unwrap();
            value["rows"].as_array_mut().unwrap().splice(0..0, [
                Value::Null, json!(true), json!(42), json!("ignored"), json!(["not", "an", "object"]),
            ]);
            bytes = serde_json::to_vec(&value).unwrap();
        }
        if !robots && self.mode == "partial_aixhan_array" && source["source"] == "aixhan" {
            let value: Value = serde_json::from_slice(&bytes).unwrap();
            bytes = serde_json::to_vec(&json!([value["providerTimelines"]])).unwrap();
        }
        if !robots && source["source"] == "aixhan" && matches!(self.mode,
            "partial_timeline_array" | "partial_latest_array" | "partial_item_array")
        {
            // Each positional sequence would otherwise decode to a usable row.
            let observation = json!({"name":"provider","status":"operational"});
            let positional = json!(["id","provider",null,null,"operational",null,null,null,null]);
            let timeline = match self.mode {
                "partial_timeline_array" => json!(["provider",observation,[]]),
                "partial_latest_array" => json!({"latest":positional}),
                _ => json!({"items":[positional]}),
            };
            bytes = serde_json::to_vec(&json!({"providerTimelines":[timeline]})).unwrap();
        }
        if !robots && source["source"] == "codexradar" && matches!(self.mode,
            "partial_duplicate" | "partial_protocol" | "partial_missing_score" | "partial_round" | "partial_configurations"
            | "partial_combined_array" | "partial_pelican_array" | "partial_scores_array"
            | "partial_row_array" | "partial_interval_array" | "partial_board_array")
        {
            let mut value: Value = serde_json::from_slice(&bytes).unwrap();
            match self.mode {
                "partial_duplicate" => {
                    let row = value["rows"][0].clone();
                    value["rows"][1] = row;
                },
                "partial_protocol" => value["protocol"] = json!("unknown"),
                "partial_missing_score" => value["rows"][0]["pelican"] = json!({}),
                "partial_combined_array" => value["rows"][0]["combined"] = json!([80]),
                "partial_pelican_array" => value["rows"][0]["pelican"] = json!([70]),
                "partial_scores_array" => {
                    value["rows"][0]["combined"] = json!([80]);
                    value["rows"][0]["pelican"] = json!([70]);
                },
                "partial_row_array" => {
                    let r = &value["rows"][0];
                    value["rows"][0] = json!([r["model"],r["effort"],r["combined"],r["pelican"]]);
                },
                "partial_interval_array" => {
                    let t = &value["author_test_interval"];
                    value["author_test_interval"] = json!([t["started_at"],t["completed_at"]]);
                },
                "partial_board_array" => value = json!([
                    value["schema"],value["protocol"],value["publication_status"],value["all_graded"],
                    value["expected"],value["graded"],value["configurations"],value["round_id"],
                    value["author_test_interval"],value["score_snapshot_at"],value["rows"]
                ]),
                "partial_round" => value["graded"] = json!(183),
                _ => value["configurations"] = json!(47),
            }
            bytes = serde_json::to_vec(&value).unwrap();
        }
        if !robots && source["source"] == "codexradar" && self.mode == "partial_json" { bytes = b"not-json".to_vec(); }
        if !robots && source["source"] == "codexradar" && self.mode == "partial_shape" { bytes = b"{}".to_vec(); }
        if frontier && !robots && self.mode == "html" { bytes = b"<html>Invalid board</html>".to_vec(); }
        if frontier && !robots {
            let change = match self.mode {
                "frontier_date" => Some(("7 September", "07 September")),
                "frontier_interval" => Some(("± <!-- -->2.3", "2.3")),
                _ => None,
            };
            if let Some((old, new)) = change {
                bytes = String::from_utf8(bytes).unwrap().replacen(old, new, 1).into_bytes();
            }
        }
        let content_length = bytes.len();
        if method == "HEAD" { bytes.clear(); }
        assert!(bytes.len() <= BODY_LIMIT, "same host response body cap");
        let mut envelope = json!({"status": if self.mode == "http_failure" || (!robots && ((self.mode == "partial_0" && source["source"] == "codexradar") || (self.mode == "partial_1" && source["source"] == "deepswe") || (self.mode == "partial_2" && source["source"] == "aixhan"))) {503} else if method == "HEAD" && self.mode == "head_405" {405} else if method == "HEAD" && self.mode == "head_501" {501} else if method == "HEAD" && self.mode == "head_forbidden" {403} else if robots && self.mode == "robots_missing" {404} else if robots && self.mode == "robots_gone" {410} else {200},
            "headers":{"content-type":if (!robots && self.mode == "html") || (frontier && !robots) || (robots && self.mode == "robots_html_large") {"text/html"} else if robots {"text/plain"} else {"application/json"},
                "content-length":if robots && self.mode == "robots_html_large" {916_003} else {content_length},
                "date":"Sat, 05 Dec 2026 11:42:00 GMT"}, "body_base64":STANDARD.encode(bytes)});
        if frontier && !robots && self.mode == "frontier_content" { envelope["headers"]["content-type"] = json!("application/json"); }
        if !robots && self.mode == "base64" { envelope["body_base64"] = json!("%%%invalid%%%"); }
        if !robots && (self.mode == "missing_date" || (self.mode == "partial_date" && source["source"] == "codexradar")) { envelope["headers"].as_object_mut().unwrap().remove("date"); }
        if Instant::now() >= self.deadline { return Err("plugin execution deadline exceeded".into()); }
        Ok(serde_json::to_vec(&envelope).unwrap())
    }
}
// Synthetic public shapes retain observed array counts and exact response sizes,
// without storing upstream bodies or identifying provider data.
fn public_size_fixture(source: &str, bytes: Vec<u8>, near_cap: bool) -> Vec<u8> {
    let mut value: Value = serde_json::from_slice(&bytes).unwrap();
    let target = match source {
        "codexradar" if !near_cap => {
            let row = value["rows"][0].clone();
            value["configurations"] = json!(53);
            value["rows"] = json!((0..53).map(|i| {
                let mut r = row.clone();
                r["model"] = json!(format!("synthetic-radar-{i}"));
                r["details"] = json!((0..30).map(|j| json!({"index":j,"score":80.5,"notes":"unused upstream metadata"})).collect::<Vec<_>>());
                r
            }).collect::<Vec<_>>());
            196_402
        },
        "deepswe" => {
            let row = value["rows"][0].clone();
            value["rows"] = json!((0..70).map(|i| { let mut r = row.clone(); r["model"] = json!(format!("synthetic-{i}")); r }).collect::<Vec<_>>());
            94_758
        },
        "aixhan" => {
            if !near_cap {
                let timeline = value["providerTimelines"][0].clone();
                value["providerTimelines"] = json!((0..28).map(|i| {
                    let mut timeline = timeline.clone();
                    let mut item = timeline["items"][0].clone();
                    item["id"] = json!(format!("synthetic-{i:02}"));
                    item["endpoint"] = json!("https://example.test/api");
                    timeline["items"] = json!((0..60).map(|j| {
                        let mut sample = item.clone();
                        let second = (i * 45 + j) % 983;
                        sample["checkedAt"] = json!(format!("2026-09-07T15:{:02}:{:02}+08:00", 20 + second / 60, second % 60));
                        sample
                    }).collect::<Vec<_>>());
                    timeline["latest"] = timeline["items"][59].clone();
                    timeline
                }).collect::<Vec<_>>());
                553_374
            } else {
            let timeline = value["providerTimelines"][0].clone();
            value["providerTimelines"] = json!((0..14).map(|i| {
                let mut t = timeline.clone();
                t["id"] = json!(format!("synthetic-{i}"));
                let item = t["items"][0].clone();
                t["items"] = json!(vec![item.clone(); if near_cap {100} else {40}]);
                t["latest"] = item;
                t
            }).collect::<Vec<_>>());
            950_000
            }
        },
        _ => return bytes,
    };
    value["synthetic_padding"] = json!("");
    let size = serde_json::to_vec(&value).unwrap().len();
    assert!(size <= target);
    value["synthetic_padding"] = json!("x".repeat(target - size));
    let bytes = serde_json::to_vec(&value).unwrap();
    assert_eq!(bytes.len(), target);
    bytes
}
// Every scenario receives a fresh host-equivalent store. Collect and normalize
// share its fuel and deadline; neither gets a reset between the two calls.
fn execution(engine: &Engine, component: &Component, linker: &Linker<State>, mode: &'static str, robots: &'static str)
    -> wasmtime::Result<(Store<State>, ServiceDataPlugin)> {
    let limits = StoreLimitsBuilder::new().memory_size(MEMORY).table_elements(100_000)
        .instances(8).tables(2).memories(2).build();
    let mut store = Store::new(engine, State { mode, calls: 0, data_calls: 0, robots_gets: 0, robots, limits, deadline: Instant::now() + TIMEOUT, host_failure: None,
        live: Default::default() });
    store.limiter(|s| &mut s.limits);
    store.set_fuel(FUEL)?;
    store.set_epoch_deadline(TIMEOUT.as_millis().div_ceil(EPOCH_TICK.as_millis()) as u64);
    let bindings = ServiceDataPlugin::instantiate(&mut store, component, linker)?;
    Ok((store, bindings))
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut config = Config::new();
    config.wasm_component_model(true).consume_fuel(true).epoch_interruption(true);
    let engine = Engine::new(&config)?;
    let ticker = engine.clone();
    std::thread::spawn(move || loop { std::thread::sleep(EPOCH_TICK); ticker.increment_epoch(); });
    let component = Component::from_file(&engine, std::env::var("DIAG_WASM").unwrap_or_else(|_| "plugin.wasm".into()))?;
    let mut linker = Linker::<State>::new(&engine);
    ServiceDataPlugin::add_to_linker::<_, HasSelf<_>>(&mut linker, |s| s)?;

    let allow = "User-agent: *\nAllow: /\n";
    if let Some(directory) = std::env::args_os().nth(1) {
        let directory = std::path::PathBuf::from(directory);
        if directory.join("head.headers").exists() {
            let (mut store, bindings) = execution(&engine, &component, &linker, "frontier_live", allow)?;
            for id in ["head","robots","page"] {
                let path = directory.join(format!("{id}.headers"));
                if path.exists() {
                    let bytes = std::fs::read(directory.join(format!("{id}.body")))?;
                    store.data_mut().live.insert(id.into(),(bytes,serde_json::from_slice(&std::fs::read(path)?)?));
                }
            }
            let manifest: Value = serde_json::from_str(include_str!("../../plugin.json"))?;
            let adapter = &manifest["contributions"]["service_data"][1]["component_adapter"];
            let config = adapter["config"].to_string();
            let guest = bindings.memeloop_token_center_service_data_v1();
            let start = Instant::now();
            let mut stage = "collect";
            let collected = guest.call_collect(&mut store, adapter["collector"].as_str().unwrap(), &config);
            let collect = FUEL - store.get_fuel()?;
            let result = match collected {
                Ok(Ok(bytes)) => {
                    stage = "normalize";
                    guest.call_normalize(&mut store, adapter["normalizer"].as_str().unwrap(), &config, &bytes)
                }
                other => other,
            };
            let mut evidence = json!({"stage": stage, "calls":store.data().calls, "collect":collect,
                "total":FUEL-store.get_fuel()?, "elapsedMs":start.elapsed().as_millis()});
            match result {
                Ok(Ok(output)) => evidence["snapshot"] = serde_json::from_str(&output)?,
                Ok(Err(error)) => evidence["error"] = json!(error),
                Err(trap) => evidence["trap"] = json!(format!("{trap:#}")),
            }
            println!("{evidence}");
            return Ok(());
        }
        let mut live = std::collections::BTreeMap::new();
        let mut feeds = json!({});
        for id in ["codexradar","deepswe","aixhan"] {
            let input = std::fs::File::open(directory.join(format!("{id}.body")))?;
            let mut bytes = Vec::new();
            std::io::Read::read_to_end(&mut std::io::Read::take(input, BODY_LIMIT as u64 + 1), &mut bytes)?;
            assert!(!bytes.is_empty() && bytes.len() <= BODY_LIMIT);
            let headers: Value = serde_json::from_slice(&std::fs::read(directory.join(format!("{id}.headers")))?)?;
            feeds[id] = json!({"responseSha256":format!("{:x}",Sha256::digest(&bytes)),"responseBytes":bytes.len()});
            live.insert(id.to_owned(),(bytes,headers));
        }
        let manifest: Value = serde_json::from_str(include_str!("../../plugin.json"))?;
        let mut limits = json!({});
        let mut sources = json!({});
        let mut rejection = None;
        for endpoint in manifest["contributions"]["service_data"].as_array().unwrap() {
            let name = endpoint["id"].as_str().unwrap();
            if name == "frontierphysics" { continue; }
            let adapter = &endpoint["component_adapter"];
            let config = adapter["config"].to_string();
            let (mut store, bindings) = execution(&engine, &component, &linker, "live_radar", allow)?;
            for spec in adapter["config"]["sources"].as_array().unwrap() {
                let id = spec["source"].as_str().unwrap();
                store.data_mut().live.insert(id.into(), live.remove(id).unwrap());
            }
            let guest = bindings.memeloop_token_center_service_data_v1();
            let result = guest.call_collect(&mut store, adapter["collector"].as_str().unwrap(), &config)?;
            let collect_fuel = FUEL - store.get_fuel()?;
            assert!(store.data().live.is_empty());
            let compact_bytes = match result {
                Ok(collected) => {
                    let normalized = guest.call_normalize(&mut store, adapter["normalizer"].as_str().unwrap(), &config, &collected)?.expect("live response normalize");
                    assert!(collected.len() <= BODY_LIMIT && normalized.len() <= BODY_LIMIT);
                    let snapshot: Value = serde_json::from_str(&normalized)?;
                    for item in snapshot["sources"].as_array().unwrap() {
                        let id = item["id"].as_str().unwrap();
                        assert!(sources[id].is_null());
                        sources[id] = item.clone();
                        feeds[id]["status"] = item["status"].clone();
                        feeds[id]["sourceUpdatedAt"] = item["sourceUpdatedAt"].clone();
                        feeds[id]["rows"] = json!(item["rows"].as_array().unwrap().len());
                    }
                    collected.len()
                }
                Err(error) => {
                    assert!(name == "deepswe" && directory.ends_with("growth-oversized"), "{name}: {error}");
                    assert_eq!(error, "invalid_payload");
                    rejection = Some(error);
                    0
                }
            };
            assert!(Instant::now() < store.data().deadline);
            limits[name] = json!({"fuel":FUEL,"collectFuel":collect_fuel,"totalFuel":FUEL-store.get_fuel()?,
                "compactBytes":compact_bytes,"bodyBytes":BODY_LIMIT,"memoryBytes":MEMORY,"timeoutMillis":TIMEOUT.as_millis()});
        }
        assert!(live.is_empty());
        let source = &sources["codexradar"];
        assert_eq!(source["status"], "ok");
        assert!(!source["rows"].as_array().unwrap().is_empty());
        std::fs::write(directory.join("guest.json"), serde_json::to_vec(&json!({
            "source":source, "deepswe":sources["deepswe"], "aixhan":sources["aixhan"], "deepsweError":rejection,
            "responseSha256":feeds["codexradar"]["responseSha256"],
            "responseBytes":feeds["codexradar"]["responseBytes"], "feeds":feeds,
            "limits":limits,
        }))?)?;
        return Ok(());
    }
    let mut fuel_used = 0;
    let mut measurements = Vec::new();
    let mut snapshots = Vec::new();
    let manifest: Value = serde_json::from_str(include_str!("../../plugin.json"))?;
    let endpoints = manifest["contributions"]["service_data"].as_array().unwrap();
    // Retain the legacy combined contract as a cross-check for the split snapshots.
    let registry: Value = serde_json::from_str(include_str!("../../component/sources.json"))?;
    let input = &json!({"sources": &registry["sources"].as_array().unwrap()[..3]}).to_string();
    let frontier_input = &endpoints[1]["component_adapter"]["config"].to_string();
    assert_eq!(manifest["contributions"]["service_data"][0]["timeout_millis"], TIMEOUT.as_millis() as u64);
    for mode in ["fixture", "mixed", "robots_missing", "robots_gone", "robots_html_large", "head_405", "head_501", "public_sizes", "near_cap", "partial_duplicate", "partial_protocol", "partial_missing_score", "partial_round", "partial_configurations",
        "partial_combined_array", "partial_pelican_array", "partial_scores_array",
        "partial_row_array", "partial_interval_array", "partial_board_array", "partial_deepswe_array", "partial_aixhan_array",
        "partial_timeline_array", "partial_latest_array", "partial_item_array", "partial_deepswe_limit", "partial_deepswe_stop",
        "partial_0", "partial_1", "partial_2", "partial_json", "partial_shape", "partial_date", "robots_denied_one", "body_cap"] {
        println!("bounded component scenario: {mode}");
        let (mut store, bindings) = execution(&engine, &component, &linker, mode, allow)?;
        let guest = bindings.memeloop_token_center_service_data_v1();
        let collected = guest.call_collect(&mut store, "health-three-source-v1", input)?.expect("bounded real component collect");
        let collect_fuel = FUEL - store.get_fuel()?;
        assert!(collected.len() <= BODY_LIMIT);
        assert!(collected.len() <= 128 * 1024, "compact boundary must not contain raw source bodies");
        let no_robots_get = matches!(mode, "robots_missing" | "robots_gone" | "robots_html_large");
        assert_eq!(store.data().data_calls, if mode == "robots_denied_one" {2} else {3});
        assert_eq!(store.data().robots_gets, if no_robots_get {0} else {3});
        assert_eq!(store.data().calls, if no_robots_get {6} else if mode == "robots_denied_one" {8} else {9});
        let normalized = guest.call_normalize(&mut store, "health-snapshot-v1", input, &collected)?.expect("bounded real component normalize");
        assert!(normalized.len() <= BODY_LIMIT);
        assert!(Instant::now() < store.data().deadline);
        let snapshot: Value = serde_json::from_str(&normalized)?;
        snapshots.push(snapshot.clone());
        assert_eq!(snapshot["sources"].as_array().unwrap().len(), 3);
        for index in [0, 2] {
            let adapter = &endpoints[index]["component_adapter"];
            let config = adapter["config"].to_string();
            let (mut split, instance) = execution(&engine, &component, &linker, mode, allow)?;
            let service = instance.memeloop_token_center_service_data_v1();
            let result = service.call_collect(&mut split, adapter["collector"].as_str().unwrap(), &config)?;
            if index == 2 && snapshot["sources"][1]["status"] == "error" {
                assert_eq!(result.unwrap_err(), snapshot["sources"][1]["error"].as_str().unwrap());
                continue;
            }
            let collected = result.expect("manifest collector");
            let output = service.call_normalize(&mut split, adapter["normalizer"].as_str().unwrap(), &config, &collected)?.unwrap();
            let actual: Value = serde_json::from_str(&output)?;
            let expected = if index == 2 { json!([snapshot["sources"][1]]) }
                else { json!([snapshot["sources"][0], snapshot["sources"][2]]) };
            assert_eq!(actual["sources"], expected, "split endpoint changed {mode}");
        }
        let full_fuel = FUEL - store.get_fuel()?;
        measurements.push(json!({"scenario":mode,"collect_fuel":collect_fuel,"normalize_fuel":full_fuel-collect_fuel,"full_fuel":full_fuel,"compact_bytes":collected.len()}));
        println!("scenario {mode}: collect {collect_fuel}, full {full_fuel}/{FUEL}");
        if mode.starts_with("partial_") || mode == "robots_denied_one" || mode == "body_cap" {
            let failed = match mode {
                "partial_1" | "partial_deepswe_array" | "partial_deepswe_limit" | "partial_deepswe_stop" => 1,
                "partial_2" | "partial_aixhan_array" | "partial_timeline_array" | "partial_latest_array" | "partial_item_array" => 2,
                _ => 0,
            };
            for (i, source) in snapshot["sources"].as_array().unwrap().iter().enumerate() {
                assert_eq!(source["status"], if i == failed {"error"} else if i == 0 {"ok"} else {"stale"});
                if i == failed {
                    assert_eq!(source["fetchedAt"], ""); assert!(source["sourceUpdatedAt"].is_null());
                    assert!(source["rows"].as_array().unwrap().is_empty());
                    assert_eq!(source["error"], if mode == "robots_denied_one" {"robots_denied"} else if mode == "body_cap" {"body_limit"} else if mode == "partial_json" {"invalid_json"} else if mode == "partial_date" {"missing_source_date"} else if matches!(mode, "partial_0" | "partial_1" | "partial_2") {"http_status"} else {"invalid_payload"});
                } else {
                    assert!(!source["rows"].as_array().unwrap().is_empty());
                    if mode.ends_with("_array") {
                        assert_eq!(source, &snapshots[0]["sources"][i], "{mode} changed another feed");
                    }
                }
            }
        }
        if mode == "public_sizes" {
            // An independent instance must validate the compact bytes without
            // any handoff and produce exactly the same public snapshot.
            let (mut cold, fresh) = execution(&engine, &component, &linker, mode, allow)?;
            let independent = fresh.memeloop_token_center_service_data_v1()
                .call_normalize(&mut cold, "health-snapshot-v1", input, &collected)?.unwrap();
            assert_eq!(independent, normalized);
            // December response date, fresh Radar round and September SWE/probe samples.
            assert_eq!(snapshot["sources"][0]["status"], "ok");
            assert_eq!(snapshot["sources"][1]["status"], "stale");
            assert_eq!(snapshot["sources"][2]["status"], "stale");
            let health = &snapshot["sources"][2];
            assert_eq!(snapshot["sources"][0]["rows"].as_array().unwrap().len(), 53);
            assert_eq!(snapshot["sources"][1]["rows"].as_array().unwrap().len(), 70);
            assert_eq!(health["rows"].as_array().unwrap().len(), 24);
            assert!(health["rows"].as_array().unwrap().iter().all(|row| row["sample5At"].is_string()));
        }
        if mode == "fixture" {
            let radar = &snapshot["sources"][0];
            assert_eq!(radar["sourceUpdatedAt"], "2026-12-05T11:37:57.132Z");
            let rows = radar["rows"].as_array().unwrap();
            assert_eq!(rows.len(), 46);
            let row = rows.iter().find(|r| r["model"] == "gpt-6.2-sol" && r["effort"] == "low").unwrap();
            assert_eq!(row["combinedScore"].as_f64(), Some(69.0));
            assert_eq!(row["pelicanScore"].as_f64(), Some(80.0));
            assert_eq!(row["scoreSnapshotAt"], "2026-12-05T11:38:06.252Z");
            fuel_used = FUEL - store.get_fuel()?;
            std::fs::write("component-snapshot.json", normalized)?;
        }
        if mode == "mixed" {
            assert_eq!(snapshot["sources"][1], snapshots[0]["sources"][1]);
            let source = &snapshot["sources"][2];
            assert_eq!(source["sourceUpdatedAt"], "2026-09-07T08:30:00.000Z");
            let row = source["rows"].as_array().unwrap().iter().find(|r| r["key"] == "mixed-one").unwrap();
            // Equal observation times retain the first item, matching the TS stable sort.
            assert_eq!(row["name"], "earlier-tie");
            assert_eq!(row["status"], "error");
            assert_eq!(row["checkedAt"], "2026-09-07T08:00:00.000Z");
        }
    }
    let frontier_timeout = Duration::from_millis(endpoints[1]["timeout_millis"].as_u64().unwrap());
    assert_eq!(frontier_timeout, TIMEOUT);
    for mode in ["fixture", "public_sizes", "frontier_content", "frontier_date", "frontier_interval", "timeout"] {
        let (mut store, bindings) = execution(&engine, &component, &linker, mode, allow)?;
        store.set_epoch_deadline(frontier_timeout.as_millis().div_ceil(EPOCH_TICK.as_millis()) as u64);
        store.data_mut().deadline = if mode == "timeout" { Instant::now() } else { Instant::now() + frontier_timeout };
        let guest = bindings.memeloop_token_center_service_data_v1();
        let wrong = guest.call_collect(&mut store, "health-three-source-v1", frontier_input)?.unwrap_err();
        assert_eq!(wrong, "invalid_collector");
        assert_eq!(store.data().calls, 0);
        let collected = guest.call_collect(&mut store, "frontierphysics-v1", frontier_input)?;
        if mode == "timeout" || mode.starts_with("frontier_") {
            assert_eq!(collected.unwrap_err(), "all_sources_failed");
            continue;
        }
        let collected = collected.expect("independent FrontierPhysics response");
        let collect_fuel = FUEL - store.get_fuel()?;
        assert!(guest.call_normalize(&mut store, "health-snapshot-v1", input, &collected)?.is_err());
        let normalized = guest.call_normalize(&mut store, "health-snapshot-v1", frontier_input, &collected)?.unwrap();
        let snapshot: Value = serde_json::from_str(&normalized)?;
        assert_eq!(snapshot["sources"].as_array().unwrap().len(), 1);
        let physics = &snapshot["sources"][0];
        assert_eq!(physics["status"], "stale");
        assert_eq!(physics["sourceUpdatedAt"], "2026-09-07T00:00:00.000Z");
        let rows = physics["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 33);
        for (name, pass) in [("Synthetic model 32", 0.323), ("Synthetic model 01", 0.006), ("Synthetic model 00", 0.0)] {
            let row = rows.iter().find(|r| r["model"] == name).unwrap();
            assert_eq!(row["passRate"].as_f64().unwrap(), pass);
            assert_eq!(row["scheduledRuns"], 168);
        }
        let full_fuel = FUEL - store.get_fuel()?;
        println!("scenario frontier_{mode}: collect {collect_fuel}, full {full_fuel}/{FUEL}");
        measurements.push(json!({"scenario":format!("frontier_{mode}"),"collect_fuel":collect_fuel,"full_fuel":full_fuel}));
        snapshots.push(snapshot);
        if mode == "fixture" { std::fs::write("component-frontier-snapshot.json", normalized)?; }
    }
    let host_errors: Vec<Value> = serde_json::from_str(include_str!("../../test/fixtures/host-http-errors.json"))?;
    for failure in host_errors {
        for fail_head in [true, false] {
            let (mut store, bindings) = execution(&engine, &component, &linker, "fixture", allow)?;
            let host_error = failure["hostError"].as_str().unwrap();
            store.data_mut().host_failure = Some((host_error.to_owned(), fail_head));
            let guest = bindings.memeloop_token_center_service_data_v1();
            let collected = guest.call_collect(&mut store, "health-three-source-v1", input)?.expect("one host failure stays partial");
            assert!(!collected.contains(host_error) && !collected.contains("fixture-secret"), "raw host errors must not escape");
            let normalized = guest.call_normalize(&mut store, "health-snapshot-v1", input, &collected)?.expect("finite error survives compact validation");
            assert!(!normalized.contains(host_error) && !normalized.contains("fixture-secret"));
            let value: Value = serde_json::from_str(&normalized)?;
            assert_eq!(value["sources"][0], snapshots[0]["sources"][0]);
            assert_eq!(value["sources"][1], snapshots[0]["sources"][1]);
            assert_eq!(value["sources"][2]["status"], "error");
            assert_eq!(value["sources"][2]["error"], failure["code"]);
            assert_eq!(value["sources"][2]["rows"], json!([]));
            assert_eq!(value["sources"][2]["fetchedAt"], "");
            assert!(value["sources"][2]["sourceUpdatedAt"].is_null());
            assert_eq!(store.data().data_calls, if fail_head {2} else {3});
        }
    }
    for robots in ["User-agent: *\n\n# comment\nDisallow: /\n",
        "User-agent: *\nDisallow: /\n\nUser-agent: other\nAllow: /\n"] {
        let (mut store, bindings) = execution(&engine, &component, &linker, "fixture", robots)?;
        assert_eq!(bindings.memeloop_token_center_service_data_v1().call_collect(&mut store, "health-three-source-v1", input)?.unwrap_err(), "all_sources_failed");
        assert_eq!((store.data().calls, store.data().data_calls), (6, 0), "denial must produce zero data requests");
    }
    for (mode, _expected) in [("http_failure", "http_status"), ("base64", "invalid_http_envelope"),
        ("head_forbidden", "http_status"), ("head_network", "network"), ("robots_text_large", "body_limit"), ("missing_date", "missing_source_date"), ("html", "content_type"), ("network", "network")] {
        let (mut store, bindings) = execution(&engine, &component, &linker, mode, allow)?;
        assert_eq!(bindings.memeloop_token_center_service_data_v1().call_collect(&mut store, "health-three-source-v1", input)?.unwrap_err(), "all_sources_failed");
    }
    let (mut deadline_store, deadline_bindings) = execution(&engine, &component, &linker, "fixture", allow)?;
    deadline_store.data_mut().deadline = Instant::now();
    assert_eq!(deadline_bindings.memeloop_token_center_service_data_v1().call_collect(&mut deadline_store, "health-three-source-v1", input)?.unwrap_err(), "all_sources_failed");
    let (mut trapped_store, trapped_bindings) = execution(&engine, &component, &linker, "fixture", allow)?;
    trapped_store.set_fuel(0)?;
    assert!(trapped_bindings.memeloop_token_center_service_data_v1().call_collect(&mut trapped_store, "health-three-source-v1", input).is_err(), "fuel traps never become partial successes");
    let (mut store, bindings) = execution(&engine, &component, &linker, "fixture", allow)?;
    let guest = bindings.memeloop_token_center_service_data_v1();
    assert!(guest.call_collect(&mut store, "health-three-source-v1", "{}")?.is_err());
    assert_eq!(store.data().calls, 0);
    assert!(guest.call_normalize(&mut store, "health-snapshot-v1", input, "[]")?.is_err());
    let compact = guest.call_collect(&mut store, "health-three-source-v1", input)?.unwrap();
    let compact: Value = serde_json::from_str(&compact)?;
    for mutation in ["source_order", "extra_field", "unknown_error", "invalid_date", "altered_row",
        "radar_order","radar_identity","radar_round","radar_score","radar_duplicate",
        "swe_order","swe_identity","swe_score","swe_shape","swe_cost",
        "probe_order","probe_duplicate","probe_gap","probe_latest","probe_extra","probe_latency","probe_time"] {
        let (mut mutation_store, bindings) = execution(&engine, &component, &linker, "fixture", allow)?;
        let mut value = compact.clone();
        match mutation {
            "source_order" => value.as_array_mut().unwrap().swap(0,1),
            "extra_field" => value[0]["untrusted"] = json!(true),
            "unknown_error" => value[0]["error"] = json!("untrusted upstream exception"),
            "invalid_date" => value[0]["fetchedAt"] = json!("yesterday"),
            "radar_order" => value[0]["rows"].as_array_mut().unwrap().swap(0,1),
            "radar_identity" => value[0]["rows"][0]["key"] = json!("other"),
            "radar_round" => value[0]["rows"][1]["roundId"] = json!("different-round"),
            "radar_score" => value[0]["rows"][0]["pelicanScore"] = json!(100.1),
            "radar_duplicate" => value[0]["rows"][1] = value[0]["rows"][0].clone(),
            "swe_order" => value[1]["rows"].as_array_mut().unwrap().swap(0,1),
            "swe_identity" => value[1]["rows"][0]["key"] = json!("other"),
            "swe_score" => value[1]["rows"][0]["passAt4"] = json!(1.1),
            "swe_cost" => value[1]["rows"][0]["averageCostUsd"] = json!(-1.0),
            "probe_order" => value[2]["rows"].as_array_mut().unwrap().swap(0,1),
            "probe_duplicate" => value[2]["rows"][0]["sample1At"] = value[2]["rows"][0]["sample0At"].clone(),
            "probe_gap" => { value[2]["rows"][0].as_object_mut().unwrap().remove("sample1LatencyMs"); }
            "probe_latest" => value[2]["rows"][0]["sample0Status"] = json!("error"),
            "probe_extra" => value[2]["rows"][0]["sample6Status"] = json!("operational"),
            "probe_latency" => value[2]["rows"][0]["pingLatencyMs"] = json!(-1.0),
            "probe_time" => value[2]["rows"][0]["sample1At"] = json!("2026-02-31T01:00:00.000Z"),
            "swe_shape" => {
                value[1]["rows"][0].as_object_mut().unwrap().remove("provider");
                value[1]["rows"][0]["extra"] = Value::Null;
            }
            _ => value[0]["rows"][0]["untrusted"] = json!(true),
        }
        assert!(bindings.memeloop_token_center_service_data_v1().call_normalize(&mut mutation_store,
            "health-snapshot-v1", input, &serde_json::to_string(&value)?)?.is_err(), "reject compact mutation {mutation}");
    }
    let mut all_errors = compact;
    for value in all_errors.as_array_mut().unwrap() {
        value["error"] = json!("network"); value["fetchedAt"] = Value::Null;
        value["sourceUpdatedAt"] = Value::Null; value["rows"] = json!([]);
    }
    assert_eq!(guest.call_normalize(&mut store, "health-snapshot-v1", input, &serde_json::to_string(&all_errors)?)?.unwrap_err(), "all_sources_failed");
    std::fs::write("component-scenarios.json", serde_json::to_vec(&snapshots)?)?;
    std::fs::write("component-bounds.json", serde_json::to_vec_pretty(&json!({
        "fuel":FUEL,"fixture_fuel_used":fuel_used,"measurements":measurements,"requires_service_data_fuel":100000000,"memory_bytes":MEMORY,"timeout_millis":TIMEOUT.as_millis(),
        "epoch_tick_millis":10,"body_limit":BODY_LIMIT,"shared_collect_normalize_budget":true,
        "robots_html_over_text_limit":true,"html_robots_content_length":916003,"html_robots_gets":0,"head_405_501_fallback":true,"public_response_sizes":[196402,94758,553374,471098],"robots_text_over_limit_rejected":true,"robots_404_410":true,
        "mixed_offset_ordering":true,"robots_denied_data_requests":0,"http_envelope_negatives":true
    }))?)?;
    println!("actual bounded Wasmtime component: fixture fuel {fuel_used}/{FUEL}, mixed offsets, robots zero data requests, envelope failures");
    Ok(())
}
