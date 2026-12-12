// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::settings;
use phoenix_runtime_desktop::vencord_bridge as ui;
use serde_json::json;
use std::{
    ffi::c_void,
    os::windows::process::CommandExt,
    process::Command,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::{SystemTime, UNIX_EPOCH},
};

static BUTTON: ui::RcFnVtbl = ui::RcFnVtbl::for_u64(clicked as *const c_void);
static SWITCH: ui::RcFnVtbl = ui::RcFnVtbl::for_u64(toggled as *const c_void);
static SELECT: ui::RcFnVtbl = ui::RcFnVtbl::for_u64(selected as *const c_void);
static FILTER: AtomicUsize = AtomicUsize::new(0);
static SEARCH: Mutex<String> = Mutex::new(String::new());
static STATUS: Mutex<String> = Mutex::new(String::new());
const TIMEOUTS: [u64; 6] = [0, 1000, 2500, 5000, 10000, 20000];
const LIMITS: [u64; 7] = [0, 25, 50, 75, 100, 150, 200];

fn remote() -> &'static str {
    option_env!("VENCORD_REMOTE").unwrap_or("Vendicated/Vencord")
}
fn source() -> String {
    format!("https://github.com/{}", remote())
}
fn text(page: ui::RawDiv, title: &str, body: &str) -> ui::RawDiv {
    if let Some(child) = ui::text_block(title, body) {
        ui::push_div(page, child)
    } else {
        page
    }
}
fn button(page: ui::RawDiv, id: u64, label: &str, primary: bool) -> ui::RawDiv {
    if let Some(b) = ui::build_raw_button(
        &format!("vencord-action-{id}"),
        label,
        if primary {
            ui::BtnVariant::Primary
        } else {
            ui::BtnVariant::Secondary
        },
        ui::BtnSize::Medium,
        &raw const BUTTON,
        id,
    ) {
        ui::push_raw_button(page, b)
    } else {
        page
    }
}
fn switch(page: ui::RawDiv, id: u64, title: &str, description: &str, on: bool) -> ui::RawDiv {
    if let Some(s) = ui::build_raw_switch(
        &format!("vencord-setting-{id}"),
        title,
        Some(description),
        on,
        &raw const SWITCH,
        id,
    ) {
        ui::push_div(page, s)
    } else {
        page
    }
}
fn select(
    mut page: ui::RawDiv,
    id: u64,
    title: &str,
    labels: &[&str],
    current: usize,
) -> ui::RawDiv {
    page = text(page, title, "");
    if let Some(mut element) = ui::native_select(
        &format!("vencord-select-{id}"),
        labels,
        Some(current),
        &raw const SELECT,
        id,
    ) {
        ui::push_any(&mut page, &mut element);
        page
    } else {
        button(page, id, labels.get(current).unwrap_or(&"Change"), false)
    }
}
fn report(result: Result<String, String>) {
    let message = result.unwrap_or_else(|e| format!("Action failed: {e}"));
    if let Ok(mut status) = STATUS.lock() {
        *status = message;
    }
    ui::refresh();
}
fn open(url: &str) -> Result<String, String> {
    ui::open_url(url).map_err(|e| e.to_string())?;
    Ok(String::new())
}
fn explorer(path: &std::path::Path, file: bool) -> Result<String, String> {
    let mut command = Command::new("explorer.exe");
    if file {
        command.arg(format!("/select,{}", path.display()));
    } else {
        command.arg(path);
    }
    command
        .creation_flags(0x08000000)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(String::new())
}
fn modal(title: &str, sections: Vec<ui::ModalSection>) {
    ui::open_page(ui::PageModalSpec {
        title: title.into(),
        sections,
    });
}
fn paragraph(title: &str, body: &str) -> ui::ModalSection {
    ui::ModalSection::Text {
        title: Some(title.into()),
        text: body.into(),
    }
}
fn modal_button(label: &str, action: fn()) -> ui::ModalButton {
    ui::ModalButton {
        label: label.into(),
        danger: false,
        primary: false,
        on_press: Arc::new(action),
    }
}

pub fn apply_preferences() {
    super::updater::notifications_changed();
    ui::notifications_at_top(settings::config()["notifications"]["position"] == "top-right");
    if let Err(error) = super::notifications::trim(false) {
        super::log(&format!("Notification history: {error}"));
    }
}

