// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use phoenix_runtime_desktop::vencord_bridge as ui;
use std::{
    ffi::{c_char, c_void},
    path::PathBuf,
    sync::{
        Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
};

type Lifecycle = unsafe extern "system" fn(extern "system" fn(*const c_char)) -> u32;
struct Control {
    start: Lifecycle,
    stop: Lifecycle,
}
static CONTROL: OnceLock<Control> = OnceLock::new();
static DATA: OnceLock<Mutex<serde_json::Value>> = OnceLock::new();
static STARTED_ENABLED: AtomicBool = AtomicBool::new(false);
static STARTUP_PLUGINS: OnceLock<serde_json::Value> = OnceLock::new();
static ENABLED: AtomicBool = AtomicBool::new(false);
static CHANGE: Mutex<()> = Mutex::new(());

pub fn home() -> PathBuf {
    std::env::var_os("VENCORD_PHOENIX_TEST_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(std::env::var_os("APPDATA").unwrap_or_default())
                .join("Vencord")
                .join(
                    match std::env::current_exe()
                        .ok()
                        .and_then(|path| {
                            path.file_name()
                                .map(|name| name.to_string_lossy().to_ascii_lowercase())
                        })
                        .as_deref()
                    {
                        Some("discordcanary.exe") => "phoenix-canary",
                        Some("discordptb.exe") => "phoenix-ptb",
                        _ => "phoenix",
                    },
                )
        })
}

fn config_path() -> PathBuf {
    home().join("native-settings.json")
}

pub fn register(start: Lifecycle, stop: Lifecycle) -> Result<(), String> {
    let path = config_path();
    let data = if path.exists() {
        super::preferences::read(&path)?
    } else {
        super::preferences::normalize(serde_json::json!({}))?
    };
    let enabled = data["plugins"]["PhoenixSwitcher"]["enabled"]
        .as_bool()
        .unwrap_or(true);
    let _ = STARTUP_PLUGINS.set(data["plugins"].clone());
    DATA.set(Mutex::new(data))
        .map_err(|_| "Settings already registered")?;
    if CONTROL.get().is_some() {
        return Err("Plugin control already registered".into());
    }
    if enabled {
        let result = unsafe { start(super::plugin_log) };
        if result != 0 {
            return Err(format!("Plugin start failed: {result}"));
        }
    }
    STARTED_ENABLED.store(enabled, Ordering::Release);
    ENABLED.store(enabled, Ordering::Release);
    CONTROL
        .set(Control { start, stop })
        .map_err(|_| "Plugin control already registered")?;
    Ok(())
}

pub fn enabled() -> bool {
    ENABLED.load(Ordering::Acquire)
}

pub fn ready() -> bool {
    CONTROL.get().is_some()
}

pub fn config() -> serde_json::Value {
    DATA.get()
        .map(|value| value.lock().unwrap_or_else(|e| e.into_inner()).clone())
        .unwrap_or_else(|| {
            super::preferences::normalize(serde_json::json!({})).expect("default settings")
        })
}

pub fn flag(section: &str, key: &str) -> bool {
    config()[section][key].as_bool().unwrap_or(false)
}

pub fn change(section: &str, key: &str, value: serde_json::Value) -> Result<(), String> {
    let _guard = CHANGE.lock().map_err(|_| "Settings lock poisoned")?;
    let mut data = config();
    data[section][key] = value;
    commit(data)
}

#[cfg(test)]
pub fn set_favorite(favorite: bool) -> Result<(), String> {
    let _guard = CHANGE.lock().map_err(|_| "Settings lock poisoned")?;
    let mut data = config();
    data["plugins"]["PhoenixSwitcher"]["isFavorite"] = serde_json::json!(favorite);
    commit(data)
}

