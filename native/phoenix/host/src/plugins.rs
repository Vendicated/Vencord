// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use super::settings;
use phoenix_runtime_desktop::vencord_bridge as ui;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::sync::{LazyLock, Mutex};
use vencord_phoenix_fake_nitro as fake;
use vencord_phoenix_message_logger as logger;
use vencord_phoenix_show_hidden_things as hidden;

pub struct Plugin {
    pub name: &'static str,
    pub folder: &'static str,
    pub description: &'static str,
    pub authors: &'static str,
    pub tags: &'static [&'static str],
}
pub const CATALOG: [Plugin; 4] = [
    Plugin {
        name: "FakeNitro",
        folder: "fakeNitro",
        description: "Send emoji and sticker links and enable higher stream-quality choices.",
        authors: "Arjix, D3SOX, Ven, fawn, captain, Nuckyz, AutumnVN, sadan",
        tags: &["Chat", "Appearance"],
    },
    Plugin {
        name: "MessageLogger",
        folder: "messageLogger",
        description: "Keep locally received deleted messages and edit history.",
        authors: "rushii, Ven, AutumnVN, Nickyux, Kyuuhachi, sadan, f3tch",
        tags: &["Chat", "Utility"],
    },
    Plugin {
        name: "PhoenixSwitcher",
        folder: "phoenixSwitcher.discordDesktop",
        description: "Shows Phoenix switch controls and provides native startup support.",
        authors: "John Clout",
        tags: &["Utility"],
    },
    Plugin {
        name: "ShowHiddenThings",
        folder: "showHiddenThings",
        description: "Show received timeout, paused-invite and member role information.",
        authors: "Dolfies",
        tags: &["Servers", "Utility"],
    },
];
#[derive(Default)]
struct State {
    log: logger::Log,
    cache: hidden::Cache,
    account: String,
    premium: bool,
}
static STATE: LazyLock<Mutex<State>> = LazyLock::new(|| Mutex::new(State::default()));

