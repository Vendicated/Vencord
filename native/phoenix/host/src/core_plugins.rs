// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use phoenix_runtime_desktop::vencord_bridge as ui;
use serde_json::Value;
use std::sync::{
    LazyLock, Mutex, OnceLock,
    atomic::{AtomicBool, Ordering},
};
use std::time::{Duration, Instant};

static TRACKING_OPTIONS: OnceLock<Value> = OnceLock::new();
pub fn prepare() {
    let _ = TRACKING_OPTIONS.set(super::settings::config()["plugins"]["NoTrack"].clone());
}
pub fn tracking_options() -> &'static Value {
    TRACKING_OPTIONS.get().expect("NoTrack startup settings")
}

pub fn badge_event(event: &Value) -> bool {
    match event["type"].as_str() {
        Some("launch_game" | "running_game_heartbeat") => true,
        Some("media_session_joined" | "video_stream_started" | "video_stream_ended") => {
            event["properties"]["context"] == "stream"
                && event["properties"]["participant_type"] != "receiver"
        }
        _ => false,
    }
}

pub fn filter_tracking(
    method: &str,
    url: &str,
    body: &[u8],
    options: &Value,
) -> Option<ui::NativeRequest> {
    let url = url::Url::parse(url).ok()?;
    let host = url.host_str()?;
    if host == "sentry.io" || host.ends_with(".sentry.io") {
        return Some(ui::NativeRequest::Respond {
            status: 200,
            body: b"{}".to_vec(),
        });
    }
    if !method.eq_ignore_ascii_case("POST")
        || !(host == "discord.com"
            || host.ends_with(".discord.com")
            || host == "discordapp.com"
            || host.ends_with(".discordapp.com"))
    {
        return None;
    }
    let path = url.path();
    let endpoint = path
        .strip_prefix("/api/")
        .and_then(|path| path.split_once('/').map(|(_, endpoint)| endpoint))
        .unwrap_or(path.trim_start_matches('/'));
    if matches!(endpoint, "metrics" | "metrics/v2") {
        return Some(ui::NativeRequest::Respond {
            status: 204,
            body: vec![],
        });
    }
    if endpoint != "science" || options["disableAnalytics"] == false {
        return None;
    }
    let blocked = || ui::NativeRequest::Respond {
        status: 204,
        body: vec![],
    };
    if options["allowBadgeTracking"] == false {
        return Some(blocked());
    }
    let Ok(mut payload) = serde_json::from_slice::<Value>(body) else {
        return Some(blocked());
    };
    let Some(events) = payload["events"].as_array_mut() else {
        return Some(blocked());
    };
    let count = events.len();
    events.retain(badge_event);
    if events.is_empty() {
        Some(blocked())
    } else if events.len() == count {
        None
    } else {
        Some(ui::NativeRequest::Replace(
            serde_json::to_vec(&payload).ok()?,
        ))
    }
}

#[derive(Default)]
struct Recovery {
    last: Option<Instant>,
    disabled: std::collections::HashSet<String>,
}
impl Recovery {
    fn attempt(&mut self, context: &str, now: Instant) -> bool {
        if self
            .last
            .is_some_and(|last| now.saturating_duration_since(last) < Duration::from_secs(1))
        {
            self.disabled.insert(context.into());
            false
        } else {
            self.last = Some(now);
            true
        }
    }
}
static RECOVERY: LazyLock<Mutex<Recovery>> = LazyLock::new(|| Mutex::new(Recovery::default()));
pub fn rendering_enabled(context: &str) -> bool {
    RECOVERY
        .lock()
        .map(|recovery| !recovery.disabled.contains(context))
        .unwrap_or(false)
}
static RECOVERING: AtomicBool = AtomicBool::new(false);
pub fn render_fault(context: &str) {
    if RECOVERING.swap(true, Ordering::AcqRel) {
        return;
    }
    let context = context.to_owned();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1));
        recover(&context);
        RECOVERING.store(false, Ordering::Release);
    });
}
fn recover(context: &str) {
    super::log(&format!("CrashHandler: recovered a panic in {context}"));
    if !super::plugins::enabled("CrashHandler") {
        return;
    }
    let attempt = RECOVERY
        .lock()
        .map(|mut recovery| recovery.attempt(context, Instant::now()))
        .unwrap_or(false);
    let prevent =
        super::settings::config()["plugins"]["CrashHandler"]["attemptToPreventCrashes"] != false;
    let mut notice = ui::Notice::plain(
        "CrashHandler",
        "Discord has crashed!",
        Some(if !attempt {
            "Awn :( Discord has crashed two times rapidly, not attempting to recover."
        } else if prevent {
            "Attempting to recover..."
        } else {
            "A plugin renderer failed. Check the native log for details."
        }),
    );
    notice.accent = Some(0xffeed202);
    notice.no_persist = true;
    super::notifications::show(notice);
    if attempt && prevent {
        ui::dismiss_modal();
        ui::redraw_messages();
        ui::refresh();
    }
}

