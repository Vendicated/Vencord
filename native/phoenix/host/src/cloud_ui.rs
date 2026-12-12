// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later
use super::{
    cloud, settings,
    settings_ui::{button, modal, paragraph, report, select, switch, text},
};
use phoenix_runtime_desktop::vencord_bridge as ui;
use std::sync::{Arc, atomic::Ordering};
fn confirm(title: &str, body: &str, run: impl Fn() + Send + Sync + 'static) {
    modal(
        title,
        vec![
            paragraph("Warning", body),
            ui::ModalSection::Buttons {
                title: None,
                buttons: vec![ui::ModalButton {
                    label: "Confirm".into(),
                    danger: true,
                    primary: true,
                    on_press: Arc::new(run),
                }],
            },
        ],
    );
}
pub fn action(id: u64) -> Result<String, String> {
    match id {
        30 => {
            ui::open_prompt(ui::Prompt {
                title: "Cloud Backend URL".into(),
                on_submit: Arc::new(|url| report(cloud::set_backend(&url))),
            });
            Ok(String::new())
        }
        31 => cloud::begin_authorize(false),
        32 => cloud::complete_authorize(),
        33 => cloud::begin_authorize(true),
        34 => cloud::sync(true, true),
        35 => {
            confirm(
                "Download Settings",
                "This replaces your native preferences with the settings saved in the cloud. Your current settings will be backed up first.",
                || report(cloud::sync(false, true)),
            );
            Ok(String::new())
        }
        36 => {
            confirm(
                "Delete Settings from Cloud",
                "Remove the shared settings backup from the configured backend. This also affects classic clients using this cloud account.",
                || report(cloud::delete(false)),
            );
            Ok(String::new())
        }
        37 => {
            confirm(
                "Delete your Cloud Account",
                "This erases all data for this account from the configured Vencord Cloud backend. It cannot be undone.",
                || report(cloud::delete(true)),
            );
            Ok(String::new())
        }
        38 => ui::open_url("https://vencord.dev/cloud/privacy")
            .map(|_| String::new())
            .map_err(|e| e.to_string()),
        39 => ui::open_url("https://github.com/Vencord/Backend")
            .map(|_| String::new())
            .map_err(|e| e.to_string()),
        _ => Ok(String::new()),
    }
}
pub fn render(
    mut page: ui::RawDiv,
    window: *mut std::ffi::c_void,
    app: *mut std::ffi::c_void,
) -> ui::RawDiv {
    let config = settings::config();
    let authenticated = cloud::authenticated();
    page = text(
        page,
        "Cloud Integrations",
        "Vencord comes with a cloud integration for settings sync across devices. The backend is AGPL-3.0 licensed and can be self-hosted.",
    );
    if let Some(row) = ui::h_row(8.0, false) {
        let row = button(row, 38, "Privacy Policy", false);
        page = ui::push_div(page, button(row, 39, "Backend Source Code", false));
    }
    page = switch(
        page,
        110,
        "Enable Cloud Integrations",
        "This will request authorization if you have not yet set up cloud integrations.",
        authenticated,
    );
    if let Some(line) = ui::divider() {
        page = ui::push_div(page, line);
    }
    page = text(
        page,
        "Backend URL",
        "Which backend to use when using cloud integrations.",
    );
    if let Some(mut input) = ui::input(
        window,
        app,
        "vencord-cloud-backend",
        config["cloud"]["url"]
            .as_str()
            .unwrap_or("https://api.vencord.dev/"),
        Arc::new(|url| report(cloud::set_backend(&url))),
    ) {
        ui::push_any(&mut page, &mut input);
    } else {
        page = button(page, 30, "Edit Backend URL", false);
    }
    if let Some(control) = super::settings_ui::action_control(
        33,
        "Reauthorise",
        Some(super::artwork::RESTART_ICON),
        1,
        None,
        !authenticated,
    ) {
        let mut control = control;
        ui::style_div(&mut control, |s| s.length(s.at.size[0], ui::fraction(1.0)));
        page = ui::push_div(page, control);
    }
    if cloud::AUTH_PENDING.load(Ordering::Acquire) {
        page = text(
            page,
            "Complete browser authorization",
            "After authorizing in your browser, enter the backend's cloud secret in the secure authorization dialog. Do not enter your Discord password or token.",
        );
        page = button(page, 32, "Complete Authorization", true);
    } else if authenticated {
        page = text(page, "Connected account", &cloud::connected_user());
    }
    if let Some(line) = ui::divider() {
        page = ui::push_div(page, line);
    }
    page = text(page, "Settings Sync", "");
    page = super::settings_ui::switch_disabled(
        page,
        111,
        "Enable Settings Sync",
        "Save Vencord settings to the cloud to keep preferences the same on all your devices.",
        authenticated && settings::flag("cloud", "settingsSync"),
        !authenticated,
    );
    if !authenticated {
        page = text(page, "", "Authorize Cloud Integrations to enable sync.");
    }
    page = text(
        page,
        "Sync Rules for This Device",
        "Choose which direction settings move between this device and the cloud.",
    );
    let current = match cloud::rule().as_str() {
        "push" => 1,
        "pull" => 2,
        "manual" => 3,
        _ => 0,
    };
    page = select(
        page,
        207,
        "",
        &[
            "Two-way sync (changes go both directions)",
            "This device is the source (upload only)",
            "The cloud is the source (download only)",
            "Do not sync automatically (manual sync only)",
        ],
        current,
    );
    if authenticated && settings::flag("cloud", "settingsSync") {
        if let Some(row) = ui::h_row(12.0, false) {
            let row = button(row, 34, "↑ Upload Settings", true);
            page = ui::push_div(page, button(row, 35, "↓ Download Settings", true));
        }
    }
    page = text(
        page,
        "Shared backup",
        "Cloud uploads preserve classic QuickCSS, theme links and plugin settings. Phoenix preferences use their own section in the same Vencord backup. Cloud credentials and sync direction stay on this device.",
    );
    if let Some(line) = ui::divider() {
        page = ui::push_div(page, line);
    }
    page = text(page, "Reset Cloud Data", "");
    if authenticated {
        if let Some(row) = ui::h_row(12.0, false) {
            let row = button(row, 36, "Delete Settings from Cloud", false);
            page = ui::push_div(page, button(row, 37, "Delete your Cloud Account", false));
        }
    } else {
        page = text(
            page,
            "",
            "Connect your Cloud account to manage its saved settings or erase its data.",
        );
    }
    page
}
