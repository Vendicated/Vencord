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

struct SaveHistory;
impl Drop for SaveHistory {
    fn drop(&mut self) {
        super::logger_store::dirty();
    }
}

pub struct Plugin {
    pub name: &'static str,
    pub folder: &'static str,
    pub description: &'static str,
    pub authors: &'static str,
    pub tags: &'static [&'static str],
}
pub const CATALOG: [Plugin; 8] = [
    Plugin {
        name: "FakeNitro",
        folder: "fakeNitro",
        description: "Allows you to send fake emojis/stickers, use nitro themes, and stream in nitro quality",
        authors: "Arjix, D3SOX, Ven, fawn, captain, Nuckyz, AutumnVN, sadan",
        tags: &["Emotes", "Appearance", "Customisation", "Chat"],
    },
    Plugin {
        name: "MessageLogger",
        folder: "messageLogger",
        description: "Temporarily logs deleted and edited messages.",
        authors: "rushii, Ven, AutumnVN, Nickyux, Kyuuhachi, sadan, f3tch",
        tags: &["Chat", "Utility"],
    },
    Plugin {
        name: "PhoenixSwitcher",
        folder: "phoenixSwitcher.discordDesktop",
        description: "Shows Phoenix switch controls and provides native startup support.",
        authors: "Blupillcosby",
        tags: &["Utility"],
    },
    Plugin {
        name: "ShowHiddenThings",
        folder: "showHiddenThings",
        description: "Displays various hidden & moderator-only things regardless of permissions.",
        authors: "Dolfies",
        tags: &["Servers", "Utility"],
    },
    Plugin {
        name: "CrashHandler",
        folder: "crashHandler",
        description: "Utility plugin for handling and possibly recovering from crashes without a restart",
        authors: "Nuckyz",
        tags: &["Utility", "Developers"],
    },
    Plugin {
        name: "NoTrack",
        folder: "_core/noTrack.ts",
        description: "Disable Discord's tracking (analytics/'science'), metrics and Sentry crash reporting",
        authors: "Cynosphere, V, Nuckyz, Arrow, Cramber",
        tags: &[],
    },
    Plugin {
        name: "Settings",
        folder: "_core/settings.tsx",
        description: "Adds Settings UI and debug info",
        authors: "V, Megumin",
        tags: &[],
    },
    Plugin {
        name: "SupportHelper",
        folder: "_core/supportHelper.tsx",
        description: "Helps us provide support to you",
        authors: "V",
        tags: &[],
    },
];
impl Plugin {
    pub fn required(&self) -> bool {
        matches!(self.name, "NoTrack" | "Settings" | "SupportHelper")
    }
}
static METADATA: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("plugin-metadata.json")).expect("original plugin metadata")
});
pub fn metadata(name: &str) -> &'static Value {
    &METADATA[name]
}
static DEFINITIONS: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("plugin-settings.json"))
        .expect("generated original plugin settings")
});
pub fn definitions(name: &str) -> &[Value] {
    DEFINITIONS[name]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
}
#[derive(Default)]
struct State {
    log: logger::Log,
    cache: hidden::Cache,
    account: String,
    premium: bool,
}
static STATE: LazyLock<Mutex<State>> = LazyLock::new(|| Mutex::new(State::default()));

