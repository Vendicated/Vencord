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
static ENABLED: AtomicBool = AtomicBool::new(false);
static STATUS: Mutex<String> = Mutex::new(String::new());
static CHANGE: Mutex<()> = Mutex::new(());
static SWITCH: ui::RcFnVtbl = ui::RcFnVtbl::for_u64(switch_changed as *const c_void);

pub fn home() -> PathBuf {
    std::env::var_os("VENCORD_PHOENIX_TEST_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(std::env::var_os("APPDATA").unwrap_or_default()).join("Vencord/phoenix")
        })
}

fn config_path() -> PathBuf {
    home().join("native-settings.json")
}

pub fn register(start: Lifecycle, stop: Lifecycle) -> Result<(), String> {
    let path = config_path();
    let enabled = if path.exists() {
        let config: serde_json::Value =
            serde_json::from_slice(&std::fs::read(path).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
        config["plugins"]["PhoenixSwitcher"]["enabled"]
            .as_bool()
            .ok_or("Invalid PhoenixSwitcher enabled setting")?
    } else {
        true
    };
    if CONTROL.get().is_some() {
        return Err("Plugin control already registered".into());
    }
    if enabled {
        let result = unsafe { start(super::plugin_log) };
        if result != 0 {
            return Err(format!("Plugin start failed: {result}"));
        }
    }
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

fn save(enabled: bool) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn MoveFileExW(from: *const u16, to: *const u16, flags: u32) -> i32;
    }
    let path = config_path();
    std::fs::create_dir_all(home()).map_err(|e| e.to_string())?;
    let temp = path.with_extension(format!("{}.tmp", std::process::id()));
    let value = serde_json::json!({"plugins":{"PhoenixSwitcher":{"enabled":enabled}}});
    std::fs::write(
        &temp,
        serde_json::to_vec_pretty(&value).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let wide = |p: &std::path::Path| {
        p.as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>()
    };
    if unsafe { MoveFileExW(wide(&temp).as_ptr(), wide(&path).as_ptr(), 1 | 8) } == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(())
}

pub fn set_enabled(on: bool) -> Result<(), String> {
    let _guard = CHANGE.lock().map_err(|_| "Plugin control lock poisoned")?;
    let control = CONTROL.get().ok_or("Plugin control not ready")?;
    let previous = enabled();
    if on == previous {
        return Ok(());
    }
    let action = if on { control.start } else { control.stop };
    let result = unsafe { action(super::plugin_log) };
    if result != 0 {
        return Err(format!("Plugin lifecycle failed: {result}"));
    }
    if let Err(error) = save(on) {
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

unsafe fn switch_changed(_: *const u64, checked: u8, _: *mut c_void, _: *mut c_void) {
    let _ = std::panic::catch_unwind(|| {
        let result = set_enabled(checked != 0);
        let message = result.err().unwrap_or_default();
        if !message.is_empty() {
            super::log(&message);
        }
        if let Ok(mut status) = STATUS.lock() {
            *status = message;
        }
        ui::refresh();
    });
}

pub fn render(out: *mut ui::RawAnyElement, _: *mut c_void, _: *mut c_void) -> bool {
    let Some(mut page) = ui::v_stack(16.0) else {
        return false;
    };
    let title = match ui::selected_tab() {
        ui::Tab::Plugins => "Plugins",
        ui::Tab::Updater => "Updater",
        _ => "Vencord",
    };
    if let Some(heading) = ui::text_block(title, "Vencord for Phoenix · Early beta") {
        page = ui::push_div(page, heading);
    }
    if ui::selected_tab() == ui::Tab::Updater {
        page = super::updater::render(page);
    } else if ui::selected_tab() == ui::Tab::Plugins {
        let Some(control) = ui::build_raw_switch(
            "vencord-phoenix-switcher",
            "PhoenixSwitcher",
            Some(
                "Handles the local Phoenix access screen. Changes take effect after restarting Discord.",
            ),
            enabled(),
            &raw const SWITCH,
            0,
        ) else {
            return false;
        };
        page = ui::push_div(page, control);
    } else {
        if let Some(info) = ui::text_block(
            "Plugin support",
            "Only plugins with a Phoenix implementation can run here. Manage them in Plugins.",
        ) {
            page = ui::push_div(page, info);
        }
        if let Some(about) = ui::text_block(
            "About",
            "Native settings bridge based on Sunbird, licensed under EUPL-1.2.",
        ) {
            page = ui::push_div(page, about);
        }
    }
    if let Ok(status) = STATUS.lock() {
        if !status.is_empty() {
            if let Some(error) = ui::text_block("Plugin change failed", &status) {
                page = ui::push_div(page, error);
            }
        }
    }
    ui::write_any(page, out);
    true
}
