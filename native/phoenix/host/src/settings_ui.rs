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
};

static BUTTON: ui::RcFnVtbl = ui::RcFnVtbl::for_u64(clicked as *const c_void);
static SWITCH: ui::RcFnVtbl = ui::RcFnVtbl::for_u64(toggled as *const c_void);
static SELECT: ui::RcFnVtbl = ui::RcFnVtbl::for_u64(selected as *const c_void);
static TAG: AtomicUsize = AtomicUsize::new(0);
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
pub(super) fn text(page: ui::RawDiv, title: &str, body: &str) -> ui::RawDiv {
    let Some(mut block) = ui::v_stack(6.0) else {
        return page;
    };
    if !title.is_empty() {
        if let Some(line) = ui::settings_text(title, 16.0, None, true) {
            block = ui::push_div(block, line);
        }
    }
    if !body.is_empty() {
        if let Some(line) = ui::settings_text(body, 14.0, None, false) {
            block = ui::push_div(block, line);
        }
    }
    ui::push_div(page, block)
}
pub(super) fn button(page: ui::RawDiv, id: u64, label: &str, primary: bool) -> ui::RawDiv {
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
        ui::compact_button(page, b)
    } else {
        page
    }
}
pub(super) fn switch(
    page: ui::RawDiv,
    id: u64,
    title: &str,
    description: &str,
    on: bool,
) -> ui::RawDiv {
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
pub(super) fn select(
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
pub(super) fn report(result: Result<String, String>) {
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
pub(super) fn modal(title: &str, sections: Vec<ui::ModalSection>) {
    ui::open_page(ui::PageModalSpec {
        title: title.into(),
        sections,
    });
}
pub(super) fn paragraph(title: &str, body: &str) -> ui::ModalSection {
    ui::ModalSection::Text {
        title: Some(title.into()),
        text: body.into(),
    }
}
pub(super) fn modal_button(label: &str, action: fn()) -> ui::ModalButton {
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
        6 => super::backup::export_dialog(),
        7 => super::backup::import_dialog(),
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
        16 => {
            notification_settings();
            Ok(String::new())
        }
        17 => {
            plugin_ui_elements();
            Ok(String::new())
        }
        30..=39 => super::cloud_ui::action(id),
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
        std::thread::spawn(move || {
            let result = match id {
                100 => settings::change("updates", "checkOnStartup", json!(on != 0)),
                101 => settings::change("updates", "notify", json!(on != 0)),
                102 => settings::change(
                    "notifications",
                    "position",
                    json!(if on != 0 { "top-right" } else { "bottom-right" }),
                ),
                110 => {
                    if on != 0 {
                        super::cloud::begin_authorize(false).map(|_| ())
                    } else {
                        settings::change("cloud", "enabled", json!(false))
                    }
                }
                111 => {
                    if super::cloud::authenticated() {
                        settings::change("cloud", "settingsSync", json!(on != 0))
                    } else {
                        Err("Authorize Cloud Integrations first.".into())
                    }
                }
                _ => Ok(()),
            };
            report(result.map(|_| String::new()));
        });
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
        206 => {
            TAG.store(at.min(2), Ordering::Release);
        }
        207 => {
            super::cloud::set_rule(
                ["both", "push", "pull", "manual"]
                    .get(at)
                    .unwrap_or(&"both"),
            )?;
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
    if let Some(mut card) = ui::settings_card(Some(0xffc3a3ce)) {
        if let Some(mut background) = ui::settings_background(
            "https://media.discordapp.net/stickers/1311070116305436712.png?size=2048",
        ) {
            ui::push_any(&mut card, &mut background);
        }
        if let Some(mut row) = ui::h_row(16.0, true) {
            if let Some(mut words) = ui::v_stack(12.0) {
                for (title, size, bold) in [
                    ("Support the Project", 16.0, true),
                    (
                        "Please consider supporting the development of Vencord by donating!",
                        14.0,
                        false,
                    ),
                ] {
                    if let Some(line) = ui::settings_text(title, size, Some(0xff17131c), bold) {
                        words = ui::push_div(words, line);
                    }
                }
                words = button(words, 1, "♡ Donate", true);
                row = ui::push_div(row, words);
            }
            if let Some(mut circle) = ui::settings_card(Some(0xffffffff)) {
                ui::style_div(&mut circle, |s| {
                    s.lengths(&s.at.corner_radii, ui::gpui_px(50.0));
                    s.lengths(&s.at.padding, ui::gpui_px(16.0));
                });
                if let Some(mut image) = ui::image_any(
                    "https://cdn.discordapp.com/emojis/1026533090627174460.png",
                    65.0,
                    65.0,
                    0.0,
                ) {
                    ui::push_any(&mut circle, &mut image);
                }
                row = ui::push_div(row, circle);
            }
            card = ui::push_div(card, row);
        }
        page = ui::push_div(page, card);
    }
    page = text(page, "Quick Actions", "");
    if let Some(mut card) = ui::settings_card(None) {
        for group in [
            vec![
                (5, "▤ Notification Log"),
                (10, "⟳ Relaunch Phoenix"),
                (2, "▣ Open Settings Folder"),
            ],
            vec![(3, "⌘ View Source Code"), (4, "▤ Open Log Folder")],
        ] {
            if let Some(mut row) = ui::h_row(8.0, false) {
                for (id, label) in group {
                    row = button(row, id, label, false);
                }
                card = ui::push_div(card, row);
            }
        }
        page = ui::push_div(page, card);
    }
    if let Some(line) = ui::divider() {
        page = ui::push_div(page, line);
    }
    page = text(
        page,
        "Settings",
        "Vencord for Phoenix · Early beta. PhoenixSwitcher is the only supported native plugin.",
    );
    page = text(
        page,
        "Notifications",
        "Settings for notifications sent by Vencord. Discord message notifications are configured in Discord.",
    );
    if let Some(row) = ui::h_row(8.0, false) {
        let row = button(row, 16, "Notification Settings", true);
        page = ui::push_div(page, button(row, 5, "View Notification Log", true));
    }
    if let Some(line) = ui::divider() {
        page = ui::push_div(page, line);
    }
    text(
        page,
        "About",
        "Native settings bridge based on Sunbird (EUPL-1.2). Vencord and PhoenixSwitcher are GPL-3.0-or-later. Donations support upstream Vencord.",
    )
}
fn notification_settings() {
    let config = settings::config();
    let timeout = config["notifications"]["timeoutMs"]
        .as_u64()
        .unwrap_or(5000);
    let limit = config["notifications"]["logLimit"].as_u64().unwrap_or(50);
    let sections = vec![
        paragraph(
            "Notification Style",
            "Vencord in-app notifications. Desktop notification integration is not yet ported.",
        ),
        ui::ModalSection::Switch {
            id: "vencord-notification-position".into(),
            label: "Show notifications at the top right".into(),
            description: Some("Turn off to use the bottom right.".into()),
            checked: config["notifications"]["position"] == "top-right",
            on_toggle: Arc::new(|on| {
                report(
                    settings::change(
                        "notifications",
                        "position",
                        json!(if on { "top-right" } else { "bottom-right" }),
                    )
                    .map(|_| String::new()),
                );
                notification_settings();
            }),
        },
        ui::ModalSection::Select {
            id: "vencord-notification-timeout".into(),
            label: "Notification Timeout".into(),
            description: Some(
                "0 means never automatically close. Update cards always stay until dismissed."
                    .into(),
            ),
            chosen: format!("{} seconds", timeout as f64 / 1000.0),
            open: false,
            checks: false,
            toggle: Arc::new(|| {}),
            options: TIMEOUTS
                .iter()
                .map(|&ms| {
                    (
                        format!("{} seconds", ms as f64 / 1000.0),
                        ms == timeout,
                        Arc::new(move || {
                            report(
                                settings::change("notifications", "timeoutMs", json!(ms))
                                    .map(|_| String::new()),
                            );
                            notification_settings();
                        }) as ui::OnPress,
                    )
                })
                .collect(),
        },
        ui::ModalSection::Select {
            id: "vencord-notification-log-limit".into(),
            label: "Notification Log Limit".into(),
            description: Some("0 disables logging.".into()),
            chosen: limit.to_string(),
            open: false,
            checks: false,
            toggle: Arc::new(|| {}),
            options: LIMITS
                .iter()
                .map(|&n| {
                    (
                        n.to_string(),
                        n == limit,
                        Arc::new(move || {
                            report(
                                settings::change("notifications", "logLimit", json!(n))
                                    .map(|_| String::new()),
                            );
                            notification_settings();
                        }) as ui::OnPress,
                    )
                })
                .collect(),
        },
        ui::ModalSection::Buttons {
            title: None,
            buttons: vec![modal_button("Test Notification", || action(11))],
        },
    ];
    modal("Notification Settings", sections);
}
fn plugin_ui_elements() {
    modal(
        "Manage plugin UI elements",
        vec![
            paragraph(
                "Chatbar Buttons",
                "Buttons of enabled native plugins will appear here.",
            ),
            paragraph(
                "Message Popover Buttons",
                "Buttons of enabled native plugins will appear here.",
            ),
            paragraph(
                "Native support",
                "PhoenixSwitcher does not add chatbar or message popover buttons.",
            ),
        ],
    );
}
fn backup_page(mut page: ui::RawDiv) -> ui::RawDiv {
    if let Some(card) = ui::settings_card(Some(0x333e3010)) {
        page = ui::push_div(
            page,
            text(
                card,
                "Warning",
                "Importing a settings file will overwrite your current settings.",
            ),
        );
    }
    page = text(
        page,
        "",
        "You can import and export your Vencord settings as a JSON file. Transfer them to another device, or recover your preferences after reinstalling Vencord or Discord.",
    );
    page = text(
        page,
        "Settings Export contains:",
        "— Phoenix preferences and plugin settings\n— Preserved classic plugin settings and theme links\n— Preserved QuickCSS from imported classic backups",
    );
    page = text(
        page,
        "",
        "Classic CSS and theme data are retained for round trips; they are not applied to Phoenix. Cloud credentials and device sync rules are not exported.",
    );
    if let Some(row) = ui::h_row(16.0, false) {
        let row = button(row, 7, "Import Settings", true);
        page = ui::push_div(page, button(row, 6, "Export Settings", true));
    }
    page
}
fn plugins(mut page: ui::RawDiv, window: *mut c_void, app: *mut c_void) -> ui::RawDiv {
    if let Some(card) = ui::settings_card(None) {
        page = ui::push_div(
            page,
            text(
                card,
                "Plugin Management",
                "Press the info button to get more information on a plugin. Plugins with settings expose them in their details.",
            ),
        );
    }
    if let Some(card) = ui::settings_card(None) {
        page = ui::push_div(
            page,
            button(
                text(
                    card,
                    "Manage plugin UI elements",
                    "Allows you to hide buttons you don't like",
                ),
                17,
                "Manage plugin UI elements  ›",
                false,
            ),
        );
    }
    page = text(page, "Filters", "");
    let search = if let Some(mut field) = ui::search_field(app, window) {
        let text = field.text;
        ui::push_any(&mut page, &mut field.element);
        text
    } else {
        page = button(page, 15, "Search Plugins", false);
        SEARCH.lock().map(|s| s.clone()).unwrap_or_default()
    };
    let filter = FILTER.load(Ordering::Acquire);
    let tag = TAG.load(Ordering::Acquire);
    if let Some(mut row) = ui::h_row(10.0, false) {
        if let Some(mut left) = ui::v_stack(0.0) {
            ui::half_width(&mut left);
            left = select(
                left,
                205,
                "",
                &["Show All", "Enabled", "Disabled", "Favorites"],
                filter,
            );
            row = ui::push_div(row, left);
        }
        if let Some(mut right) = ui::v_stack(0.0) {
            ui::half_width(&mut right);
            right = select(
                right,
                206,
                "",
                &["Filter by Tags", "Utility", "Developers"],
                tag,
            );
            row = ui::push_div(row, right);
        }
        page = ui::push_div(page, row);
    }
    page = text(page, "Plugins", "");
    let favorite = settings::config()["plugins"]["PhoenixSwitcher"]["isFavorite"]
        .as_bool()
        .unwrap_or(false);
    let matches = (filter != 1 || settings::enabled())
        && (filter != 2 || !settings::enabled())
        && (filter != 3 || favorite)
        && tag < 2
        && "phoenixswitcher phoenix switch native startup discord john clout utility"
            .contains(&search.trim().to_lowercase());
    if matches {
        if let Some(mut card) = ui::settings_card(None) {
            ui::half_width(&mut card);
            if let Some(control) = settings::plugin_switch() {
                card = ui::push_div(card, control);
            }
            card = text(
                card,
                "",
                "Shows Phoenix switch controls and provides native startup support.",
            );
            if let Some(row) = ui::h_row(8.0, false) {
                let row = button(row, 8, "ⓘ Details", false);
                card = ui::push_div(
                    card,
                    button(row, 9, if favorite { "★" } else { "☆" }, false),
                );
            }
            if let Some(row) = ui::h_row(12.0, false) {
                page = ui::push_div(page, ui::push_div(row, card));
            }
        }
    } else {
        page = text(page, "", "No plugins meet the search criteria.");
    }
    page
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
        "Repo",
        &format!(
            "{} · channel: {}",
            remote(),
            option_env!("VENCORD_RELEASE_TAG").unwrap_or("latest")
        ),
    );
    if let Some(line) = ui::divider() {
        page = ui::push_div(page, line);
    }
    page
}
pub fn render(out: *mut ui::RawAnyElement, window: *mut c_void, app: *mut c_void) -> bool {
    let Some(mut page) = ui::settings_page() else {
        return false;
    };
    let tab = ui::selected_tab();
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
        ui::Tab::Cloud => super::cloud_ui::render(page),
        ui::Tab::Backup => backup_page(page),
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
