// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use phoenix_runtime_desktop::vencord_bridge as ui;
use serde_json::Value;
use std::{
    ffi::c_void,
    fs::OpenOptions,
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Command, Stdio},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

enum State {
    Idle,
    Checking,
    Ready(Value),
    Updating,
    Error(String),
}

static STATE: Mutex<State> = Mutex::new(State::Idle);
static BUSY: AtomicBool = AtomicBool::new(false);
static BUTTON: ui::RcFnVtbl = ui::RcFnVtbl::for_u64(clicked as *const c_void);

fn command() -> Result<Command, String> {
    let home = super::settings::home();
    let bytes = std::fs::read(home.join("bootstrap/launch.json")).map_err(|e| e.to_string())?;
    let config: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    let helper = PathBuf::from(
        config["installerPath"]
            .as_str()
            .ok_or("Reinstall Phoenix with the current installer to enable native updates.")?,
    );
    let helper = helper.canonicalize().map_err(|e| e.to_string())?;
    let installers = home
        .join("installers")
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if !helper.starts_with(installers)
        || helper.file_name().and_then(|s| s.to_str()) != Some("VencordInstallerCli.exe")
    {
        return Err("The installed Phoenix update helper path is invalid.".into());
    }
    let root = config["discordRoot"]
        .as_str()
        .ok_or("Missing Phoenix installation path")?;
    let version = config["version"]
        .as_str()
        .ok_or("Missing supported Phoenix version")?;
    if version.is_empty() || !version.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        return Err("Invalid Phoenix client version".into());
    }
    let mut cmd = Command::new(helper);
    cmd.env_remove("VENCORD_DEV_INSTALL")
        .env_remove("VENCORD_USER_DATA_DIR");
    cmd.arg("--location")
        .arg(PathBuf::from(root).join(format!("phoenix-{version}")));
    cmd.creation_flags(0x08000000);
    Ok(cmd)
}

fn set(state: State) {
    if let Ok(mut value) = STATE.lock() {
        *value = state;
    }
    ui::refresh();
}

pub fn check() {
    if BUSY
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    set(State::Checking);
    std::thread::spawn(|| {
        let result = command().and_then(query);
        BUSY.store(false, Ordering::Release);
        set(match result {
            Ok(data) => State::Ready(data),
            Err(error) => State::Error(error),
        });
    });
}

fn query(mut command: Command) -> Result<Value, String> {
    let result = command
        .arg("--check-updates")
        .output()
        .map_err(|e| e.to_string())?;
    let data: Value = serde_json::from_slice(&result.stdout)
        .map_err(|_| "The updater returned an invalid response.")?;
    if !result.status.success() {
        return Err(data["error"]
            .as_str()
            .unwrap_or("Unable to check for updates.")
            .to_owned());
    }
    if !data["supported"].is_boolean() || !data["updateAvailable"].is_boolean() {
        return Err("The updater response is missing compatibility information.".into());
    }
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn owned_helper_checks_use_the_installed_location_and_reject_redirects() {
        let root =
            std::env::temp_dir().join(format!("vencord-updater-test-{}", std::process::id()));
        let helper_dir = root.join("installers/fixture");
        std::fs::create_dir_all(&helper_dir).unwrap();
        std::fs::create_dir_all(root.join("bootstrap")).unwrap();
        let source = root.join("helper.rs");
        std::fs::write(
            &source,
            r#"fn main() {
            let args: Vec<String> = std::env::args().skip(1).collect();
            assert!(args.iter().any(|arg| arg == "--check-updates"));
            assert!(args.iter().any(|arg| arg == "--location"));
            assert!(args.iter().any(|arg| arg.ends_with("phoenix-2.0.101321")));
            println!("{{\"supported\":true,\"updateAvailable\":false,\"message\":\"up to date\"}}");
        }"#,
        )
        .unwrap();
        let helper = helper_dir.join("VencordInstallerCli.exe");
        assert!(
            Command::new("rustc")
                .args(["+1.100.1", "--edition", "2024"])
                .arg(&source)
                .arg("-o")
                .arg(&helper)
                .status()
                .unwrap()
                .success()
        );
        let mut config = serde_json::json!({"installerPath": helper, "discordRoot": root.join("client"), "version":"2.0.101321"});
        let launch = root.join("bootstrap/launch.json");
        std::fs::write(&launch, serde_json::to_vec(&config).unwrap()).unwrap();
        // This single host test owns the environment for the lifetime of the command check.
        unsafe { std::env::set_var("VENCORD_PHOENIX_TEST_HOME", &root) };
        let report = query(command().unwrap()).unwrap();
        assert_eq!(report["supported"], true);
        assert_eq!(report["updateAvailable"], false);
        config["installerPath"] = serde_json::json!(std::env::current_exe().unwrap());
        std::fs::write(&launch, serde_json::to_vec(&config).unwrap()).unwrap();
        assert!(command().unwrap_err().contains("path is invalid"));
        unsafe { std::env::remove_var("VENCORD_PHOENIX_TEST_HOME") };
        std::fs::remove_dir_all(root).unwrap();
    }
}