fn history() {
    let rows = super::notifications::entries();
    let mut sections = vec![paragraph(
        "Vencord notifications",
        "Notifications sent by Vencord. Discord message notifications are managed by Discord.",
    )];
    if rows.is_empty() {
        sections.push(paragraph(
            "No notifications",
            "New Vencord notifications will appear here when logging is enabled.",
        ));
    }
    for row in rows.iter().rev().take(200) {
        let t = row["time"].as_u64().unwrap_or(0);
        let stamp = format!(
            "{:02}:{:02}:{:02} UTC · {}",
            t / 3600 % 24,
            t / 60 % 60,
            t % 60,
            row["source"].as_str().unwrap_or("Vencord")
        );
        sections.push(paragraph(
            &format!(
                "{} · {stamp}",
                row["title"].as_str().unwrap_or("Notification")
            ),
            row["body"].as_str().unwrap_or_default(),
        ));
    }
    sections.push(ui::ModalSection::Buttons {
        title: None,
        buttons: vec![modal_button("Clear Notification Log", || {
            report(super::notifications::trim(true).map(|_| "Notification log cleared.".into()));
            history();
        })],
    });
    modal("Notification Log", sections);
}
fn plugin_details() {
    modal(
        "PhoenixSwitcher",
        vec![
            paragraph(
                "Description",
                "Shows Discord's Phoenix switch controls and provides native startup support for the early Phoenix beta.",
            ),
            paragraph("Author", "John Clout · Discord 1196562559537520793"),
            paragraph(
                "Compatibility",
                "Classic Discord and the supported Windows x64 Phoenix build. Phoenix support is early beta; other plugins need their own native implementations. Changes to native startup support require a restart.",
            ),
            paragraph(
                "License",
                "GPL-3.0-or-later. Native settings bridge derived from Sunbird under EUPL-1.2.",
            ),
            ui::ModalSection::Buttons {
                title: None,
                buttons: vec![modal_button("View Source Code", || {
                    report(open(&format!(
                        "{}/tree/HEAD/src/plugins/phoenixSwitcher.discordDesktop",
                        source()
                    )))
                })],
            },
        ],
    );
}
fn backup() -> Result<String, String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let file = settings::home().join(format!("backups/native-settings-{stamp}.json"));
    super::preferences::write(&file, settings::config())?;
    explorer(&file, true)?;
    Ok(format!("Settings exported to {}", file.display()))
}
fn restore_prompt() {
    ui::open_prompt(ui::Prompt {
        title: "Restore Native Settings — paste a backup JSON file path".into(),
        on_submit: Arc::new(|path| {
            let path = std::path::PathBuf::from(path.trim().trim_matches('"'));
            let result = settings::restore(&path).map(|_| {
                "Settings restored. Restart Phoenix to apply plugin startup changes.".into()
            });
            report(result);
        }),
    });
}
fn action(id: u64) {
    let result = match id {
        1 => open("https://github.com/sponsors/Vendicated"),
        2 => explorer(&settings::home(), false),
        3 => open(&source()),
        4 => explorer(&settings::home().join("runtime.log"), true),
        5 => {
            history();
            Ok(String::new())
        }
        6 => backup(),
        7 => {
            restore_prompt();
            Ok(String::new())
        }
        8 => {
            plugin_details();
            Ok(String::new())
        }
        9 => settings::set_favorite(
            !settings::config()["plugins"]["PhoenixSwitcher"]["isFavorite"]
                .as_bool()
                .unwrap_or(false),
        )
        .map(|_| String::new()),
        10 => super::updater::relaunch().map(|_| String::new()),
        11 => {
            super::notifications::show(ui::Notice::plain(
                "Vencord",
                "Test Notification",
                Some("Your notification settings are working."),
            ));
            Ok(String::new())
        }
        13 => {
            let channel = option_env!("VENCORD_RELEASE_TAG").unwrap_or("latest");
            open(&if channel == "latest" {
                format!("{}/releases/latest", source())
            } else {
                format!("{}/releases/tag/{channel}", source())
            })
        }
        15 => {
            ui::open_prompt(ui::Prompt {
                title: "Search Plugins".into(),
                on_submit: Arc::new(|s| {
                    if let Ok(mut q) = SEARCH.lock() {
                        *q = s;
                    }
                    ui::refresh();
                }),
            });
            Ok(String::new())
        }
        203 => {
            let current = settings::config()["notifications"]["timeoutMs"]
                .as_u64()
                .unwrap_or(5000);
            pick(
                203,
                (TIMEOUTS.iter().position(|&n| n == current).unwrap_or(3) + 1) % TIMEOUTS.len(),
            )
        }
        204 => {
            let current = settings::config()["notifications"]["logLimit"]
                .as_u64()
                .unwrap_or(50);
            pick(
                204,
                (LIMITS.iter().position(|&n| n == current).unwrap_or(2) + 1) % LIMITS.len(),
            )
        }
        205 => pick(205, (FILTER.load(Ordering::Acquire) + 1) % 4),
        _ => Ok(String::new()),
    };
    report(result);
}
unsafe extern "C" fn clicked(id: *const u64, _: *const c_void, _: *mut c_void, _: *mut c_void) {
    if id.is_null() {
        return;
    }
    let id = unsafe { *id };
    let _ = std::panic::catch_unwind(|| {
        std::thread::spawn(move || action(id));
    });
}
unsafe fn toggled(id: *const u64, on: u8, _: *mut c_void, _: *mut c_void) {
    if id.is_null() {
        return;
    }
    let id = unsafe { *id };
    let _ = std::panic::catch_unwind(|| {
        let result = match id {
            100 => settings::change("updates", "checkOnStartup", json!(on != 0)),
            101 => settings::change("updates", "notify", json!(on != 0)),
            102 => settings::change(
                "notifications",
                "position",
                json!(if on != 0 { "top-right" } else { "bottom-right" }),
            ),
            _ => Ok(()),
        };
        report(result.map(|_| String::new()));
    });
}
fn pick(id: u64, at: usize) -> Result<String, String> {
    match id {
        203 => {
            if let Some(value) = TIMEOUTS.get(at) {
                settings::change("notifications", "timeoutMs", json!(value))?;
            }
        }
        204 => {
            if let Some(value) = LIMITS.get(at) {
                settings::change("notifications", "logLimit", json!(value))?;
            }
        }
        205 => {
            if at < 4 {
                FILTER.store(at, Ordering::Release);
            }
        }
        _ => (),
    }
    Ok(String::new())
}
unsafe fn selected(id: *const u64, value: *const ui::SharedString, _: *mut c_void, _: *mut c_void) {
    if id.is_null() || value.is_null() {
        return;
    }
    let _ = std::panic::catch_unwind(|| {
        let (id, value) = unsafe { (*id, ui::shared_str(value)) };
        if let Some(at) = value.and_then(|v| v.parse::<usize>().ok()) {
            report(pick(id, at));
        }
    });
}

