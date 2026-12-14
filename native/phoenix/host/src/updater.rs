// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use phoenix_runtime_desktop::vencord_bridge as ui;
use serde_json::Value;
use std::{
    ffi::c_void,
    fs::OpenOptions,
    io::Read,
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Command, Stdio},
    sync::{
        Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{Duration, Instant},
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
static CANCEL_CHECK: AtomicBool = AtomicBool::new(false);
static NOTIFIED: AtomicBool = AtomicBool::new(false);
static NOTICE_ID: AtomicU64 = AtomicU64::new(0);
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
    let running = std::env::current_exe().map_err(|e| e.to_string())?;
    let version = running
        .parent()
        .and_then(|dir| dir.file_name())
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix("phoenix-"))
        .or_else(|| config["version"].as_str())
        .ok_or("Missing Phoenix version")?;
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

fn finish(state: State) {
    {
        let mut value = STATE.lock().unwrap_or_else(|e| e.into_inner());
        *value = state;
        BUSY.store(false, Ordering::Release);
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
    CANCEL_CHECK.store(false, Ordering::Release);
    set(State::Checking);
    super::log("Updater: checking the configured release channel (60 second deadline)");
    let worker = std::thread::Builder::new().name("vencord-update-check".into()).spawn(|| {
        let started = Instant::now();
        let result = std::panic::catch_unwind(|| command().and_then(query))
            .unwrap_or_else(|_| Err("Update check stopped unexpectedly. Please try again.".into()));
        let pending_notice = match result {
            Ok(data) => {
                super::log(&format!(
                    "Updater: check completed in {}ms installed={} latest={} supported={} update_available={}",
                    started.elapsed().as_millis(), data["installedVersion"], data["latestVersion"], data["supported"], data["updateAvailable"]
                ));
                if notice_for(&data).is_none() { clear_notice(); }
                finish(State::Ready(data.clone()));
                Some(data)
            }
            Err(error) => {
                super::log(&format!("Updater: check failed after {}ms: {error}", started.elapsed().as_millis()));
                finish(State::Error(error));
                None
            }
        };
        if let Some(data) = pending_notice { notify_when_ready(data); }
    });
    if let Err(error) = worker {
        finish(State::Error(format!(
            "Could not start the update check: {error}"
        )));
    }
}

fn notice_for(data: &Value) -> Option<ui::Notice> {
    if data["updateAvailable"] != true {
        return None;
    }
    let mut notice = ui::Notice::plain(
        "Vencord",
        "A Vencord update is available!",
        Some("Click here to view the update"),
    );
    notice.duration = None;
    notice.no_persist = true;
    notice.on_click = Some(std::sync::Arc::new(super::settings_ui::open_updater));
    Some(notice)
}

fn clear_notice() {
    let id = NOTICE_ID.swap(0, Ordering::AcqRel);
    if id != 0 {
        ui::dismiss_notice(id);
    }
}

fn wait_for_notification(
    mut ready: impl FnMut() -> bool,
    mut current: impl FnMut() -> bool,
    mut pause: impl FnMut(),
) -> bool {
    loop {
        if !current() {
            return false;
        }
        if ready() {
            return true;
        }
        pause();
    }
}

fn notice_is_current(data: &Value) -> bool {
    !NOTIFIED.load(Ordering::Acquire)
        && super::settings::flag("updates", "notify")
        && STATE.lock().ok().is_some_and(|state| {
            matches!(&*state,
            State::Ready(current) if notice_for(current).is_some()
                && current["latestVersion"] == data["latestVersion"])
        })
}

fn notify_when_ready(data: Value) {
    let Some(notice) = notice_for(&data) else {
        return;
    };
    let started = Instant::now();
    let mut deferred = false;
    if !wait_for_notification(
        ui::notifications_ready,
        || notice_is_current(&data),
        || {
            if !deferred && started.elapsed() >= Duration::from_secs(30) {
                deferred = true;
                super::log("Updater: update card pending until the native window is ready");
            }
            std::thread::sleep(Duration::from_millis(250));
        },
    ) {
        return;
    }
    if deferred {
        super::log("Updater: native window ready; resuming the pending update card");
    }
    // Match classic Vencord's startup delay so the card appears after the client settles.
    std::thread::sleep(Duration::from_secs(10));
    if !notice_is_current(&data)
        || NOTIFIED
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
    {
        return;
    }
    if let Some(id) = super::notifications::show(notice) {
        NOTICE_ID.store(id, Ordering::Release);
        super::log("Updater: bottom-right update card shown");
    } else {
        NOTIFIED.store(false, Ordering::Release);
        super::log("Updater: update card could not be shown");
    }
}

fn query(command: Command) -> Result<Value, String> {
    query_with_deadline(command, Duration::from_secs(60), &CANCEL_CHECK)
}

struct CheckOutput(PathBuf);
impl Drop for CheckOutput {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn query_with_deadline(
    mut command: Command,
    timeout: Duration,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let output_path = std::env::temp_dir().join(format!(
        "vencord-update-check-{}-{}.json",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&output_path)
        .map_err(|e| e.to_string())?;
    let output = CheckOutput(output_path);
    // A file avoids an unbounded pipe read if another process inherits the helper's handles.
    let mut child = command
        .arg("--check-updates")
        .stdin(Stdio::null())
        .stdout(Stdio::from(file))
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let started = Instant::now();
    super::log(&format!("Updater: check helper pid={}", child.id()));
    let status = loop {
        let failure = if cancel.load(Ordering::Acquire) {
            Some("Update check cancelled. You can check again.".to_owned())
        } else if started.elapsed() >= timeout {
            Some("Update check timed out. Check your connection and try again.".to_owned())
        } else {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => None,
                Err(error) => Some(format!("Could not read the update helper status: {error}")),
            }
        };
        if let Some(error) = failure {
            // Only the read-only check helper is stopped; an installation is never cancelled here.
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
        std::thread::sleep(Duration::from_millis(25));
    };
    let mut bytes = Vec::new();
    std::fs::File::open(&output.0)
        .map_err(|e| e.to_string())?
        .take(1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > 1024 * 1024 {
        return Err("The updater response is too large.".into());
    }
    let data: Value =
        serde_json::from_slice(&bytes).map_err(|_| "The updater returned an invalid response.")?;
    if !status.success() {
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
    fn notification_waits_for_late_window_readiness_and_cancels_stale_work() {
        let polls = std::cell::Cell::new(0);
        assert!(
            wait_for_notification(
                || polls.get() >= 200,
                || true,
                || polls.set(polls.get() + 1),
            ),
            "a background client becoming ready after 50 seconds must still get its card"
        );
        polls.set(0);
        assert!(!wait_for_notification(
            || false,
            || polls.get() < 8,
            || polls.set(polls.get() + 1),
        ));
        assert_eq!(
            polls.get(),
            8,
            "obsolete or disabled notices must stop waiting"
        );
    }

    #[test]
    fn available_compatibility_repairs_remain_actionable() {
        let mut report = serde_json::json!({"supported":true,"updateAvailable":true,"latestVersion":"new-build"});
        let notice = notice_for(&report).unwrap();
        assert_eq!(notice.source, "Vencord");
        assert_eq!(
            notice.body.as_deref(),
            Some("Click here to view the update")
        );
        assert!(notice.duration.is_none());
        assert!(notice.actions.is_empty());
        assert!(!notice.pressable);
        assert!(notice.on_click.is_some());
        assert!(notice.no_persist);
        report["supported"] = serde_json::json!(false);
        assert!(
            notice_for(&report).is_some(),
            "a compatibility repair must remain discoverable; installation performs its own preflight"
        );
        report["supported"] = serde_json::json!(true);
        report["updateAvailable"] = serde_json::json!(false);
        assert!(notice_for(&report).is_none());
        assert!(notice_for(&serde_json::json!({})).is_none());
    }

    #[test]
    fn owned_helper_checks_use_the_installed_location_and_reject_redirects() {
        let _guard = crate::TEST_HOME.lock().unwrap_or_else(|e| e.into_inner());
        let root =
            std::env::temp_dir().join(format!("vencord-updater-test-{}", std::process::id()));
        let helper_dir = root.join("installers/fixture");
        std::fs::create_dir_all(&helper_dir).unwrap();
        std::fs::create_dir_all(root.join("bootstrap")).unwrap();
        let source = root.join("helper.rs");
        std::fs::write(
            &source,
            r#"fn main() {
            match std::env::var("CHECK_RESPONSE").unwrap_or_default().as_str() {
                "invalid" => { println!("not json"); return; }
                "error" => { println!("{{\"error\":\"fixture failure\"}}"); std::process::exit(1); }
                _ => ()
            }
            if std::env::var_os("HANG_CHECK").is_some() {
                std::thread::sleep(std::time::Duration::from_secs(2));
            }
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
        let mut slow = command().unwrap();
        slow.env("HANG_CHECK", "1");
        let started = Instant::now();
        let result = query_with_deadline(slow, Duration::from_millis(150), &AtomicBool::new(false));
        assert!(
            started.elapsed() < Duration::from_secs(1),
            "a stalled helper must not hold the update check open"
        );
        assert!(result.unwrap_err().contains("timed out"));
        let cancel = AtomicBool::new(false);
        std::thread::scope(|scope| {
            scope.spawn(|| {
                std::thread::sleep(Duration::from_millis(100));
                cancel.store(true, Ordering::Release);
            });
            let mut slow = command().unwrap();
            slow.env("HANG_CHECK", "1");
            let started = Instant::now();
            assert!(
                query_with_deadline(slow, Duration::from_secs(10), &cancel)
                    .unwrap_err()
                    .contains("cancelled")
            );
            assert!(started.elapsed() < Duration::from_secs(1));
        });
        for (mode, error) in [
            ("invalid", "invalid response"),
            ("error", "fixture failure"),
        ] {
            let mut cmd = command().unwrap();
            cmd.env("CHECK_RESPONSE", mode);
            assert!(query(cmd).unwrap_err().contains(error));
        }
        assert!(
            query(command().unwrap()).is_ok(),
            "a successful retry must work after a timeout or cancellation"
        );
        config["installerPath"] = serde_json::json!(std::env::current_exe().unwrap());
        std::fs::write(&launch, serde_json::to_vec(&config).unwrap()).unwrap();
        assert!(command().unwrap_err().contains("path is invalid"));
        unsafe { std::env::remove_var("VENCORD_PHOENIX_TEST_HOME") };
        std::fs::remove_dir_all(root).unwrap();
    }
}

fn update() {
    let allowed = STATE.lock().ok().is_some_and(
        |value| matches!(&*value, State::Ready(data) if data["updateAvailable"] == true),
    );
    if !allowed
        || BUSY
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
    {
        return;
    }
    clear_notice();
    set(State::Updating);
    std::thread::spawn(|| {
        let result = (|| {
            let _ = command()?;
            let log = OpenOptions::new()
                .create(true)
                .append(true)
                .open(super::settings::home().join("updater.log"))
                .map_err(|e| e.to_string())?;
            let stderr = log.try_clone().map_err(|e| e.to_string())?;
            let loader = super::settings::home().join("bootstrap/phoenix_mod_loader.exe");
            let child = Command::new(loader)
                .args(["--update-installed", &std::process::id().to_string()])
                .creation_flags(0x08000200)
                .stdout(Stdio::from(log))
                .stderr(Stdio::from(stderr))
                .spawn()
                .map_err(|error| error.to_string())?;
            super::log(&format!(
                "Updater: detached update handoff pid={}; exiting client before repair",
                child.id()
            ));
            super::logger_store::flush();
            std::process::exit(0);
            #[allow(unreachable_code)]
            Ok::<(), String>(())
        })();
        finish(match result {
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
            3 => CANCEL_CHECK.store(true, Ordering::Release),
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
    if matches!(&*state, State::Checking) {
        if let Some(button) = ui::build_raw_button(
            "vencord-cancel-update-check",
            "Cancel Check",
            ui::BtnVariant::Secondary,
            ui::BtnSize::Medium,
            &raw const BUTTON,
            3,
        ) {
            page = ui::compact_button(page, button);
        }
    } else if !BUSY.load(Ordering::Acquire) {
        if let Some(button) = ui::build_raw_button(
            "vencord-check-updates",
            "Check for Updates",
            ui::BtnVariant::Primary,
            ui::BtnSize::Medium,
            &raw const BUTTON,
            1,
        ) {
            page = ui::compact_button(page, button);
        }
        if matches!(&*state, State::Ready(data) if data["updateAvailable"] == true) {
            if let Some(button) = ui::build_raw_button(
                "vencord-apply-update",
                "Update and Restart",
                ui::BtnVariant::Primary,
                ui::BtnSize::Medium,
                &raw const BUTTON,
                2,
            ) {
                page = ui::compact_button(page, button);
            }
        }
    }
    page
}

pub fn relaunch() -> Result<(), String> {
    if BUSY.load(Ordering::Acquire) {
        return Err(
            "Wait for the updater to finish, or cancel its check, before restarting.".into(),
        );
    }
    let loader = super::settings::home().join("bootstrap/phoenix_mod_loader.exe");
    Command::new(loader)
        .args(["--restart-installed", &std::process::id().to_string()])
        .creation_flags(0x08000000)
        .spawn()
        .map_err(|e| e.to_string())?;
    super::log("Settings: user requested a managed Phoenix restart");
    super::logger_store::flush();
    std::process::exit(0);
}

pub fn notifications_changed() {
    if !super::settings::flag("updates", "notify") {
        clear_notice();
    }
}

pub fn installed_revision() -> Option<String> {
    let state = STATE.lock().ok()?;
    let State::Ready(data) = &*state else {
        return None;
    };
    let revision = data["installedVersion"].as_str()?;
    (revision.len() >= 4 && revision.len() <= 40 && revision.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| revision.to_owned())
}