pub fn plugin_option(name: &str, key: &str, value: serde_json::Value) -> Result<(), String> {
    if key == "enabled"
        && super::plugins::CATALOG
            .iter()
            .any(|plugin| plugin.name == name && plugin.required())
    {
        return Err("Required plugins cannot be disabled.".into());
    }
    if name == "PhoenixSwitcher" && key == "enabled" {
        return set_enabled(value.as_bool().ok_or("Expected a boolean")?);
    }
    if !super::plugins::CATALOG
        .iter()
        .any(|plugin| plugin.name == name)
        || super::plugins::defaults(name).get(key).is_none()
    {
        return Err("Unknown native plugin setting".into());
    }
    let _guard = CHANGE.lock().map_err(|_| "Settings lock poisoned")?;
    let mut data = config();
    data["plugins"][name][key] = value;
    commit(data)
}

fn commit(data: serde_json::Value) -> Result<(), String> {
    let data = super::preferences::normalize(data)?;
    super::preferences::write(&config_path(), data.clone())?;
    *DATA
        .get()
        .ok_or("Settings not ready")?
        .lock()
        .map_err(|_| "Settings lock poisoned")? = data;
    super::cloud::mark_dirty();
    super::settings_ui::apply_preferences();
    Ok(())
}

pub fn restore_value(data: serde_json::Value) -> Result<(), String> {
    restore_at_generation(data, None, false).map(|_| ())
}
pub fn restore_cloud(data: serde_json::Value, expected: Option<u64>) -> Result<u64, String> {
    restore_at_generation(data, expected, true)
}
fn restore_at_generation(
    mut data: serde_json::Value,
    expected: Option<u64>,
    cloud: bool,
) -> Result<u64, String> {
    let _guard = CHANGE.lock().map_err(|_| "Settings lock poisoned")?;
    if expected.is_some_and(|generation| super::cloud::generation() != generation) {
        return Err("Local settings changed during cloud sync. Please retry.".into());
    }
    let previous = config();
    if cloud {
        data["cloud"] = previous["cloud"].clone();
    }
    let data = super::preferences::normalize(data)?;
    let on = data["plugins"]["PhoenixSwitcher"]["enabled"]
        .as_bool()
        .unwrap_or(true);
    super::preferences::write(&home().join("backups/before-last-restore.json"), previous)?;
    change_plugin(on, data)?;
    Ok(super::cloud::generation())
}

pub fn set_enabled(on: bool) -> Result<(), String> {
    let _guard = CHANGE.lock().map_err(|_| "Plugin control lock poisoned")?;
    let mut data = config();
    data["plugins"]["PhoenixSwitcher"]["enabled"] = serde_json::json!(on);
    change_plugin(on, data)
}

fn change_plugin(on: bool, data: serde_json::Value) -> Result<(), String> {
    let control = CONTROL.get().ok_or("Plugin control not ready")?;
    let previous = enabled();
    if on == previous {
        return commit(data);
    }
    let action = if on { control.start } else { control.stop };
    let result = unsafe { action(super::plugin_log) };
    if result != 0 {
        return Err(format!("Plugin lifecycle failed: {result}"));
    }
    if let Err(error) = commit(data) {
        let rollback = if previous {
            control.start
        } else {
            control.stop
        };
        let rollback_result = unsafe { rollback(super::plugin_log) };
        if rollback_result != 0 {
            ENABLED.store(on, Ordering::Release);
        }
        return Err(format!(
            "Could not save settings: {error}; rollback={rollback_result}"
        ));
    }
    ENABLED.store(on, Ordering::Release);
    Ok(())
}

pub fn render(out: *mut ui::RawAnyElement, window: *mut c_void, app: *mut c_void) -> bool {
    ui::with_app(app, || super::settings_ui::render(out, window, app))
}