pub fn enabled(name: &str) -> bool {
    settings::config()["plugins"][name]["enabled"]
        .as_bool()
        .unwrap_or(name == "PhoenixSwitcher")
}
pub fn options<T: Default + DeserializeOwned>(name: &str) -> T {
    serde_json::from_value(settings::config()["plugins"][name].clone()).unwrap_or_default()
}
pub fn defaults(name: &str) -> Value {
    let mut defaults = match name {
        "FakeNitro" => serde_json::to_value(fake::Settings::default()).unwrap(),
        "MessageLogger" => serde_json::to_value(logger::Settings::default()).unwrap(),
        "ShowHiddenThings" => serde_json::to_value(hidden::Settings::default()).unwrap(),
        _ => json!({}),
    };
    defaults["enabled"] = json!(name == "PhoenixSwitcher");
    defaults["isFavorite"] = json!(false);
    defaults
}
pub fn prepare() {
    let result = ui::prepare_plugins(
        &settings::home(),
        ui::EmbeddedPlugins {
            gateway,
            request,
            response,
            sticker,
            message_seen,
            message_row,
            message_color,
            message_style,
            server_tooltip,
        },
    );
    match result {
        Ok(()) => {
            super::log("native plugin hook preparation completed");
            apply();
        }
        Err(error) => super::log(&format!("Native plugin hooks unavailable: {error}")),
    }
}
pub fn apply() {
    ui::clear_message_cache();
    let options: fake::Settings = options("FakeNitro");
    let active = enabled("FakeNitro");
    ui::native_picker_options(
        active && options.enable_emoji_bypass,
        active && options.enable_sticker_bypass,
        active && options.enable_stream_quality_bypass,
    );
    if !enabled("MessageLogger") {
        STATE.lock().unwrap_or_else(|e| e.into_inner()).log.clear();
    }
    ui::redraw_messages();
}
fn gateway(event: &str, text: &str) -> ui::EmbeddedAction {
    let Ok(mut envelope) = serde_json::from_str::<Value>(text) else {
        return ui::EmbeddedAction::Keep;
    };
    let data = if envelope.get("d").is_some() {
        &mut envelope["d"]
    } else {
        &mut envelope
    };
    let mut rewritten = false;
    let mut state = STATE.lock().unwrap_or_else(|e| e.into_inner());
    match event {
        "READY" => {
            if let Some(id) = data["user"]["id"].as_str() {
                if state.account != id {
                    state.cache = hidden::Cache::default();
                }
                state.account = id.into();
                state.premium = data["user"]["premium_type"].as_u64().unwrap_or(0) > 0;
                state.log.account(id);
            }
            for guild in data["guilds"].as_array().into_iter().flatten() {
                state.cache.guild(guild);
            }
        }
        "USER_UPDATE" if data["id"].as_str() == Some(&state.account) => {
            state.premium = data["premium_type"].as_u64().unwrap_or(0) > 0;
        }
        "GUILD_CREATE" | "GUILD_UPDATE" => state.cache.guild(data),
        "GUILD_MEMBER_UPDATE" | "GUILD_MEMBER_ADD" => {
            if let Some(guild) = data["guild_id"].as_str() {
                state.cache.member(guild, data);
            }
        }
        "GUILD_MEMBERS_CHUNK" | "GUILD_MEMBER_LIST_UPDATE" => {
            if let Some(guild) = data["guild_id"].as_str() {
                for member in data["members"].as_array().into_iter().flatten() {
                    state.cache.member(guild, member);
                }
                for op in data["ops"].as_array().into_iter().flatten() {
                    for item in op["items"].as_array().into_iter().flatten() {
                        if item.get("member").is_some() {
                            state.cache.member(guild, &item["member"]);
                        }
                    }
                }
            }
        }
        "CHANNEL_CREATE" | "CHANNEL_UPDATE" => {
            if let Some(id) = data["id"].as_str() {
                state.cache.channels.insert(id.into(), data.clone());
            }
        }
        "GUILD_EMOJIS_UPDATE" => {
            let mut guild = data.clone();
            guild["id"] = data["guild_id"].clone();
            state.cache.guild(&guild);
        }
        _ => {}
    }
    if enabled("MessageLogger") {
        let options: logger::Settings = options("MessageLogger");
        if let Some(channel) = data["channel_id"]
            .as_str()
            .and_then(|id| state.cache.channels.get(id))
        {
            if data.get("guild_id").is_none() {
                data["guild_id"] = channel["guild_id"].clone();
            }
            if data.get("parent_id").is_none() {
                data["parent_id"] = channel["parent_id"].clone();
            }
        }
        let action = state.log.event(event, data, &options);
        match action {
            logger::Action::Drop => {
                drop(state);
                ui::redraw_messages();
                return ui::EmbeddedAction::Drop;
            }
            logger::Action::Replace(value) => {
                *data = value;
                rewritten = true;
            }
            logger::Action::Keep => {}
        }
    }
    drop(state);
    if enabled("FakeNitro")
        && matches!(event, "MESSAGE_CREATE" | "MESSAGE_UPDATE")
        && transform_message(data)
    {
        rewritten = true;
    }
    if matches!(event, "MESSAGE_UPDATE" | "GUILD_MEMBER_UPDATE") {
        ui::redraw_messages();
    }
    if rewritten {
        ui::EmbeddedAction::Replace(envelope.to_string())
    } else {
        ui::EmbeddedAction::Keep
    }
}
fn transform_message(message: &mut Value) -> bool {
    let options: fake::Settings = options("FakeNitro");
    if let Some(sticker) = message["content"]
        .as_str()
        .and_then(|content| fake::incoming_sticker(content, &options))
    {
        message["sticker_items"] = json!([sticker]);
        message["content"] = json!("");
        message["embeds"] = json!([]);
        return true;
    }
    let Some(text) = message["content"]
        .as_str()
        .and_then(|content| fake::incoming(content, &options))
    else {
        return false;
    };
    message["content"] = text.into();
    if let Some(embeds) = message["embeds"].as_array_mut() {
        embeds.retain(|embed| {
            embed["url"]
                .as_str()
                .and_then(fake::emoji_from_url)
                .is_none()
        });
    }
    true
}
fn response(method: &str, path: &str, status: i32, body: &[u8]) -> Option<Vec<u8>> {
    if method != "GET" || !(200..300).contains(&status) || body.len() > 2 * 1024 * 1024 {
        return None;
    }
    let path = path.split('?').next()?;
    if path == "/users/@me" {
        if let Ok(user) = serde_json::from_slice::<Value>(body) {
            if let Some(id) = user["id"].as_str() {
                let mut state = STATE.lock().ok()?;
                if state.account != id {
                    state.cache = hidden::Cache::default();
                }
                state.account = id.into();
                state.log.account(id);
                state.premium = user["premium_type"].as_u64().unwrap_or(0) > 0;
            }
        }
        return None;
    }
    if let Some(guild) = path.strip_prefix("/guilds/") {
        let parts = guild.split('/').collect::<Vec<_>>();
        if let Ok(data) = serde_json::from_slice::<Value>(body) {
            let mut state = STATE.lock().ok()?;
            match parts.as_slice() {
                [_] => state.cache.guild(&data),
                [id, "emojis"] => state.cache.guild(&json!({"id":id,"emojis":data})),
                [id, "stickers"] => state.cache.guild(&json!({"id":id,"stickers":data})),
                [id, "channels"] => state.cache.guild(&json!({"id":id,"channels":data})),
                [id, "members", _] => state.cache.member(id, &data),
                _ => {}
            }
        }
        return None;
    }
    if !path.starts_with("/channels/") || !path.ends_with("/messages") {
        return None;
    }
    let mut data: Value = serde_json::from_slice(body).ok()?;
    let messages = data.as_array_mut()?;
    let mut changed = false;
    for message in messages {
        if enabled("MessageLogger") || enabled("ShowHiddenThings") {
            STATE.lock().ok()?.log.remember(message.clone());
        }
        if enabled("FakeNitro") {
            changed |= transform_message(message);
        }
    }
    changed.then(|| serde_json::to_vec(&data).ok()).flatten()
}
fn request(method: &str, url: &str, body: &[u8]) -> Option<Vec<u8>> {
    if !enabled("FakeNitro") || !matches!(method, "POST" | "PATCH") {
        return None;
    }
    let path = url.split('?').next()?;
    let channel = path.split("/channels/").nth(1)?.split('/').next()?;
    let message_path = path
        .split("/channels/")
        .nth(1)?
        .split('/')
        .collect::<Vec<_>>();
    if message_path.get(1) != Some(&"messages") {
        return None;
    }
    let state = STATE.lock().ok()?;
    let options: fake::Settings = options("FakeNitro");
    fake::outgoing(body, &options, |id, animated| {
        state.premium
            || (!animated
                && state.cache.emojis.get(id).is_some_and(|(guild, _)| {
                    state
                        .cache
                        .channels
                        .get(channel)
                        .is_some_and(|channel| channel["guild_id"].as_str() == Some(guild))
                }))
    })
}
fn sticker(id: u64, channel: u64) -> bool {
    if !enabled("FakeNitro") {
        return false;
    }
    let options: fake::Settings = options("FakeNitro");
    if !options.enable_sticker_bypass {
        return false;
    }
    let state = STATE.lock().unwrap_or_else(|e| e.into_inner());
    if state.premium {
        return false;
    }
    let fallback = json!({"id":id.to_string(),"name":"FakeNitroSticker","format_type":1});
    let sticker = state
        .cache
        .stickers
        .get(&id.to_string())
        .unwrap_or(&fallback);
    if sticker["guild_id"].as_str().is_some_and(|guild| {
        state
            .cache
            .channels
            .get(&channel.to_string())
            .is_some_and(|channel| channel["guild_id"].as_str() == Some(guild))
    }) {
        return false;
    }
    let name = sticker["name"].as_str().unwrap_or("FakeNitroSticker");
    let extension = if sticker["format_type"].as_u64() == Some(4) {
        "gif"
    } else {
        "png"
    };
    let url = fake::media_url(
        "stickers",
        &id.to_string(),
        extension,
        options.sticker_size,
        name,
    );
    let text = fake::link(&url, name, &options);
    drop(state);
    ui::insert_for_channel(channel, &format!("{text} "))
}
fn message_seen(_: u64, text: &str) {
    if !enabled("MessageLogger") && !enabled("ShowHiddenThings") {
        return;
    }
    if let Ok(mut message) = serde_json::from_str::<Value>(text) {
        let mut state = STATE.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(channel) = message["channel_id"]
            .as_str()
            .and_then(|id| state.cache.channels.get(id))
        {
            if message.get("guild_id").is_none() {
                message["guild_id"] = channel["guild_id"].clone();
            }
        }
        if let Some(guild) = message["guild_id"].as_str() {
            if let Some(member) = message["member"].as_object() {
                let mut member = Value::Object(member.clone());
                member["user"] = message["author"].clone();
                state.cache.member(guild, &member);
            }
        }
        state.log.remember(message);
    }
}
fn message_style(id: u64) -> u8 {
    if !enabled("MessageLogger") {
        return 0;
    }
    let state = STATE.lock().unwrap_or_else(|e| e.into_inner());
    if !state
        .log
        .get(&id.to_string())
        .is_some_and(|entry| entry.deleted)
    {
        return 0;
    }
    let options: logger::Settings = options("MessageLogger");
    u8::from(options.collapse_deleted)
        | if options.delete_style == "overlay" {
            2
        } else {
            0
        }
}
fn server_tooltip(guild: u64) -> Option<String> {
    (enabled("ShowHiddenThings")
        && options::<hidden::Settings>("ShowHiddenThings").show_invites_paused
        && STATE.lock().ok()?.cache.invites_paused(&guild.to_string()))
    .then(|| "Invites are paused for this server".into())
}
fn message_color(id: u64) -> Option<u32> {
    if !enabled("MessageLogger") {
        return None;
    }
    let state = STATE.lock().ok()?;
    let entry = state.log.get(&id.to_string())?;
    (entry.deleted && options::<logger::Settings>("MessageLogger").delete_style == "text")
        .then_some(0xfff04747)
}
fn message_row(
    id: u64,
    _window: *mut std::ffi::c_void,
    _app: *mut std::ffi::c_void,
) -> Option<ui::RawDiv> {
    let state = STATE.lock().ok()?;
    let entry = state.log.get(&id.to_string())?;
    let mut lines = Vec::new();
    let history = enabled("MessageLogger")
        && (entry.deleted || !entry.edits.is_empty() || !entry.removed_attachments.is_empty());
    let member_view = enabled("ShowHiddenThings")
        && options::<hidden::Settings>("ShowHiddenThings").show_mod_view;
    if enabled("MessageLogger") {
        let options: logger::Settings = options("MessageLogger");
        if entry.deleted {
            lines.push(("Deleted message".into(), Some(0xfff04747)));
        }
        if options.inline_edits {
            for edit in entry.edits.iter().rev().take(10).rev() {
                lines.push((
                    format!(
                        "Before edit: {}",
                        edit["content"].as_str().unwrap_or_default()
                    ),
                    Some(ui::color("muted")),
                ));
            }
        }
        for attachment in &entry.removed_attachments {
            lines.push((
                format!(
                    "Deleted attachment: {}",
                    attachment["filename"].as_str().unwrap_or("attachment")
                ),
                Some(0xfff04747),
            ));
        }
    }
    if enabled("ShowHiddenThings") {
        let options: hidden::Settings = options("ShowHiddenThings");
        let guild = entry.message["guild_id"].as_str().unwrap_or_default();
        let user = entry.message["author"]["id"].as_str().unwrap_or_default();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .ok()?
            .as_millis() as i128;
        if options.show_timeouts {
            if let Some(until) = state.cache.timeout(guild, user, now) {
                lines.push((format!("Member timed out until {until}"), Some(0xfff0b232)));
            }
        }
    }
    if lines.is_empty() && !history && !member_view {
        return None;
    }
    drop(state);
    let mut row = ui::v_stack(4.0)?;
    ui::style_div(&mut row, |s| s.pad_xy(16.0, 4.0));
    for (text, color) in lines {
        if let Some(line) = ui::settings_text(&text, 14.0, color, false) {
            row = ui::push_div(row, line);
        }
    }
    if history {
        if let Some(link) = super::settings_ui::action_control(
            (1u64 << 63) | id,
            "View message history",
            Some(super::artwork::LOG_ICON),
            5,
            None,
            false,
        ) {
            row = ui::push_div(row, link);
        }
    }
    if member_view {
        if let Some(link) = super::settings_ui::action_control(
            (1u64 << 62) | id,
            "Member details",
            Some(super::artwork::INFO_ICON),
            5,
            None,
            false,
        ) {
            row = ui::push_div(row, link);
        }
    }
    Some(row)
}