pub fn enabled(name: &str) -> bool {
    if CATALOG
        .iter()
        .any(|plugin| plugin.name == name && plugin.required())
    {
        return true;
    }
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
    for definition in definitions(name) {
        let value = definition
            .get("default")
            .or_else(|| {
                definition["options"]
                    .as_array()
                    .and_then(|options| options.iter().find(|option| option["default"] == true))
                    .and_then(|option| option.get("value"))
            })
            .cloned()
            .unwrap_or(Value::Null);
        if let Some(key) = definition["key"].as_str() {
            defaults[key] = value;
        }
    }
    defaults["enabled"] = json!(
        name == "PhoenixSwitcher"
            || metadata(name)["enabledByDefault"] == true
            || CATALOG
                .iter()
                .any(|plugin| plugin.name == name && plugin.required())
    );
    defaults["isFavorite"] = json!(false);
    defaults
}
pub fn restore_log(log: logger::Log) {
    let mut state = STATE.lock().unwrap_or_else(|e| e.into_inner());
    state.account = log.saved_account().to_owned();
    state.log = log;
}
pub fn snapshot_log() -> Result<Vec<u8>, String> {
    STATE
        .lock()
        .map_err(|_| "Message log lock poisoned".to_owned())?
        .log
        .snapshot()
}
pub fn prepare() {
    super::logger_store::start();
    super::core_plugins::prepare();
    let result = ui::prepare_plugins(
        &settings::home(),
        ui::EmbeddedPlugins {
            gateway,
            filter_request,
            command_visible,
            command_run,
            render_fault: super::core_plugins::render_fault,
            rendering_enabled: super::core_plugins::rendering_enabled,
            request,
            response,
            sticker,
            message_seen,
            message_row,
            message_color,
            message_style,
            message_clear_control,
            server_tooltip,
            menu_visible,
            menu_press,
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
    super::logger_store::preference_changed();
    let _save = SaveHistory;
    ui::message_history_menu(enabled("MessageLogger"));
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
    let _save = SaveHistory;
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
    let _save = SaveHistory;
    if method != "GET" || !(200..300).contains(&status) || body.len() > 2 * 1024 * 1024 {
        return None;
    }
    let query = path
        .split_once('?')
        .map(|(_, query)| {
            url::form_urlencoded::parse(query.as_bytes())
                .into_owned()
                .collect::<std::collections::HashMap<_, _>>()
        })
        .unwrap_or_default();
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
    for message in messages.iter_mut() {
        if enabled("MessageLogger") || enabled("ShowHiddenThings") {
            STATE.lock().ok()?.log.remember(message.clone());
        }
        if enabled("FakeNitro") {
            changed |= transform_message(message);
        }
    }
    if enabled("MessageLogger") && !query.contains_key("around") {
        let channel = path.strip_prefix("/channels/")?.strip_suffix("/messages")?;
        changed |= STATE.lock().ok()?.log.restore_deleted(
            messages,
            channel,
            query.get("before").and_then(|id| id.parse().ok()),
            query.get("after").and_then(|id| id.parse().ok()),
        );
    }
    changed.then(|| serde_json::to_vec(&data).ok()).flatten()
}
fn filter_request(method: &str, url: &str, body: &[u8]) -> Option<ui::NativeRequest> {
    super::core_plugins::filter_tracking(method, url, body, super::core_plugins::tracking_options())
}
fn command_visible(name: &str, channel: u64) -> bool {
    if !matches!(name, "vencord-debug" | "vencord-plugins") {
        return false;
    }
    let Ok(state) = STATE.lock() else {
        return false;
    };
    let developer = METADATA["_developers"]
        .as_array()
        .is_some_and(|developers| {
            developers
                .iter()
                .any(|id| id.as_str() == Some(&state.account))
        });
    developer
        || state
            .cache
            .channels
            .get(&channel.to_string())
            .is_some_and(|channel| {
                channel["parent_id"] == "1108135649699180705"
                    || channel["id"] == "1024286218801926184"
            })
}
fn command_run(name: &str, channel: u64) -> Option<Result<String, String>> {
    if !matches!(name, "vencord-debug" | "vencord-plugins") {
        return None;
    }
    if !command_visible(name, channel) {
        return Some(Err(
            "This command is available to plugin contributors and in support channels.".into(),
        ));
    }
    Some(Ok(if name == "vencord-debug" {
        super::core_plugins::debug_info()
    } else {
        super::core_plugins::plugin_list()
    }))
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
    let _save = SaveHistory;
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
    if state.log.is_cleared(&id.to_string()) {
        return 1;
    }
    let Some(entry) = state.log.get(&id.to_string()).filter(|entry| entry.deleted) else {
        return 0;
    };
    let options: logger::Settings = options("MessageLogger");
    u8::from(options.collapse_deleted)
        | if entry.highlight && options.delete_style == "overlay" {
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
    (entry.deleted
        && entry.highlight
        && options::<logger::Settings>("MessageLogger").delete_style == "text")
        .then(|| ui::color("danger"))
}
fn message_clear_control(id: u64) -> Option<ui::RawDiv> {
    if !enabled("MessageLogger") || !STATE.lock().ok()?.log.get(&id.to_string())?.deleted {
        return None;
    }
    let action = id | (3u64 << 62);
    let mut button = ui::h_row(0.0, false)?;
    ui::style_div(&mut button, |s| {
        s.lengths(&s.at.size, ui::gpui_px(32.0));
        s.lengths(&s.at.min_size, ui::gpui_px(32.0));
        s.float(s.at.flex_shrink, 0.0);
        s.pad_xy(6.0, 6.0);
        s.set(s.at.position, 1);
        s.length(s.at.inset[0], ui::gpui_px(0.0));
        s.length(s.at.inset[1], ui::gpui_px(16.0));
        s.lengths(&s.at.corner_radii, ui::gpui_px(4.0));
    });
    let mut icon = ui::svg(super::artwork::CLOSE, 20.0, ui::color("icon"))?;
    ui::push_any(&mut button, &mut icon);
    button = ui::clickable_named(button, action, &format!("clear-message-{id}"));
    ui::action_hover(&mut button, &format!("clear-message-{id}"));
    Some(button)
}
fn message_row(
    id: u64,
    _window: *mut std::ffi::c_void,
    _app: *mut std::ffi::c_void,
) -> Option<ui::RawDiv> {
    let state = STATE.lock().ok()?;
    let entry = state.log.get(&id.to_string())?;
    let mut lines = Vec::new();
    if enabled("MessageLogger") {
        let options: logger::Settings = options("MessageLogger");
        if options.inline_edits {
            for edit in entry.edits.iter().rev().take(10).rev() {
                lines.push((
                    format!("{} (edited)", edit["content"].as_str().unwrap_or_default()),
                    Some(ui::color("muted")),
                ));
            }
        }
    }
    if lines.is_empty() {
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
    Some(row)
}

fn option_at(slot: u64) -> Option<(&'static str, &'static Value)> {
    let plugin = CATALOG.get((slot / 32) as usize)?;
    Some((
        plugin.name,
        definitions(plugin.name).get((slot % 32) as usize)?,
    ))
}
fn menu_visible(action: u64, target: ui::NativeMenuTarget) -> bool {
    if !enabled("MessageLogger") {
        return false;
    }
    let Ok(state) = STATE.lock() else {
        return false;
    };
    match (action, target) {
        (1, ui::NativeMenuTarget::Message { id, .. }) => state
            .log
            .get(&id.to_string())
            .is_some_and(|entry| entry.deleted),
        (2, ui::NativeMenuTarget::Message { id, .. }) => {
            state.log.get(&id.to_string()).is_some_and(|entry| {
                entry.deleted || !entry.edits.is_empty() || !entry.removed_attachments.is_empty()
            })
        }
        (3, ui::NativeMenuTarget::Channel(id)) => {
            !state.log.channel_history(&id.to_string()).is_empty()
        }
        _ => false,
    }
}
fn clear_history(state: &mut State, id: &str) {
    if let Some(entry) = state.log.clear_message(id) {
        if entry.deleted {
            if !ui::clear_logged_message(
                entry.message["channel_id"].as_str().unwrap_or_default(),
                id,
            ) {
                super::log("MessageLogger: native local delete is unavailable");
            }
        } else if !ui::restore_message_attachments(entry.message.to_string()) {
            super::log("MessageLogger: native attachment update is unavailable");
        }
    }
}
fn menu_press(action: u64, target: ui::NativeMenuTarget) {
    let _save = SaveHistory;
    if !enabled("MessageLogger") {
        return;
    }
    let Ok(mut state) = STATE.lock() else {
        return;
    };
    match (action, target) {
        (1, ui::NativeMenuTarget::Message { id, .. }) => {
            state.log.toggle_highlight(&id.to_string())
        }
        (2, ui::NativeMenuTarget::Message { id, .. }) => clear_history(&mut state, &id.to_string()),
        (3, ui::NativeMenuTarget::Channel(id)) => {
            for id in state.log.channel_history(&id.to_string()) {
                clear_history(&mut state, &id);
            }
        }
        _ => return,
    }
    drop(state);
    ui::redraw_messages();
}
pub fn toggle_option(slot: u64) -> Result<String, String> {
    let (name, definition) = option_at(slot).ok_or("Unknown plugin option")?;
    let key = definition["key"]
        .as_str()
        .ok_or("Missing original setting key")?;
    if !option_supported(name, key) {
        return Err("This option is available in classic Discord.".into());
    }
    if name == "NoTrack"
        && key == "allowBadgeTracking"
        && settings::config()["plugins"][name]["disableAnalytics"] == false
    {
        return Err("Enable analytics blocking before changing badge tracking.".into());
    }
    if definition["type"] != "boolean" {
        return Err("Expected a boolean option".into());
    }
    let on = settings::config()["plugins"][name][key]
        .as_bool()
        .unwrap_or(false);
    settings::plugin_option(name, key, json!(!on))?;
    Ok(String::new())
}
pub fn select_option(slot: u64, index: usize) -> Result<String, String> {
    let (name, definition) = option_at(slot).ok_or("Unknown plugin option")?;
    let key = definition["key"]
        .as_str()
        .ok_or("Missing original setting key")?;
    if !option_supported(name, key) {
        return Err("This option is available in classic Discord.".into());
    }
    let value = definition["options"]
        .as_array()
        .and_then(|options| options.get(index))
        .and_then(|option| option.get("value"))
        .ok_or("Invalid selection")?;
    settings::plugin_option(name, key, value.clone())?;
    Ok(String::new())
}
fn option_supported(name: &str, key: &str) -> bool {
    name != "Settings" && !(name == "CrashHandler" && key == "attemptToNavigateToHome")
}
pub fn settings_ui(
    mut page: ui::RawDiv,
    name: &'static str,
    plugin_index: usize,
    window: *mut std::ffi::c_void,
    app: *mut std::ffi::c_void,
) -> ui::RawDiv {
    let config = settings::config();
    for (index, definition) in definitions(name).iter().enumerate() {
        let key = definition["key"].as_str().unwrap();
        let title = definition["title"].as_str().unwrap();
        let mut description = definition["description"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        let value = config["plugins"][name]
            .get(key)
            .unwrap_or(&definition["default"]);
        let id = (plugin_index * 32 + index) as u64;
        let unsupported = !option_supported(name, key);
        if unsupported {
            description.push_str(" Available in classic Discord.");
        }
        let disabled = unsupported
            || (name == "NoTrack"
                && key == "allowBadgeTracking"
                && config["plugins"][name]["disableAnalytics"] == false);
        let Some(mut group) = ui::v_stack(8.0) else {
            continue;
        };
        match definition["type"].as_str() {
            Some("boolean") => {
                group = super::settings_ui::switch_disabled(
                    group,
                    4000 + id,
                    title,
                    &description,
                    value.as_bool().unwrap_or(false),
                    disabled,
                );
            }
            Some("select") => {
                let choices = definition["options"].as_array().unwrap();
                let labels = choices
                    .iter()
                    .map(|option| option["label"].as_str().unwrap())
                    .collect::<Vec<_>>();
                let current = choices
                    .iter()
                    .position(|option| &option["value"] == value)
                    .unwrap_or(0);
                group = super::settings_ui::text(group, title, &description);
                if unsupported {
                    group = super::settings_ui::text(group, "", labels[current]);
                    ui::style_div(&mut group, |s| s.float(s.at.opacity, 0.5));
                } else if let Some(mut element) = ui::native_select(
                    &format!("vencord-plugin-select-{id}"),
                    &labels,
                    Some(current),
                    &raw const super::settings_ui::SELECT,
                    6000 + id,
                ) {
                    ui::push_any(&mut group, &mut element);
                }
            }
            Some("string") => {
                group = super::settings_ui::text(group, title, &description);
                if let Some(mut field) = ui::input(
                    window,
                    app,
                    &format!("vencord-{name}-{key}"),
                    value.as_str().unwrap_or_default(),
                    std::sync::Arc::new(move |text| {
                        super::settings_ui::report(
                            settings::plugin_option(name, key, json!(text)).map(|_| String::new()),
                        );
                    }),
                ) {
                    ui::push_any(&mut group, &mut field);
                }
            }
            _ => continue,
        }
        page = ui::push_div(page, group);
    }
    page
}
pub fn message_action(action: u64) {
    if action >> 62 == 3 {
        super::log("MessageLogger: user requested local deleted-message dismissal");
        menu_press(
            2,
            ui::NativeMenuTarget::Message {
                id: action & ((1u64 << 62) - 1),
                channel: 0,
            },
        );
        return;
    }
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
    }
    drop(state);
    super::settings_ui::modal(
        if history {
            "Message Edit History"
        } else {
            "Member details"
        },
        sections,
    );
}