pub fn needs_restart() -> bool {
    enabled() != STARTED_ENABLED.load(Ordering::Acquire)
        || STARTUP_PLUGINS
            .get()
            .is_some_and(|before| plugin_restart_changes(before, &config()["plugins"]))
}
fn plugin_restart_changes(before: &serde_json::Value, after: &serde_json::Value) -> bool {
    super::plugins::CATALOG.iter().any(|plugin| {
        before[plugin.name]["enabled"] != after[plugin.name]["enabled"]
            || super::plugins::definitions(plugin.name)
                .iter()
                .any(|definition| {
                    definition["restartNeeded"] == true
                        && definition["key"]
                            .as_str()
                            .is_some_and(|key| before[plugin.name][key] != after[plugin.name][key])
                })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_plugin_restart_requirements_clear_after_reverting_and_ignore_favorites() {
        let before =
            super::super::preferences::normalize(serde_json::json!({})).unwrap()["plugins"].clone();
        let mut after = before.clone();
        after["FakeNitro"]["enabled"] = serde_json::json!(true);
        assert!(plugin_restart_changes(&before, &after));
        after["FakeNitro"]["enabled"] = serde_json::json!(false);
        after["FakeNitro"]["isFavorite"] = serde_json::json!(true);
        assert!(!plugin_restart_changes(&before, &after));
        after["MessageLogger"]["collapseDeleted"] = serde_json::json!(true);
        assert!(plugin_restart_changes(&before, &after));
    }
    unsafe extern "system" fn lifecycle(_: extern "system" fn(*const c_char)) -> u32 {
        0
    }
    #[test]
    fn plugin_changes_preserve_preferences_and_invalid_restore_keeps_the_live_config() {
        let _guard = crate::TEST_HOME.lock().unwrap_or_else(|e| e.into_inner());
        let root = std::env::temp_dir().join(format!(
            "vencord-native-settings-test-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&root).unwrap();
        unsafe {
            std::env::set_var("VENCORD_PHOENIX_TEST_HOME", &root);
        }
        super::super::preferences::write(&root.join("native-settings.json"), serde_json::json!({"plugins":{"PhoenixSwitcher":{"enabled":true,"extra":42}},"future":{"kept":true}})).unwrap();
        register(lifecycle, lifecycle).unwrap();
        change("updates", "notify", serde_json::json!(false)).unwrap();
        set_favorite(true).unwrap();
        set_enabled(false).unwrap();
        let saved = super::super::preferences::read(&root.join("native-settings.json")).unwrap();
        assert_eq!(saved["updates"]["notify"], false);
        assert_eq!(saved["plugins"]["PhoenixSwitcher"]["enabled"], false);
        assert_eq!(saved["plugins"]["PhoenixSwitcher"]["isFavorite"], true);
        assert_eq!(saved["plugins"]["PhoenixSwitcher"]["extra"], 42);
        assert_eq!(saved["future"]["kept"], true);
        assert!(needs_restart());
        let pending = super::super::cloud::generation();
        change("updates", "checkOnStartup", serde_json::json!(false)).unwrap();
        let local = config();
        assert!(restore_cloud(saved.clone(), Some(pending)).is_err());
        assert_eq!(config(), local);
        change("updates", "checkOnStartup", serde_json::json!(true)).unwrap();
        let bad = root.join("invalid.json");
        std::fs::write(&bad, "[]").unwrap();
        assert!(super::super::backup::import_file(&bad).is_err());
        assert_eq!(config(), saved);
        assert!(!enabled());
        let good = root.join("good.json");
        super::super::preferences::write(&good,serde_json::json!({"plugins":{"PhoenixSwitcher":{"enabled":true}},"notifications":{"position":"top-right"}})).unwrap();
        super::super::backup::import_file(&good).unwrap();
        assert!(enabled());
        assert!(!needs_restart());
        assert_eq!(
            super::super::preferences::read(&root.join("backups/before-last-restore.json"))
                .unwrap(),
            saved
        );
        unsafe {
            std::env::remove_var("VENCORD_PHOENIX_TEST_HOME");
        }
        std::fs::remove_dir_all(root).unwrap();
    }
}