fn support_build_notice(repository: &str) -> &'static str {
    if repository == "Vendicated/Vencord" {
        ""
    } else {
        "\n⚠️ Unofficial native fork; contact the fork maintainer for support."
    }
}

pub fn debug_info() -> String {
    let version = super::updater::installed_revision().unwrap_or_else(|| "unknown".into());
    let plugins = super::plugins::CATALOG
        .iter()
        .filter(|plugin| !plugin.required() && super::plugins::enabled(plugin.name))
        .map(|plugin| plugin.name)
        .collect::<Vec<_>>()
        .join(", ");
    let client = std::env::current_exe()
        .ok()
        .and_then(|path| {
            path.parent()?
                .file_name()?
                .to_str()?
                .strip_prefix("phoenix-")
                .map(str::to_owned)
        })
        .unwrap_or_else(|| "unknown".into());
    let notice = support_build_notice(super::settings_ui::remote());
    format!(
        ">>> **Vencord**: Phoenix beta • {version}\n**Client**: Discord Phoenix {client}\n**Platform**: Windows x64\n**Enabled Plugins**: {plugins}{notice}"
    )
}
pub fn plugin_list() -> String {
    let plugins = super::plugins::CATALOG
        .iter()
        .filter(|plugin| !plugin.required() && super::plugins::enabled(plugin.name))
        .map(|plugin| plugin.name)
        .collect::<Vec<_>>();
    format!(
        "**Enabled Plugins ({}):**\n```\n{}\n```",
        plugins.len(),
        plugins.join(", ")
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn analytics_keeps_only_original_badge_events_and_preserves_batch_metadata() {
        let body = json!({"token":"fixture","events":[
            {"type":"launch_game"}, {"type":"running_game_heartbeat"},
            {"type":"video_stream_started","properties":{"context":"stream","participant_type":"sender"}},
            {"type":"video_stream_started","properties":{"context":"stream","participant_type":"receiver"}},
            {"type":"video_stream_started","properties":{"context":"voice"}}, {"type":"settings_viewed"}
        ]});
        let Some(ui::NativeRequest::Replace(filtered)) = filter_tracking(
            "POST",
            "https://discord.com/api/v9/science",
            &serde_json::to_vec(&body).unwrap(),
            &json!({}),
        ) else {
            panic!("expected a filtered batch")
        };
        let filtered: Value = serde_json::from_slice(&filtered).unwrap();
        assert_eq!(filtered["token"], "fixture");
        assert_eq!(filtered["events"].as_array().unwrap().len(), 3);
    }
    #[test]
    fn analytics_opt_out_and_metrics_follow_original_independent_settings() {
        let off = json!({"disableAnalytics":false});
        assert!(
            filter_tracking("POST", "https://discord.com/api/v9/science", b"{}", &off).is_none()
        );
        assert!(matches!(
            filter_tracking("POST", "https://discord.com/api/v9/metrics/v2", b"{}", &off),
            Some(ui::NativeRequest::Respond { status: 204, .. })
        ));
        assert!(
            filter_tracking(
                "POST",
                "https://example.org/api/v9/science",
                b"{}",
                &json!({})
            )
            .is_none()
        );
        assert!(
            filter_tracking(
                "POST",
                "https://discord.com/api/v9/channels/1/messages",
                b"{}",
                &json!({})
            )
            .is_none()
        );
        assert!(matches!(
            filter_tracking(
                "POST",
                "https://discord.com/api/v9/science",
                b"not json",
                &json!({})
            ),
            Some(ui::NativeRequest::Respond { status: 204, .. })
        ));
    }
    #[test]
    fn crash_recovery_suppresses_a_repeating_renderer_without_disabling_other_renderers() {
        let mut recovery = Recovery::default();
        let now = Instant::now();
        assert!(recovery.attempt("message", now));
        assert!(!recovery.attempt("message", now + Duration::from_millis(1)));
        assert!(recovery.disabled.contains("message"));
        assert!(!recovery.disabled.contains("settings"));
        assert!(recovery.attempt("settings", now + Duration::from_secs(2)));
    }
    #[test]
    fn unofficial_support_notice_stays_on_forks_and_not_official_builds() {
        assert_eq!(support_build_notice("Vendicated/Vencord"), "");
        assert!(support_build_notice("example/Vencord-Phoenix").contains("Unofficial native fork"));
    }
}
