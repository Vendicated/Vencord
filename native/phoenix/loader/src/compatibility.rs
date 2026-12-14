use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::os::windows::process::CommandExt;
use std::{collections::BTreeSet, path::PathBuf, process::Command};

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    Load,
    Official,
    Relaunch,
}

fn hash(path: &std::path::Path) -> Result<String, String> {
    use std::io::Read;
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 65536];
    loop {
        let count = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if count == 0 {
            break;
        }
        hash.update(&buffer[..count]);
    }
    Ok(hash
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}
fn seed_runtime_locators(home: &std::path::Path, report: &Value) -> Result<usize, String> {
    let seed = &report["runtimeLocators"];
    let Some(key) = seed["key"].as_str() else {
        return Ok(0);
    };
    let source = report["locatorSource"]
        .as_str()
        .ok_or("Missing locator source")?;
    if !key.starts_with(&format!("{source}:"))
        || seed["base"].as_u64().is_none()
        || seed["end"].as_u64().is_none()
    {
        return Err("Invalid runtime locator seed".into());
    }
    let results = seed["results"]
        .as_object()
        .ok_or("Invalid seeded results")?;
    if results.values().any(|result| result.get("Ok").is_none()) {
        return Err("Runtime seed contains an unvalidated result".into());
    }
    let mut entries = results.clone();
    if let Some(unavailable) = seed.get("unavailable") {
        let unavailable = unavailable
            .as_object()
            .ok_or("Invalid optional locator results")?;
        for (name, reason) in unavailable {
            if !matches!(name.as_str(), "hosted::slider" | "ready::ready_source")
                || reason.as_str().is_none_or(|reason| reason.is_empty())
                || entries.contains_key(name)
                || (name == "ready::ready_source" && !entries.contains_key("ready::observer"))
            {
                return Err("Unreviewed optional locator result".into());
            }
            entries.insert(name.clone(), json!({"Err":reason}));
        }
    }
    let path = home.join("locators.json");
    let existing = std::fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
    let mut merged = seed.clone();
    merged["results"] = json!(entries);
    let mut count = entries.len();
    if let Some(mut saved) = existing.filter(|saved| saved["key"] == key) {
        let saved_base = saved["base"].as_u64().ok_or("Invalid saved locator base")?;
        let from = seed["base"].as_u64().unwrap();
        let end = seed["end"].as_u64().unwrap();
        let saved_results = saved["results"]
            .as_object_mut()
            .ok_or("Invalid saved locator results")?;
        count = 0;
        for (name, value) in &entries {
            if saved_results.contains_key(name) {
                continue;
            }
            let mut value = value.clone();
            rebase_seed(&mut value, from..end, saved_base.wrapping_sub(from));
            saved_results.insert(name.clone(), value);
            count += 1;
        }
        if count == 0 {
            return Ok(0);
        }
        merged = saved;
    }
    let tmp = path.with_extension("seed.tmp");
    std::fs::write(
        &tmp,
        serde_json::to_vec(&merged).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(count)
}

fn rebase_seed(value: &mut Value, range: std::ops::Range<u64>, moved: u64) {
    match value {
        Value::Number(number) => {
            if let Some(address) = number.as_u64().filter(|address| range.contains(address)) {
                *value = json!(address.wrapping_add(moved));
            }
        }
        Value::Array(values) => {
            for value in values {
                rebase_seed(value, range.clone(), moved);
            }
        }
        Value::Object(values) => {
            for value in values.values_mut() {
                rebase_seed(value, range.clone(), moved);
            }
        }
        _ => {}
    }
}

fn keys(report: &Value) -> BTreeSet<String> {
    report["failures"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|failure| {
            format!(
                "{}:{}",
                failure["check"].as_str().unwrap_or_default(),
                failure["reason"]
            )
        })
        .collect()
}
fn restored_checks(before: &Value, after: &Value) -> Vec<String> {
    before["failures"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|failure| failure["check"].as_str())
        .filter(|name| after["checks"][*name]["ok"] == true)
        .map(str::to_owned)
        .collect()
}

fn migration_helper(config: &Value, home: &std::path::Path) -> Result<PathBuf, String> {
    let helper = PathBuf::from(
        config["installerPath"]
            .as_str()
            .ok_or("Missing migration helper")?,
    )
    .canonicalize()
    .map_err(|e| e.to_string())?;
    let root = home
        .join("installers")
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if !helper.starts_with(root)
        || helper.file_name().and_then(|name| name.to_str()) != Some("VencordInstallerCli.exe")
    {
        return Err("Migration helper is outside this channel's managed installers".into());
    }
    let expected = config["files"]["VencordInstallerCli.exe"]
        .as_str()
        .ok_or("Missing migration helper checksum")?;
    if hash(&helper)? != expected {
        return Err("Migration helper checksum mismatch".into());
    }
    Ok(helper)
}

pub fn check(config: &Value, executable_hash: &str) -> Result<Decision, String> {
    let bootstrap = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .parent()
        .ok_or("Missing bootstrap")?
        .to_path_buf();
    let home = bootstrap.parent().ok_or("Missing channel home")?;
    let scanner = bootstrap.join("phoenix_compatibility.exe");
    // Older installers copied the paired helper but did not copy the new checker.
    // Complete that one-time migration with the verified helper before attempting injection.
    if !scanner.is_file() {
        if let Some(expected) = config["files"]["phoenix_compatibility.exe"]
            .as_str()
            .filter(|hash| hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()))
        {
            let marker = home.join(format!("compatibility-migration-{expected}.attempted"));
            if !marker.exists() {
                let migration = (|| -> Result<(), String> {
                    let helper = migration_helper(config, home)?;
                    std::fs::write(&marker, b"one-time managed migration")
                        .map_err(|e| e.to_string())?;
                    super::bootstrap_log(
                        "Completing legacy bootstrap migration with the checksum-verified paired installer",
                    );
                    let output = Command::new(helper)
                        .env_remove("VENCORD_DEV_INSTALL")
                        .env_remove("VENCORD_USER_DATA_DIR")
                        .args(["--repair", "--location"])
                        .arg(
                            super::target_executable(Some(config))?
                                .parent()
                                .ok_or("Missing Phoenix directory")?,
                        )
                        .creation_flags(0x08000000)
                        .output()
                        .map_err(|e| e.to_string())?;
                    if !output.status.success() {
                        return Err(String::from_utf8_lossy(&output.stderr).into_owned());
                    }
                    if !scanner.is_file() {
                        return Err("Migration did not install the compatibility checker".into());
                    }
                    Ok(())
                })();
                match migration {
                    Ok(()) => return Ok(Decision::Relaunch),
                    Err(error) => super::bootstrap_log(&format!(
                        "Legacy bootstrap migration needs repair: {error}"
                    )),
                }
            }
        }
    }
    let scanner_hash = hash(&scanner).unwrap_or_default();
    let scanner_valid = !scanner_hash.is_empty()
        && config["files"]["phoenix_compatibility.exe"].as_str() == Some(&scanner_hash);
    let executable = super::target_executable(Some(config))?;
    let cache = home.join("compatibility");
    std::fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
    let file = cache.join(format!("{executable_hash}-{scanner_hash}.json"));
    let previous = std::fs::read(home.join("compatibility-last.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
    let suppressed_path = home.join("compatibility-suppressed.json");
    let mut suppressed: BTreeSet<String> = std::fs::read(&suppressed_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    let mut force = false;
    let mut update = false;
    let mut status = String::new();
    loop {
        let scan = (|| -> Result<Value, String> {
            if !scanner_valid {
                return Err(
                    "Compatibility checker missing or checksum mismatch; repair Vencord.".into(),
                );
            }
            if force || !file.is_file() {
                let mut command = Command::new(&scanner);
                command
                    .arg(&executable)
                    .arg("--compatibility")
                    .arg("--report")
                    .arg(&file);
                let output = read_command(&mut command, &cache.join("scanner-output.log"), 90)?;
                if !output.status.success() {
                    return Err("Compatibility checker could not inspect this executable. See scanner-output.log.".into());
                }
            }
            let report: Value =
                serde_json::from_slice(&std::fs::read(&file).map_err(|e| e.to_string())?)
                    .map_err(|e| e.to_string())?;
            if report["schemaVersion"] != 1
                || report["checked"].as_u64().unwrap_or(0) == 0
                || !report["supported"].is_boolean()
                || !report["failures"].is_array()
            {
                return Err("Compatibility checker returned an invalid report.".into());
            }
            Ok(report)
        })();
        force = false;
        let mut report = scan.unwrap_or_else(|reason| json!({"schemaVersion":1,"checked":0,"passed":0,"failed":1,"supported":false,"criticalFailures":["compatibility_checker"],"failures":[{"check":"compatibility_checker","critical":true,"feature":"Native compatibility validation","reason":reason}]}));
        let present = keys(&report);
        suppressed.retain(|key| present.contains(key));
        std::fs::write(&suppressed_path, serde_json::to_vec(&suppressed).unwrap())
            .map_err(|e| e.to_string())?;
        let critical = report["supported"] != true;
        let restored = previous
            .as_ref()
            .map(|before| restored_checks(before, &report))
            .unwrap_or_default();
        report["restored"] = json!(!restored.is_empty());
        report["restoredChecks"] = json!(restored);
        std::fs::write(
            home.join("compatibility-last.json"),
            serde_json::to_vec_pretty(&report).unwrap(),
        )
        .map_err(|e| e.to_string())?;
        super::bootstrap_log(&format!(
            "Compatibility: {} checked, {} passed, {} failed; critical={}; details={}",
            report["checked"],
            report["passed"],
            report["failed"],
            critical,
            file.display()
        ));
        if !critical && (present.is_empty() || present.is_subset(&suppressed)) {
            match seed_runtime_locators(&home, &report) {
                Ok(count) if count > 0 => super::bootstrap_log(&format!(
                    "Reused {count} validated compatibility locator results for native startup"
                )),
                Err(error) => super::bootstrap_log(&format!(
                    "Native locator seed unavailable; scanning normally: {error}"
                )),
                _ => {}
            }
            return Ok(Decision::Load);
        }
        let mut details = format!(
            "{} checks ran; {} passed; {} failed; {} skipped because a prerequisite failed.\r\n\r\n",
            report["checked"], report["passed"], report["failed"], report["skipped"]
        );
        for failure in report["failures"].as_array().into_iter().flatten() {
            details.push_str(&format!(
                "{} — {}\r\n{}\r\n\r\n",
                failure["feature"].as_str().unwrap_or("Native runtime"),
                failure["check"].as_str().unwrap_or_default(),
                failure["reason"]
            ));
        }
        details.push_str(&format!("Critical checks unavailable: {}\r\nA compatibility update is expected; check for updates shortly.\r\nLogs: {}\r\n{}",report["criticalFailures"],file.display(),status));
        match super::recovery::show(&details, critical, update) {
            selected @ (1 | 3) => {
                let helper = PathBuf::from(
                    config["installerPath"]
                        .as_str()
                        .ok_or("No update helper installed")?,
                );
                let root = home
                    .join("installers")
                    .canonicalize()
                    .map_err(|e| e.to_string())?;
                let helper = helper.canonicalize().map_err(|e| e.to_string())?;
                if !helper.starts_with(root) {
                    return Err("Update helper is outside this channel's owned folder".into());
                }
                let flag = if selected == 3 {
                    "--uninstall"
                } else if update {
                    "--repair"
                } else {
                    "--check-updates"
                };
                let mut command = Command::new(&helper);
                command
                    .env_remove("VENCORD_DEV_INSTALL")
                    .env_remove("VENCORD_USER_DATA_DIR")
                    .arg(flag)
                    .arg("--location")
                    .arg(executable.parent().unwrap());
                let output = if flag == "--check-updates" {
                    read_command(&mut command, &cache.join("update-check.log"), 90)
                } else {
                    command
                        .creation_flags(0x08000000)
                        .output()
                        .map_err(|e| e.to_string())
                };
                let output = match output {
                    Ok(output) => output,
                    Err(error) => {
                        status = error;
                        continue;
                    }
                };
                super::bootstrap_log(&format!(
                    "Recovery helper {flag}: {} {}",
                    String::from_utf8_lossy(&output.stdout),
                    String::from_utf8_lossy(&output.stderr)
                ));
                status = if output.status.success() {
                    "Update check completed.".into()
                } else {
                    "The requested action failed. See bootstrap.log and try again.".into()
                };
                if selected == 3 && output.status.success() {
                    return Ok(Decision::Official);
                }
                if flag == "--check-updates" {
                    update = serde_json::from_slice::<Value>(&output.stdout)
                        .ok()
                        .is_some_and(|data| data["updateAvailable"] == true);
                    if output.status.success() {
                        status = if update {
                            "An update is available. Choose Install update.".into()
                        } else {
                            "You have the latest published version. Recheck for a compatibility update shortly.".into()
                        };
                    }
                }
                if flag == "--repair" && output.status.success() {
                    return Ok(Decision::Relaunch);
                }
            }
            2 => force = true,
            4 if !critical => return Ok(Decision::Load),
            5 if !critical => {
                suppressed.extend(present);
                std::fs::write(&suppressed_path, serde_json::to_vec(&suppressed).unwrap())
                    .map_err(|e| e.to_string())?;
                return Ok(Decision::Load);
            }
            _ => return Ok(Decision::Official),
        }
    }
}

fn read_command(
    command: &mut Command,
    log: &std::path::Path,
    seconds: u64,
) -> Result<std::process::Output, String> {
    use std::{
        process::Stdio,
        time::{Duration, Instant},
    };
    let file = std::fs::File::create(log).map_err(|e| e.to_string())?;
    let mut child = command
        .creation_flags(0x08000000)
        .stdin(Stdio::null())
        .stdout(file)
        .stderr(std::fs::File::create(log.with_extension("stderr.log")).map_err(|e| e.to_string())?)
        .spawn()
        .map_err(|e| e.to_string())?;
    let started = Instant::now();
    loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            return Ok(std::process::Output {
                status,
                stdout: std::fs::read(log).map_err(|e| e.to_string())?,
                stderr: vec![],
            });
        }
        if started.elapsed() >= Duration::from_secs(seconds) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!(
                "Read-only compatibility/update check timed out. Details: {}",
                log.display()
            ));
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_seed_preserves_a_warm_cache_and_rejects_failed_results() {
        let home = std::env::temp_dir().join(format!("vencord-seed-{}", std::process::id()));
        std::fs::create_dir_all(&home).unwrap();
        let report = json!({"locatorSource":"tested","runtimeLocators":{"key":"tested:1:2:3","base":4096,"end":8192,"results":{"http::http_transport":{"Ok":{"send_fn":5000}}}}});
        assert_eq!(seed_runtime_locators(&home, &report).unwrap(), 1);
        let file = home.join("locators.json");
        let mut warm: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        warm["results"]["extra"] = json!({"Ok":6000});
        std::fs::write(&file, serde_json::to_vec(&warm).unwrap()).unwrap();
        assert_eq!(seed_runtime_locators(&home, &report).unwrap(), 0);
        assert_eq!(
            serde_json::from_slice::<Value>(&std::fs::read(&file).unwrap()).unwrap(),
            warm
        );
        warm["base"] = json!(12288);
        warm["end"] = json!(16384);
        warm["results"]["http::http_transport"]["Ok"]["send_fn"] = json!(13192);
        std::fs::write(&file, serde_json::to_vec(&warm).unwrap()).unwrap();
        let mut expanded = report.clone();
        expanded["runtimeLocators"]["results"]["gateway::registry_entries"] =
            json!({"Ok":[{"name":"READY","handler":5500,"slots":[6000,7000]}]});
        assert_eq!(seed_runtime_locators(&home, &expanded).unwrap(), 1);
        let merged: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(merged["results"]["extra"], warm["results"]["extra"]);
        assert_eq!(
            merged["results"]["http::http_transport"],
            warm["results"]["http::http_transport"]
        );
        assert_eq!(
            merged["results"]["gateway::registry_entries"]["Ok"][0]["handler"],
            13692
        );
        assert_eq!(
            merged["results"]["gateway::registry_entries"]["Ok"][0]["slots"],
            json!([14192, 15192])
        );
        assert_eq!(seed_runtime_locators(&home, &expanded).unwrap(), 0);
        expanded["runtimeLocators"]["unavailable"] =
            json!({"hosted::slider":"fixture: optional slider absent"});
        assert_eq!(seed_runtime_locators(&home, &expanded).unwrap(), 1);
        let saved: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(
            saved["results"]["hosted::slider"],
            json!({"Err":"fixture: optional slider absent"})
        );
        let mut unreviewed = expanded.clone();
        unreviewed["runtimeLocators"]["unavailable"]["locate::access_gate"] =
            json!("critical failure");
        assert!(seed_runtime_locators(&home, &unreviewed).is_err());
        unreviewed = expanded.clone();
        unreviewed["runtimeLocators"]["unavailable"]["hosted::slider"] = json!(false);
        assert!(seed_runtime_locators(&home, &unreviewed).is_err());
        unreviewed = expanded.clone();
        unreviewed["runtimeLocators"]["unavailable"]["ready::ready_source"] =
            json!("rewrite unavailable");
        assert!(
            seed_runtime_locators(&home, &unreviewed).is_err(),
            "negative READY results need a validated observer fallback"
        );
        let mut invalid = report.clone();
        invalid["runtimeLocators"]["results"]["bad"] = json!({"Err":"failed"});
        assert!(seed_runtime_locators(&home, &invalid).is_err());
        invalid = report.clone();
        invalid["locatorSource"] = json!("different");
        assert!(seed_runtime_locators(&home, &invalid).is_err());
        std::fs::remove_file(file).unwrap();
        std::fs::remove_dir(home).unwrap();
    }

    #[test]
    fn legacy_migration_only_runs_the_owned_checksum_verified_helper() {
        let home = std::env::temp_dir().join(format!("vencord-migration-{}", std::process::id()));
        let folder = home.join("installers/test");
        std::fs::create_dir_all(&folder).unwrap();
        let helper = folder.join("VencordInstallerCli.exe");
        std::fs::write(&helper, b"owned helper fixture").unwrap();
        let mut config = json!({"installerPath":helper,"files":{"VencordInstallerCli.exe":hash(&helper).unwrap()}});
        assert!(migration_helper(&config, &home).is_ok());
        config["files"]["VencordInstallerCli.exe"] = json!("00");
        assert!(migration_helper(&config, &home).is_err());
        config["installerPath"] = json!(std::env::current_exe().unwrap());
        assert!(migration_helper(&config, &home).is_err());
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn failure_dismissal_is_exact_and_clears_on_repair() {
        let old = json!({"failures":[{"check":"svg","reason":"ambiguous"}]});
        let different = json!({"failures":[{"check":"svg","reason":"absent"}]});
        let repaired = json!({"failures":[]});
        assert_ne!(keys(&old), keys(&different));
        let mut suppressed = keys(&old);
        suppressed.retain(|key| keys(&repaired).contains(key));
        assert!(suppressed.is_empty());
        assert!(!keys(&old).is_subset(&suppressed));
        assert!(restored_checks(&old, &different).is_empty());
        assert!(restored_checks(&old, &json!({"failures":[],"checked":0})).is_empty());
        assert_eq!(
            restored_checks(&old, &json!({"checks":{"svg":{"ok":true}}})),
            vec!["svg"]
        );
    }
}
