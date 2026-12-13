// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use serde_json::{Value, json};

pub fn normalize(mut value: Value) -> Result<Value, String> {
    if !value.is_object() {
        return Err("Settings must be a JSON object.".into());
    }
    if value.get("schemaVersion").is_some_and(|v| v != 1) {
        return Err("Unsupported native settings version.".into());
    }
    let mut defaults = json!({
        "schemaVersion": 1,
        "plugins": {"PhoenixSwitcher": {"enabled": true, "isFavorite": false}},
        "updates": {"checkOnStartup": true, "notify": true},
        "cloud": {"url":"https://api.vencord.dev/", "enabled":false, "settingsSync":false},
        "notifications": {"position": "bottom-right", "timeoutMs": 5000, "logLimit": 50}
    });
    for plugin in super::plugins::CATALOG {
        defaults["plugins"][plugin.name] = super::plugins::defaults(plugin.name);
    }
    fn fill(value: &mut Value, defaults: &Value) -> Result<(), String> {
        if let Some(fields) = defaults.as_object() {
            let object = value.as_object_mut().ok_or("Invalid settings section.")?;
            for (key, default) in fields {
                if let Some(current) = object.get_mut(key) {
                    fill(current, default)?;
                } else {
                    object.insert(key.clone(), default.clone());
                }
            }
        } else if (defaults.is_boolean() && !value.is_boolean())
            || (defaults.is_string() && !value.is_string())
            || (defaults.is_u64() && !value.is_u64())
        {
            return Err("Invalid native setting type.".into());
        }
        Ok(())
    }
    fill(&mut value, &defaults)?;
    for plugin in super::plugins::CATALOG
        .iter()
        .filter(|plugin| plugin.required())
    {
        value["plugins"][plugin.name]["enabled"] = json!(true);
    }
    if !matches!(
        value["notifications"]["position"].as_str(),
        Some("bottom-right" | "top-right")
    ) || value["notifications"]["timeoutMs"]
        .as_u64()
        .unwrap_or(u64::MAX)
        > 20000
        || value["notifications"]["logLimit"]
            .as_u64()
            .unwrap_or(u64::MAX)
            > 200
    {
        return Err("Invalid notification preferences.".into());
    }
    Ok(value)
}

pub fn read(path: &std::path::Path) -> Result<Value, String> {
    use std::io::Read;
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take(2097153)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > 2097152 {
        return Err("Native settings exceed 2 MiB.".into());
    }
    normalize(serde_json::from_slice(&bytes).map_err(|e| format!("Invalid settings JSON: {e}"))?)
}

pub fn write(path: &std::path::Path, value: Value) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(&normalize(value)?).map_err(|e| e.to_string())?;
    if bytes.len() > 2097152 {
        return Err("Native settings exceed 2 MiB.".into());
    }
    replace(path, &bytes)
}

pub fn replace(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn MoveFileExW(from: *const u16, to: *const u16, flags: u32) -> i32;
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let temp = path.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::write(&temp, bytes).map_err(|e| e.to_string())?;
    let wide = |p: &std::path::Path| {
        p.as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>()
    };
    if unsafe { MoveFileExW(wide(&temp).as_ptr(), wide(path).as_ptr(), 1 | 8) } == 0 {
        let error = std::io::Error::last_os_error().to_string();
        let _ = std::fs::remove_file(temp);
        return Err(error);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn backups_round_trip_and_rejected_writes_preserve_the_existing_file() {
        let root = std::env::temp_dir().join(format!("vencord-preferences-{}", std::process::id()));
        let file = root.join("backup.json");
        write(&file, json!({"plugins":{"PhoenixSwitcher":{"enabled":false}},"updates":{"notify":false},"future":{"kept":42}})).unwrap();
        let before = std::fs::read(&file).unwrap();
        let loaded = read(&file).unwrap();
        assert_eq!(loaded["updates"]["notify"], false);
        assert_eq!(loaded["plugins"]["PhoenixSwitcher"]["enabled"], false);
        assert_eq!(loaded["future"]["kept"], 42);
        assert!(write(&file, json!({"notifications":{"timeoutMs":"bad"}})).is_err());
        assert_eq!(std::fs::read(&file).unwrap(), before);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn older_settings_get_defaults_without_losing_plugin_or_future_fields() {
        let old = json!({"plugins":{"PhoenixSwitcher":{"enabled":false,"future":42}},"future":{"kept":true}});
        let data = normalize(old).unwrap();
        assert_eq!(data["plugins"]["PhoenixSwitcher"]["enabled"], false);
        assert_eq!(data["plugins"]["PhoenixSwitcher"]["future"], 42);
        assert_eq!(data["future"]["kept"], true);
        assert_eq!(data["updates"]["checkOnStartup"], true);
        assert_eq!(data["notifications"]["position"], "bottom-right");
        assert_eq!(data["notifications"]["logLimit"], 50);
    }
    #[test]
    fn invalid_backups_are_rejected_before_they_can_replace_settings() {
        for value in [
            json!([]),
            json!({"schemaVersion":99}),
            json!({"updates":{"checkOnStartup":"yes"}}),
            json!({"notifications":{"position":"middle"}}),
            json!({"notifications":{"timeoutMs":-1}}),
            json!({"notifications":{"logLimit":100000}}),
            json!({"plugins":{"PhoenixSwitcher":{"enabled":"true"}}}),
        ] {
            assert!(normalize(value).is_err());
        }
    }
}