fn option_at(slot: u64) -> Option<(&'static str, String, Value)> {
    let plugin = CATALOG.get((slot / 32) as usize)?;
    let defaults = defaults(plugin.name);
    let (key, value) = defaults.as_object()?.iter().nth((slot % 32) as usize)?;
    Some((plugin.name, key.clone(), value.clone()))
}
pub fn toggle_option(slot: u64) -> Result<String, String> {
    let (name, key, default) = option_at(slot).ok_or("Unknown plugin option")?;
    if !default.is_boolean() {
        return Err("Expected a boolean option".into());
    }
    let on = settings::config()["plugins"][name][&key]
        .as_bool()
        .unwrap_or(false);
    settings::plugin_option(name, &key, json!(!on))?;
    Ok(String::new())
}
pub fn select_option(slot: u64, index: usize) -> Result<String, String> {
    let (name, key, default) = option_at(slot).ok_or("Unknown plugin option")?;
    let value = if default.is_number() {
        json!(
            *[16, 32, 48, 56, 64, 96, 128, 160, 256, 512, 1024]
                .get(index)
                .ok_or("Invalid image size")?
        )
    } else {
        json!(
            *["text", "overlay"]
                .get(index)
                .ok_or("Invalid deletion style")?
        )
    };
    settings::plugin_option(name, &key, value)?;
    Ok(String::new())
}
pub fn settings_ui(
    mut page: ui::RawDiv,
    name: &'static str,
    plugin_index: usize,
    window: *mut std::ffi::c_void,
    app: *mut std::ffi::c_void,
) -> ui::RawDiv {
    let defaults = defaults(name);
    let config = settings::config();
    for (index, (key, default)) in defaults.as_object().unwrap().iter().enumerate() {
        if matches!(key.as_str(), "enabled" | "isFavorite") {
            continue;
        }
        if key == "disableEmbedPermissionCheck" {
            continue;
        }
        let id = (plugin_index * 32 + index) as u64;
        let title = label(key);
        let value = &config["plugins"][name][key];
        if let Some(on) = value.as_bool() {
            page = super::settings_ui::switch(page, 4000 + id, &title, "", on);
        } else if default.is_number() {
            let choices = [
                "16px", "32px", "48px", "56px", "64px", "96px", "128px", "160px", "256px", "512px",
                "1024px",
            ];
            let selected = [16, 32, 48, 56, 64, 96, 128, 160, 256, 512, 1024]
                .iter()
                .position(|n| Some(*n) == value.as_u64())
                .unwrap_or(2);
            page = super::settings_ui::select(page, 6000 + id, &title, &choices, selected);
        } else if key == "deleteStyle" {
            page = super::settings_ui::select(
                page,
                6000 + id,
                &title,
                &["Red text", "Red overlay"],
                usize::from(value == "overlay"),
            );
        } else {
            page = super::settings_ui::text(page, &title, "");
            let key = key.clone();
            if let Some(mut field) = ui::input(
                window,
                app,
                &format!("vencord-{name}-{key}"),
                value.as_str().unwrap_or_default(),
                std::sync::Arc::new(move |text| {
                    super::settings_ui::report(
                        settings::plugin_option(name, &key, json!(text)).map(|_| String::new()),
                    );
                }),
            ) {
                ui::push_any(&mut page, &mut field);
            }
        }
    }
    page
}
fn label(key: &str) -> String {
    let mut text = String::new();
    for (index, c) in key.chars().enumerate() {
        if index == 0 {
            text.extend(c.to_uppercase());
        } else {
            if c.is_uppercase() {
                text.push(' ');
            }
            text.push(c);
        }
    }
    text
}
pub fn message_action(action: u64) {
    let history = action & (1u64 << 63) != 0;
    let id = action & !((1u64 << 63) | (1u64 << 62));
    let Ok(state) = STATE.lock() else {
        return;
    };
    let Some(entry) = state.log.get(&id.to_string()) else {
        return;
    };
    let mut sections = Vec::new();
    if history {
        sections.push(super::settings_ui::paragraph(
            if entry.deleted {
                "Deleted message"
            } else {
                "Current message"
            },
            entry.message["content"].as_str().unwrap_or_default(),
        ));
        for edit in &entry.edits {
            sections.push(super::settings_ui::paragraph(
                edit["timestamp"].as_str().unwrap_or("Before edit"),
                edit["content"].as_str().unwrap_or_default(),
            ));
        }
        for attachment in &entry.removed_attachments {
            sections.push(super::settings_ui::paragraph(
                "Deleted attachment",
                attachment["filename"].as_str().unwrap_or("attachment"),
            ));
        }
    } else {
        let guild = entry.message["guild_id"].as_str().unwrap_or_default();
        let user = entry.message["author"]["id"].as_str().unwrap_or_default();
        sections.push(super::settings_ui::paragraph(
            "Member",
            entry.message["author"]["username"].as_str().unwrap_or(user),
        ));
        if let Some(role) = state.cache.highest_role(guild, user) {
            sections.push(super::settings_ui::paragraph(
                "Highest role",
                role["name"].as_str().unwrap_or_default(),
            ));
        }
        if let Some(member) = state.cache.members.get(&(guild.into(), user.into())) {
            for (key, title) in [
                ("joined_at", "Joined server"),
                ("communication_disabled_until", "Timeout until"),
            ] {
                if let Some(text) = member[key].as_str() {
                    sections.push(super::settings_ui::paragraph(title, text));
                }
            }
        }
        sections.push(super::settings_ui::paragraph("Member details","Only data already received by this account is shown. Moderation actions require Discord permissions."));
    }
    drop(state);
    super::settings_ui::modal(
        if history {
            "Message history"
        } else {
            "Member details"
        },
        sections,
    );
}
