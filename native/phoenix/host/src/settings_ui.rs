// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::{artwork, settings};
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

pub(super) static SELECT: ui::RcFnVtbl = ui::RcFnVtbl::for_u64(selected as *const c_void);
static DETAILS: AtomicUsize = AtomicUsize::new(2);
static TAG: AtomicUsize = AtomicUsize::new(0);
static FILTER: AtomicUsize = AtomicUsize::new(0);
static SEARCH: Mutex<String> = Mutex::new(String::new());
static STATUS: Mutex<String> = Mutex::new(String::new());
const TIMEOUTS: [u64; 6] = [0, 1000, 2500, 5000, 10000, 20000];
const LIMITS: [u64; 7] = [0, 25, 50, 75, 100, 150, 200];

pub(super) fn remote() -> &'static str {
    option_env!("VENCORD_REMOTE").unwrap_or("Vendicated/Vencord")
}
fn source() -> String {
    format!("https://github.com/{}", remote())
}
pub(super) fn text(page: ui::RawDiv, title: &str, body: &str) -> ui::RawDiv {
    if title.is_empty() && body.is_empty() {
        return page;
    }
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
    if let Some(control) = action_control(id, label, None, if primary { 1 } else { 0 }, None, false)
    {
        if let Some(row) = ui::h_row(0.0, false) {
            ui::push_div(page, ui::push_div(row, control))
        } else {
            page
        }
    } else {
        page
    }
}
pub(super) fn action_control(
    id: u64,
    label: &str,
    icon: Option<&str>,
    kind: u8,
    width: Option<f32>,
    disabled: bool,
) -> Option<ui::RawDiv> {
    let mut control = ui::h_row(8.0, false)?;
    let foreground = if kind == 4 {
        ui::color("muted")
    } else if kind == 5 {
        0xff00a8fc
    } else if kind == 2 {
        0xff17131c
    } else if kind == 1 {
        0xffffffff
    } else {
        ui::color("text")
    };
    ui::style_div(&mut control, |s| {
        s.lengths(
            &s.at.corner_radii,
            ui::gpui_px(if kind >= 3 { 16.0 } else { 8.0 }),
        );
        s.pad_xy(
            if kind == 5 || kind == 4 {
                0.0
            } else if kind >= 3 {
                4.0
            } else {
                12.0
            },
            if kind == 5 || kind == 4 {
                0.0
            } else if kind >= 3 {
                4.0
            } else {
                8.0
            },
        );
        if let Some(width) = width {
            s.length(s.at.size[0], ui::gpui_px(width));
        }
        if disabled {
            s.float(s.at.opacity, 0.5);
        }
        if kind < 3 {
            s.solid_background(ui::argb_to_hsla(if kind == 1 {
                ui::color("accent")
            } else if kind == 2 {
                0xffffffff
            } else {
                ui::color("secondary")
            }));
        }
        if kind == 3 {
            s.solid_background(ui::argb_to_hsla(ui::color("secondary")));
        }
    });
    if let Some(source) = icon {
        if label.is_empty() {
            ui::style_div(&mut control, |s| {
                s.length(s.at.size[0], ui::gpui_px(24.0));
                s.length(s.at.min_size[0], ui::gpui_px(24.0));
                s.length(s.at.size[1], ui::gpui_px(24.0));
                s.float(s.at.flex_shrink, 0.0);
            });
        }
        if let Some(mut svg) = ui::svg(
            source,
            if kind >= 3 && kind != 4 { 20.0 } else { 24.0 },
            if kind == 2 { 0xffec68a4 } else { foreground },
        ) {
            ui::push_any(&mut control, &mut svg);
        }
    }
    if !label.is_empty() {
        if let Some(words) = ui::settings_text(label, 14.0, Some(foreground), false) {
            control = ui::push_div(control, words);
        }
    }
    if !disabled && (kind == 0 || kind == 3) {
        ui::action_hover(&mut control, &format!("{id}-{label}"));
    }
    Some(if disabled {
        control
    } else {
        ui::clickable_named(control, id, &format!("{id}-{label}"))
    })
}
pub(super) fn switch(
    page: ui::RawDiv,
    id: u64,
    title: &str,
    description: &str,
    on: bool,
) -> ui::RawDiv {
    switch_disabled(page, id, title, description, on, false)
}
pub(super) fn switch_disabled(
    page: ui::RawDiv,
    id: u64,
    title: &str,
    description: &str,
    on: bool,
    disabled: bool,
) -> ui::RawDiv {
    let Some(mut row) = ui::h_row(16.0, true) else {
        return page;
    };
    ui::style_div(&mut row, |s| s.length(s.at.size[0], ui::fraction(1.0)));
    if let Some(mut words) = ui::v_stack(6.0) {
        ui::style_div(&mut words, |s| {
            s.length(s.at.size[0], ui::gpui_px(0.0));
            s.length(s.at.min_size[0], ui::gpui_px(0.0));
            s.float(s.at.flex_shrink, 1.0);
            if let Some(grow) = s.at.flex_grow {
                s.float(grow, 1.0);
            }
        });
        if let Some(title) = ui::settings_text(title, 16.0, None, true) {
            words = ui::push_div(words, title);
        }
        if !description.is_empty() {
            if let Some(desc) =
                ui::settings_text(description, 14.0, Some(ui::color("muted")), false)
            {
                words = ui::push_div(words, desc);
            }
        }
        row = ui::push_div(row, words);
    }
    if let Some(track) = toggle_control(id, on, disabled) {
        row = ui::push_div(row, track);
    }
    if disabled {
        ui::style_div(&mut row, |s| s.float(s.at.opacity, 0.5));
    }
    ui::push_div(page, row)
}
fn toggle_control(id: u64, on: bool, disabled: bool) -> Option<ui::RawDiv> {
    let mut track = ui::v_stack(0.0)?;
    let color = if on { ui::color("accent") } else { 0xff80848e };
    ui::style_div(&mut track, |s| {
        s.length(s.at.size[0], ui::gpui_px(44.0));
        s.length(s.at.min_size[0], ui::gpui_px(44.0));
        s.length(s.at.size[1], ui::gpui_px(24.0));
        s.lengths(&s.at.corner_radii, ui::gpui_px(12.0));
        s.float(s.at.flex_shrink, 0.0);
        s.solid_background(ui::argb_to_hsla(color));
    });
    let mut thumb = ui::h_row(0.0, false)?;
    ui::style_div(&mut thumb, |s| {
        s.set(s.at.position, 1);
        s.length(s.at.inset[0], ui::gpui_px(3.0));
        s.length(s.at.inset[3], ui::gpui_px(if on { 23.0 } else { 3.0 }));
        s.lengths(&s.at.size, ui::gpui_px(18.0));
        s.lengths(&s.at.corner_radii, ui::gpui_px(9.0));
        s.solid_background(ui::argb_to_hsla(0xffffffff));
        s.pad_xy(2.0, 2.0);
    });
    if let Some(mut icon) = ui::svg(
        if on { artwork::CHECK } else { artwork::CLOSE },
        14.0,
        color,
    ) {
        ui::push_any(&mut thumb, &mut icon);
    }
    track = ui::push_div(track, thumb);
    Some(if disabled {
        track
    } else {
        ui::clickable(track, id)
    })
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
    super::dialog_scroll::reset();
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
    super::plugins::apply();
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
fn selected_plugin() -> &'static super::plugins::Plugin {
    &super::plugins::CATALOG[DETAILS
        .load(Ordering::Acquire)
        .min(super::plugins::CATALOG.len() - 1)]
}
fn plugin_details() {
    super::dialog_scroll::begin(DETAILS.load(Ordering::Acquire) as i32);
    super::authors::prepare(selected_plugin().name);
    ui::open_page(ui::PageModalSpec {
        title: selected_plugin().name.into(),
        sections: vec![ui::ModalSection::Embedded(plugin_modal)],
    });
}
fn plugin_modal(window: *mut c_void, app: *mut c_void) -> Option<ui::RawDiv> {
    if !super::core_plugins::rendering_enabled("plugin settings") {
        super::dialog_scroll::reset();
        return None;
    }
    let result =
        std::panic::catch_unwind(|| plugin_modal_inner(window, app)).unwrap_or_else(|_| {
            super::core_plugins::render_fault("plugin settings");
            None
        });
    if result.is_none() {
        super::dialog_scroll::reset();
    }
    result
}
fn plugin_modal_inner(window: *mut c_void, app: *mut c_void) -> Option<ui::RawDiv> {
    let plugin = selected_plugin();
    let mut card = ui::settings_card(None)?;
    let height = super::dialogs::window_size()
        .map(|(_, height)| (height - 48.0).max(160.0))
        .unwrap_or(600.0);

    ui::style_div(&mut card, |s| {
        s.length(s.at.size[0], ui::gpui_px(680.0));
        s.lengths(&s.at.padding, ui::gpui_px(24.0));
        s.set(s.at.overflow_y, 0);
    });
    let mut header = ui::h_row(4.0, true)?;
    header = ui::push_div(header, ui::settings_text(plugin.name, 20.0, None, true)?);
    let mut toolbar = ui::h_row(4.0, false)?;
    let favorite = settings::config()["plugins"][plugin.name]["isFavorite"]
        .as_bool()
        .unwrap_or(false);
    for (id, icon) in [
        (
            9,
            if favorite {
                artwork::STAR_FILLED
            } else {
                artwork::STAR_OUTLINED
            },
        ),
        (21, artwork::WEBSITE_ICON),
        (20, artwork::GITHUB_ICON),
        (19, artwork::CLOSE),
    ] {
        if let Some(control) = action_control(
            id,
            "",
            Some(icon),
            if id == 19 { 4 } else { 3 },
            None,
            false,
        ) {
            toolbar = ui::push_div(toolbar, control);
        }
    }
    header = ui::push_div(header, toolbar);
    card = ui::push_div(card, header);
    card = text(card, "", plugin.description);
    let mut tags = ui::h_row(4.0, false)?;
    for label in super::plugins::metadata(plugin.name)["tags"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|value| value.as_str())
    {
        if let Some(mut tag) = ui::settings_text(label, 14.0, None, false) {
            ui::style_div(&mut tag, |s| {
                s.pad_xy(12.0, 6.0);
                s.lengths(&s.at.corner_radii, ui::gpui_px(18.0));
                s.lengths(&s.at.border_widths, ui::gpui_px(1.0));
                s.hsla(s.at.border_color, ui::argb_to_hsla(ui::color("border")));
            });
            tags = ui::push_div(tags, tag);
        }
    }
    card = ui::push_div(card, tags);
    card = ui::push_div(card, ui::settings_text("Authors", 20.0, None, true)?);
    if let Some(avatars) = super::authors::render(plugin.name) {
        card = ui::push_div(card, avatars);
    }
    card = ui::push_div(card, ui::settings_text("Settings", 20.0, None, true)?);
    if plugin.name == "PhoenixSwitcher" {
        return super::dialog_scroll::wrap(
            text(card, "", "There are no settings for this plugin."),
            DETAILS.load(Ordering::Acquire) as i32,
            height,
            360.0,
        );
    }
    let body = ui::v_stack(20.0)?;
    let body = super::plugins::settings_ui(
        body,
        plugin.name,
        DETAILS.load(Ordering::Acquire),
        window,
        app,
    );
    let settings_height = super::plugins::definitions(plugin.name)
        .iter()
        .map(|setting| {
            if setting["type"] == "boolean" {
                82.0
            } else {
                118.0
            }
        })
        .sum::<f32>();
    super::dialog_scroll::wrap(
        ui::push_div(card, body),
        DETAILS.load(Ordering::Acquire) as i32,
        height,
        330.0 + settings_height,
    )
}
pub(super) fn action(id: u64) {
    if id >= (1u64 << 62) {
        super::plugins::message_action(id);
        return;
    }
    if (1000..1000 + super::plugins::CATALOG.len() as u64).contains(&id) {
        DETAILS.store((id - 1000) as usize, Ordering::Release);
        plugin_details();
        return;
    }
    if (2000..2000 + super::plugins::CATALOG.len() as u64).contains(&id) {
        let name = super::plugins::CATALOG[(id - 2000) as usize].name;
        report(
            settings::plugin_option(name, "enabled", json!(!super::plugins::enabled(name)))
                .map(|_| String::new()),
        );
        return;
    }
    if (4000..4000 + super::plugins::CATALOG.len() as u64 * 32).contains(&id) {
        report(super::plugins::toggle_option(id - 4000));
        return;
    }
    let result = match id {
        19 => {
            super::dialog_scroll::reset();
            ui::dismiss_modal();
            Ok(String::new())
        }
        20 => open(&format!(
            "{}/tree/HEAD/src/plugins/{}",
            source(),
            selected_plugin().folder
        )),
        21 => open(&format!("{}/blob/HEAD/native/phoenix/README.md", source())),
        22 => {
            modal(
                "John Clout",
                vec![paragraph(
                    "Contributor",
                    "PhoenixSwitcher · Discord 1196562559537520793",
                )],
            );
            Ok(String::new())
        }
        24 => {
            if let Some(revision) = super::updater::installed_revision() {
                open(&format!("{}/commit/{revision}", source()))
            } else {
                Ok(String::new())
            }
        }
        23 => settings::set_enabled(!settings::enabled()).map(|_| String::new()),
        100 => settings::change(
            "updates",
            "checkOnStartup",
            json!(!settings::flag("updates", "checkOnStartup")),
        )
        .map(|_| String::new()),
        101 => settings::change(
            "updates",
            "notify",
            json!(!settings::flag("updates", "notify")),
        )
        .map(|_| String::new()),
        110 => {
            if super::cloud::authenticated() {
                settings::change("cloud", "enabled", json!(false)).map(|_| String::new())
            } else {
                super::cloud::begin_authorize(false)
            }
        }
        111 => {
            if super::cloud::authenticated() {
                settings::change(
                    "cloud",
                    "settingsSync",
                    json!(!settings::flag("cloud", "settingsSync")),
                )
                .map(|_| String::new())
            } else {
                Err("Authorize Cloud Integrations first.".into())
            }
        }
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
        9 => settings::plugin_option(
            selected_plugin().name,
            "isFavorite",
            json!(
                !settings::config()["plugins"][selected_plugin().name]["isFavorite"]
                    .as_bool()
                    .unwrap_or(false)
            ),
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
fn pick(id: u64, at: usize) -> Result<String, String> {
    if (6000..6000 + super::plugins::CATALOG.len() as u64 * 32).contains(&id) {
        return super::plugins::select_option(id - 6000, at);
    }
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
            TAG.store(at.min(4), Ordering::Release);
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

fn general(mut page: ui::RawDiv, window: *mut c_void, app: *mut c_void) -> ui::RawDiv {
    if let Some(mut card) = ui::settings_card(Some(0xffc3a3ce)) {
        ui::style_div(&mut card, |s| s.pad_xy(24.0, 16.0));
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
                if let Some(control) =
                    action_control(1, "Donate", Some(artwork::HEART), 2, None, false)
                {
                    if let Some(row) = ui::h_row(0.0, false) {
                        words = ui::push_div(words, ui::push_div(row, control));
                    }
                }
                row = ui::push_div(row, words);
            }
            if let Some(mut circle) = ui::settings_card(Some(0xffffffff)) {
                ui::style_div(&mut circle, |s| {
                    s.lengths(&s.at.corner_radii, ui::gpui_px(50.0));
                    s.lengths(&s.at.padding, ui::gpui_px(16.0));
                    s.lengths(&s.at.border_widths, ui::gpui_px(0.0));
                    s.float(s.at.flex_shrink, 0.0);
                });
                if let Some(mut image) = super::banner::render(window, app) {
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
        ui::style_div(&mut card, |s| {
            s.lengths(&s.at.padding, ui::gpui_px(8.0));
            s.lengths(&s.at.gap, ui::gpui_px(8.0));
        });
        let columns = if super::dialogs::window_width().is_some_and(|width| width <= 1040.0) {
            2
        } else {
            3
        };
        let actions = [
            (5, "Notification Log", artwork::LOG_ICON),
            (10, "Relaunch Phoenix", artwork::RESTART_ICON),
            (2, "Open Settings Folder", artwork::FOLDER_ICON),
            (3, "View Source Code", artwork::GITHUB_ICON),
            (4, "Open Log Folder", artwork::LOG_ICON),
        ];
        for group in actions.chunks(columns) {
            if let Some(mut row) = ui::h_row(8.0, false) {
                for index in 0..columns {
                    let control = if let Some(&(id, label, icon)) = group.get(index) {
                        action_control(id, label, Some(icon), 0, None, false)
                    } else {
                        ui::v_stack(0.0)
                    };
                    if let Some(mut control) = control {
                        ui::style_div(&mut control, |s| {
                            s.length(s.at.size[0], ui::fraction(1.0 / columns as f32));
                            s.length(s.at.min_size[0], ui::gpui_px(0.0));
                            s.float(s.at.flex_shrink, 1.0);
                            s.pad_xy(9.0, 8.0);
                        });
                        row = ui::push_div(row, control);
                    }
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
        "Vencord for Phoenix · Early beta. Native plugin coverage and remaining differences are documented in the beta guide.",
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
    if let Some(mut card) = ui::settings_card(Some(0x263f2e00)) {
        ui::style_div(&mut card, |s| {
            s.hsla(s.at.border_color, ui::argb_to_hsla(0xff8b6500))
        });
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
    if let Some(mut card) = (!settings::needs_restart())
        .then(|| ui::settings_card(None))
        .flatten()
    {
        ui::style_div(&mut card, |s| {
            s.length(s.at.min_size[1], ui::gpui_px(128.0))
        });
        card = text(
            card,
            "Plugin Management",
            "Press the cog wheel or info icon to get more info on a plugin\nPlugins with a cog wheel have settings you can modify!",
        );
        page = ui::push_div(page, card);
    }
    if let Some(mut card) = ui::settings_card(None) {
        if let Some(mut row) = ui::h_row(12.0, true) {
            if let Some(mut words) = ui::v_stack(4.0) {
                if let Some(title) =
                    ui::settings_text("Manage plugin UI elements", 16.0, None, true)
                {
                    words = ui::push_div(words, title);
                }
                if let Some(body) = ui::settings_text(
                    "Allows you to hide buttons you don't like",
                    12.0,
                    Some(ui::color("muted")),
                    false,
                ) {
                    words = ui::push_div(words, body);
                }
                row = ui::push_div(row, words);
            }
            if let Some(mut icon) = ui::svg(artwork::CHEVRON, 24.0, ui::color("muted")) {
                ui::push_any(&mut row, &mut icon);
            }
            card = ui::push_div(card, row);
        }
        page = ui::push_div(page, ui::clickable(card, 17));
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
                &[
                    "Show All",
                    "Show Enabled",
                    "Show Disabled",
                    "Show Favorites",
                ],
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
                &["Filter by Tags", "Utility", "Chat", "Appearance", "Servers"],
                tag,
            );
            row = ui::push_div(row, right);
        }
        page = ui::push_div(page, row);
    }
    page = text(page, "Plugins", "");
    let tags = ["", "Utility", "Chat", "Appearance", "Servers"];
    let mut matches = super::plugins::CATALOG
        .iter()
        .enumerate()
        .filter(|(_, plugin)| {
            let on = super::plugins::enabled(plugin.name);
            let favorite = settings::config()["plugins"][plugin.name]["isFavorite"]
                .as_bool()
                .unwrap_or(false);
            let query = format!(
                "{} {} {} {}",
                plugin.name,
                plugin.description,
                plugin.authors,
                plugin.tags.join(" ")
            )
            .to_lowercase();
            (filter != 1 || on)
                && (filter != 2 || !on)
                && (filter != 3 || favorite)
                && (tag == 0 || plugin.tags.contains(&tags[tag.min(4)]))
                && search
                    .split_whitespace()
                    .all(|word| query.contains(&word.to_lowercase()))
        })
        .collect::<Vec<_>>();
    if matches.is_empty() {
        return text(page, "", "No plugins meet the search criteria.");
    }
    matches.sort_by_key(|(_, plugin)| (plugin.required(), plugin.name));
    for (category, matching) in [(false, "Plugins"), (true, "Required Plugins")] {
        let entries = matches
            .iter()
            .copied()
            .filter(|(_, plugin)| plugin.required() == category)
            .collect::<Vec<_>>();
        if entries.is_empty() {
            continue;
        }
        if category {
            if let Some(line) = ui::divider() {
                page = ui::push_div(page, line);
            }
            page = text(page, matching, "");
        }
        for group in entries.chunks(2) {
            if let Some(mut row) = ui::h_row(16.0, false) {
                for &(index, plugin) in group {
                    if let Some(mut card) = ui::settings_card(None) {
                        ui::half_width(&mut card);
                        if plugin.required() {
                            ui::style_div(&mut card, |s| s.float(s.at.opacity, 0.6));
                        }
                        ui::style_div(&mut card, |s| s.lengths(&s.at.padding, ui::gpui_px(12.0)));
                        if let Some(mut header) = ui::h_row(8.0, true) {
                            if let Some(title) = ui::settings_text(plugin.name, 16.0, None, true) {
                                header = ui::push_div(header, title);
                            }
                            if let Some(mut controls) = ui::h_row(8.0, false) {
                                if let Some(info) = action_control(
                                    1000 + index as u64,
                                    "",
                                    Some(if super::plugins::definitions(plugin.name).is_empty() {
                                        artwork::INFO_ICON
                                    } else {
                                        artwork::GEAR
                                    }),
                                    4,
                                    None,
                                    false,
                                ) {
                                    controls = ui::push_div(controls, info);
                                }
                                if let Some(toggle) = toggle_control(
                                    2000 + index as u64,
                                    super::plugins::enabled(plugin.name),
                                    plugin.required(),
                                ) {
                                    controls = ui::push_div(controls, toggle);
                                }
                                header = ui::push_div(header, controls);
                            }
                            card = ui::push_div(card, header);
                        }
                        card = text(card, "", plugin.description);
                        row = ui::push_div(row, card);
                    }
                }
                page = ui::push_div(page, row);
            }
        }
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
    if let Some(mut group) = ui::v_stack(8.0) {
        group = text(group, "Repo", "");
        if let Some(mut row) = ui::h_row(4.0, false) {
            if let Some(link) = action_control(3, remote(), None, 5, None, false) {
                row = ui::push_div(row, link);
            }
            if let Some(revision) = super::updater::installed_revision() {
                if let Some(link) =
                    action_control(24, &format!("({revision})"), None, 5, None, false)
                {
                    row = ui::push_div(row, link);
                }
            }
            group = ui::push_div(group, row);
        }
        page = ui::push_div(page, group);
    }
    if let Some(line) = ui::divider() {
        page = ui::push_div(page, line);
    }
    page
}
pub fn open_updater() {
    super::dialog_scroll::reset();
    ui::set_actions(action);
    ui::open_page(ui::PageModalSpec {
        title: "Vencord Updater".into(),
        sections: vec![ui::ModalSection::Embedded(updater_modal)],
    });
}
fn updater_modal(_: *mut c_void, _: *mut c_void) -> Option<ui::RawDiv> {
    super::dialog_scroll::reset();
    let mut card = ui::settings_card(None)?;
    let height = super::dialogs::window_size()
        .map(|(_, height)| (height - 120.0).clamp(160.0, 700.0))
        .unwrap_or(600.0);
    ui::scrollable(&mut card, "vencord-updater-modal", height);
    ui::style_div(&mut card, |s| {
        s.length(s.at.size[0], ui::gpui_px(680.0));
        s.lengths(&s.at.padding, ui::gpui_px(24.0));
    });
    let mut header = ui::h_row(12.0, true)?;
    header = ui::push_div(
        header,
        ui::settings_text("Vencord Updater", 20.0, None, true)?,
    );
    header = ui::push_div(
        header,
        action_control(19, "", Some(artwork::CLOSE), 4, None, false)?,
    );
    card = ui::push_div(card, header);
    Some(super::updater::render(updater_preferences(card)))
}
pub fn render(out: *mut ui::RawAnyElement, window: *mut c_void, app: *mut c_void) -> bool {
    let Some(mut page) = ui::settings_page() else {
        return false;
    };
    ui::set_actions(action);
    let tab = ui::selected_tab();
    if settings::needs_restart() {
        if let Some(mut card) = ui::settings_card(Some(ui::color("warning-background"))) {
            ui::style_div(&mut card, |s| {
                s.hsla(
                    s.at.border_color,
                    ui::argb_to_hsla(ui::color("warning-border")),
                );
                s.length(s.at.min_size[1], ui::gpui_px(128.0));
            });
            card = text(
                card,
                "Restart required!",
                "Restart now to apply new plugins and their settings",
            );
            if let Some(mut control) = action_control(10, "Restart", None, 1, None, false) {
                ui::style_div(&mut control, |s| {
                    s.length(s.at.size[0], ui::fraction(1.0));
                    s.set(s.at.justify_content, 4);
                    s.solid_background(ui::argb_to_hsla(ui::color("idle")));
                });
                card = ui::push_div(card, control);
            }
            page = ui::push_div(page, card);
        }
    }
    page = match tab {
        ui::Tab::Plugins => plugins(page, window, app),
        ui::Tab::Updater => super::updater::render(updater_preferences(page)),
        ui::Tab::Cloud => super::cloud_ui::render(page, window, app),
        ui::Tab::Backup => backup_page(page),
        _ => general(page, window, app),
    };
    let status = STATUS.lock().map(|s| s.clone()).unwrap_or_default();
    if !status.is_empty() {
        page = text(page, "Status", &status);
    }
    ui::write_any(page, out);
    true
}
