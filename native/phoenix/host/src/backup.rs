// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later
use serde_json::{Value, json};
pub const MAX_BYTES: u64 = 2 * 1024 * 1024;
fn safe(value: &Value) -> bool {
    match value {
        Value::Object(map) => map.iter().all(|(key, value)| {
            !matches!(key.as_str(), "__proto__" | "constructor" | "prototype") && safe(value)
        }),
        Value::Array(rows) => rows.iter().all(safe),
        _ => true,
    }
}
pub fn decode(mut value: Value) -> Result<Value, String> {
    if !safe(&value) {
        return Err("Unsafe settings keys in backup.".into());
    }
    if value.get("settings").is_none() && value.get("quickCss").is_none() {
        return super::preferences::normalize(value);
    }
    if !value["settings"].is_object() || !value["quickCss"].is_string() {
        return Err("Invalid Vencord settings backup.".into());
    }
    let mut native =
        if let Some(native) = value["settings"].as_object_mut().unwrap().remove("phoenix") {
            super::preferences::normalize(native)?
        } else {
            let mut native = json!({});
            if let Some(plugin) = value["settings"]["plugins"].get("PhoenixSwitcher") {
                native["plugins"] = json!({"PhoenixSwitcher":plugin});
            }
            if let Some(n) = value["settings"]["notifications"].as_object() {
                if let Some(p) = n.get("position") {
                    native["notifications"] = json!({"position":p});
                }
                if let Some(t) = n.get("timeout") {
                    native["notifications"]["timeoutMs"] = t.clone();
                }
                if let Some(l) = n.get("logLimit") {
                    native["notifications"]["logLimit"] = l.clone();
                }
            }
            super::preferences::normalize(native)?
        };
    native["portable"] = value;
    Ok(native)
}
pub fn encode(mut value: Value) -> Value {
    let mut envelope = value
        .as_object_mut()
        .and_then(|map| map.remove("portable"))
        .filter(|v| v["settings"].is_object() && v["quickCss"].is_string())
        .unwrap_or_else(|| json!({"settings":{},"quickCss":""}));
    envelope["settings"]["phoenix"] = value;
    envelope
}
pub fn read(path: &std::path::Path) -> Result<Value, String> {
    use std::io::Read;
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("Settings backup exceeds 2 MiB.".into());
    }
    decode(serde_json::from_slice(&bytes).map_err(|e| format!("Invalid settings JSON: {e}"))?)
}
pub fn export_file(path: &std::path::Path) -> Result<(), String> {
    let data = encode(super::settings::config());
    super::preferences::replace(
        path,
        &serde_json::to_vec_pretty(&data).map_err(|e| e.to_string())?,
    )
}
pub fn import_file(path: &std::path::Path) -> Result<(), String> {
    super::settings::restore_value(read(path)?)
}
pub fn import_dialog() -> Result<String, String> {
    let Some(path) = super::dialogs::choose(false)? else {
        return Ok(String::new());
    };
    import_file(&path)?;
    Ok("Settings successfully imported. Restart Phoenix to apply plugin changes.".into())
}
pub fn export_dialog() -> Result<String, String> {
    let Some(path) = super::dialogs::choose(true)? else {
        return Ok(String::new());
    };
    export_file(&path)?;
    Ok("Settings exported successfully.".into())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn classic_backup_round_trip_preserves_css_theme_links_and_unported_plugins() {
        let input = json!({"settings":{"plugins":{"Other":{"enabled":true},"PhoenixSwitcher":{"enabled":false}},"themeLinks":["https://example.com/theme.css"],"future":42},"quickCss":"body { color: red; }"});
        let native = decode(input.clone()).unwrap();
        assert_eq!(native["plugins"]["PhoenixSwitcher"]["enabled"], false);
        let output = encode(native);
        assert_eq!(output["quickCss"], input["quickCss"]);
        assert_eq!(
            output["settings"]["themeLinks"],
            input["settings"]["themeLinks"]
        );
        assert_eq!(
            output["settings"]["plugins"]["Other"],
            input["settings"]["plugins"]["Other"]
        );
        assert_eq!(
            output["settings"]["phoenix"]["plugins"]["PhoenixSwitcher"]["enabled"],
            false
        );
    }
    #[test]
    fn unsafe_or_malformed_exports_are_rejected() {
        for value in [
            json!({"settings":[],"quickCss":""}),
            json!({"settings":{},"quickCss":3}),
            json!({"settings":{"plugins":{"constructor":{}}},"quickCss":""}),
        ] {
            assert!(decode(value).is_err());
        }
    }
}