fn update() {
    let allowed = STATE.lock().ok().is_some_and(|value| matches!(&*value, State::Ready(data) if data["supported"] == true && data["updateAvailable"] == true));
    if !allowed
        || BUSY
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
    {
        return;
    }
    set(State::Updating);
    std::thread::spawn(|| {
        let result = (|| {
            let log = OpenOptions::new()
                .create(true)
                .append(true)
                .open(super::settings::home().join("updater.log"))
                .map_err(|e| e.to_string())?;
            let stderr = log.try_clone().map_err(|e| e.to_string())?;
            let result = command()?
                .arg("--repair")
                .stdout(Stdio::from(log))
                .stderr(Stdio::from(stderr))
                .status()
                .map_err(|e| e.to_string())?;
            if !result.success() {
                return Err("Update failed. See the Phoenix updater.log for details.".into());
            }
            Ok(())
        })();
        BUSY.store(false, Ordering::Release);
        set(match result {
            Ok(()) => State::Idle,
            Err(error) => State::Error(error),
        });
    });
}

unsafe extern "C" fn clicked(id: *const u64, _: *const c_void, _: *mut c_void, _: *mut c_void) {
    if id.is_null() {
        return;
    }
    let _ = std::panic::catch_unwind(|| {
        // GPUI owns the callback allocation and passes its stored action id.
        match unsafe { *id } {
            1 => check(),
            2 => update(),
            _ => (),
        }
    });
}

pub fn render(mut page: ui::RawDiv) -> ui::RawDiv {
    let Ok(state) = STATE.lock() else {
        return page;
    };
    let message = match &*state {
        State::Idle => "Check for Vencord updates for Phoenix.",
        State::Checking => "Checking for updates...",
        State::Updating => "Installing the update. Phoenix will close and restart automatically.",
        State::Ready(data) => data["message"]
            .as_str()
            .unwrap_or("Update check completed."),
        State::Error(error) => error,
    };
    if let Some(text) = ui::text_block("Updates", message) {
        page = ui::push_div(page, text);
    }
    if let State::Ready(data) = &*state {
        let installed = data["installedVersion"].as_str().unwrap_or("Unknown");
        let latest = data["latestVersion"].as_str().unwrap_or("Unknown");
        if let Some(text) = ui::text_block(
            "Version",
            &format!("Installed: {installed} · Latest: {latest}"),
        ) {
            page = ui::push_div(page, text);
        }
    }
    if !BUSY.load(Ordering::Acquire) {
        if let Some(button) = ui::build_raw_button(
            "vencord-check-updates",
            "Check for Updates",
            ui::BtnVariant::Secondary,
            ui::BtnSize::Medium,
            &raw const BUTTON,
            1,
        ) {
            page = ui::push_raw_button(page, button);
        }
        if matches!(&*state, State::Ready(data) if data["supported"] == true && data["updateAvailable"] == true)
        {
            if let Some(button) = ui::build_raw_button(
                "vencord-apply-update",
                "Update and Restart",
                ui::BtnVariant::Primary,
                ui::BtnSize::Medium,
                &raw const BUTTON,
                2,
            ) {
                page = ui::push_raw_button(page, button);
            }
        }
    }
    page
}