fn general(mut page: ui::RawDiv) -> ui::RawDiv {
    if let Some(mut card) = ui::settings_card(Some(0x332e203a)) {
        if let Some(mut row) = ui::h_row(16.0, true) {
            if let Some(words) = ui::text_block(
                "Support the Project",
                "Please consider supporting the development of Vencord by donating!",
            ) {
                row = ui::push_div(row, words);
            }
            if let Some(mut image) = ui::image_any(
                "https://media.discordapp.net/stickers/1039992459209490513.png",
                80.0,
                80.0,
                0.0,
            ) {
                ui::push_any(&mut row, &mut image);
            }
            card = ui::push_div(card, row);
        }
        card = button(card, 1, "♥ Donate", true);
        page = ui::push_div(page, card);
    }
    page = text(page, "Quick Actions", "");
    for group in [
        vec![(5, "Notification Log"), (2, "Open Settings Folder")],
        vec![
            (10, "Relaunch Phoenix"),
            (3, "View Source Code"),
            (4, "Open Log Folder"),
        ],
    ] {
        if let Some(mut row) = ui::h_row(8.0, false) {
            for (id, label) in group {
                row = button(row, id, label, false);
            }
            page = ui::push_div(page, row);
        }
    }
    let config = settings::config();
    page = text(
        page,
        "Notifications",
        "Vencord in-app notifications. Discord message notifications remain in Discord's settings.",
    );
    page = switch(
        page,
        102,
        "Show notifications at the top right",
        "Turn off to use the bottom right.",
        config["notifications"]["position"] == "top-right",
    );
    let timeout = config["notifications"]["timeoutMs"]
        .as_u64()
        .unwrap_or(5000);
    page = select(
        page,
        203,
        "Notification Timeout",
        &[
            "Never automatically close",
            "1 second",
            "2.5 seconds",
            "5 seconds",
            "10 seconds",
            "20 seconds",
        ],
        TIMEOUTS.iter().position(|&v| v == timeout).unwrap_or(3),
    );
    page = text(
        page,
        "Update cards",
        "Update cards stay until dismissed or acted on, regardless of the notification timeout.",
    );
    let limit = config["notifications"]["logLimit"].as_u64().unwrap_or(50);
    page = select(
        page,
        204,
        "Notification Log Limit",
        &["Disabled", "25", "50", "75", "100", "150", "200"],
        LIMITS.iter().position(|&v| v == limit).unwrap_or(2),
    );
    if let Some(row) = ui::h_row(8.0, false) {
        let row = button(row, 11, "Test Notification", false);
        page = ui::push_div(page, button(row, 5, "View Notification Log", false));
    }
    page = text(
        page,
        "Backup & Restore",
        "Export native preferences and plugin settings. Restore a native JSON backup by file path. Classic Vencord settings are separate.",
    );
    if let Some(row) = ui::h_row(8.0, false) {
        let row = button(row, 6, "Export Settings", false);
        page = ui::push_div(page, button(row, 7, "Import Settings", false));
    }
    page = text(
        page,
        "Phoenix Compatibility",
        "Early beta. Only plugins with a Phoenix implementation can run here. More compatibility is expected over time, including community contributions. QuickCSS, React DevTools and Electron window settings do not apply to the native client.",
    );
    text(
        page,
        "About",
        "Vencord for Phoenix · Native settings bridge based on Sunbird (EUPL-1.2). Vencord and PhoenixSwitcher are GPL-3.0-or-later. Donations support upstream Vencord.",
    )
}
fn plugins(mut page: ui::RawDiv, window: *mut c_void, app: *mut c_void) -> ui::RawDiv {
    page = text(
        page,
        "Plugin Management",
        "Search by name, description or author. Open Details for compatibility, credits and source.",
    );
    let search = if let Some(mut field) = ui::search_field(app, window) {
        let text = field.text;
        ui::push_any(&mut page, &mut field.element);
        text
    } else {
        page = button(page, 15, "Search Plugins", false);
        SEARCH.lock().map(|s| s.clone()).unwrap_or_default()
    };
    let filter = FILTER.load(Ordering::Acquire);
    page = select(
        page,
        205,
        "Show",
        &["All Plugins", "Enabled", "Disabled", "Favorites"],
        filter,
    );
    let favorite = settings::config()["plugins"]["PhoenixSwitcher"]["isFavorite"]
        .as_bool()
        .unwrap_or(false);
    let matches = (filter != 1 || settings::enabled())
        && (filter != 2 || !settings::enabled())
        && (filter != 3 || favorite)
        && "phoenixswitcher phoenix switch native startup discord john clout"
            .contains(&search.trim().to_lowercase());
    if matches {
        if let Some(mut card) = ui::settings_card(None) {
            if let Some(control) = settings::plugin_switch() {
                card = ui::push_div(card, control);
            }
            card = text(
                card,
                "Compatibility",
                "Native Phoenix support · GPL-3.0-or-later · John Clout",
            );
            if let Some(row) = ui::h_row(8.0, false) {
                let row = button(row, 8, "Details", false);
                card = ui::push_div(
                    card,
                    button(
                        row,
                        9,
                        if favorite {
                            "★ Favorited"
                        } else {
                            "☆ Add to Favorites"
                        },
                        false,
                    ),
                );
            }
            page = ui::push_div(page, card);
        }
    } else {
        page = text(
            page,
            "No plugins meet the search criteria.",
            "Only plugins ported to Phoenix appear in this list.",
        );
    }
    text(
        page,
        "Phoenix plugin support",
        "PhoenixSwitcher is the only supported plugin in this beta. Classic Vencord's JavaScript plugin catalog needs native ports before it can run here.",
    )
}
pub fn updater_preferences(mut page: ui::RawDiv) -> ui::RawDiv {
    page = switch(
        page,
        100,
        "Check for updates on launch",
        "Check the configured release channel each time Phoenix starts.",
        settings::flag("updates", "checkOnStartup"),
    );
    page = switch(
        page,
        101,
        "Show update notifications",
        "Show an actionable in-app card when a compatible update is available.",
        settings::flag("updates", "notify"),
    );
    page = text(
        page,
        "Repository",
        &format!(
            "{} · channel: {}",
            remote(),
            option_env!("VENCORD_RELEASE_TAG").unwrap_or("latest")
        ),
    );
    button(page, 13, "Release Notes", false)
}
pub fn render(out: *mut ui::RawAnyElement, window: *mut c_void, app: *mut c_void) -> bool {
    let Some(mut page) = ui::settings_page() else {
        return false;
    };
    let tab = ui::selected_tab();
    page = text(
        page,
        match tab {
            ui::Tab::Plugins => "Plugins",
            ui::Tab::Updater => "Updater",
            _ => "Vencord",
        },
        "Vencord for Phoenix · Early beta",
    );
    if settings::needs_restart() {
        if let Some(card) = ui::settings_card(Some(0x332e2610)) {
            let card = text(
                card,
                "Restart required!",
                "Restart Phoenix to apply plugin startup changes.",
            );
            page = ui::push_div(page, button(card, 10, "Restart Phoenix", true));
        }
    }
    page = match tab {
        ui::Tab::Plugins => plugins(page, window, app),
        ui::Tab::Updater => super::updater::render(updater_preferences(page)),
        _ => general(page),
    };
    let status = STATUS.lock().map(|s| s.clone()).unwrap_or_default();
    if !status.is_empty() {
        page = text(page, "Status", &status);
    }
    let error = settings::status();
    if !error.is_empty() {
        page = text(page, "Plugin change failed", &error);
    }
    ui::write_any(page, out);
    true
}
