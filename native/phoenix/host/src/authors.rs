// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use phoenix_runtime_desktop::vencord_bridge as ui;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::sync::{LazyLock, Mutex};

static AVATARS: LazyLock<Mutex<BTreeMap<String, String>>> =
    LazyLock::new(|| Mutex::new(BTreeMap::new()));
static REQUESTED: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

fn avatar_url(id: &str, user: &Value) -> String {
    let hash = user["avatar"].as_str().filter(|hash| {
        !hash.is_empty()
            && hash.len() <= 66
            && hash
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() || matches!(byte, b'a' | b'_'))
    });
    if let Some(hash) = hash {
        format!(
            "https://cdn.discordapp.com/avatars/{id}/{hash}.{}?size=80",
            if hash.starts_with("a_") { "gif" } else { "png" }
        )
    } else {
        let discriminator = user["discriminator"]
            .as_str()
            .and_then(|text| text.parse::<u64>().ok())
            .unwrap_or(0);
        let index = if discriminator > 0 {
            discriminator % 5
        } else {
            id.parse::<u64>().unwrap_or(0) >> 22u32
        };
        format!(
            "https://cdn.discordapp.com/embed/avatars/{}.png",
            if discriminator > 0 { index } else { index % 6 }
        )
    }
}
pub fn prepare(name: &str) {
    let ids = super::plugins::metadata(name)["authors"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|author| author["id"].as_str())
        .filter(|id| {
            REQUESTED
                .lock()
                .map(|mut requested| requested.insert((*id).into()))
                .unwrap_or(false)
        })
        .map(str::to_owned)
        .collect::<Vec<_>>();
    if ids.is_empty() {
        return;
    }
    std::thread::spawn(move || {
        for id in ids {
            let loaded = ui::author_profile(&id)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
                .filter(|user| user["id"].as_str() == Some(&id));
            if let Some(user) = loaded {
                if let Ok(mut avatars) = AVATARS.lock() {
                    avatars.insert(id.clone(), avatar_url(&id, &user));
                }
                ui::modal_refresh();
            } else if let Ok(mut requested) = REQUESTED.lock() {
                requested.remove(&id);
            }
        }
    });
}
pub fn render(name: &str) -> Option<ui::RawDiv> {
    let mut row = ui::h_row(0.0, false)?;
    let avatars = AVATARS.lock().ok()?;
    ui::style_div(&mut row, |s| {
        s.length(s.at.size[0], ui::gpui_px(200.0));
        s.length(s.at.size[1], ui::gpui_px(32.0));
        s.length(s.at.min_size[1], ui::gpui_px(32.0));
        s.float(s.at.flex_shrink, 0.0);
        s.set(s.at.position, 0);
    });
    for author in super::plugins::metadata(name)["authors"].as_array()? {
        let id = author["id"].as_str()?;
        let url = avatars
            .get(id)
            .cloned()
            .unwrap_or_else(|| avatar_url(id, &Value::Null));
        if let Some(mut picture) = ui::image_any(&url, 24.0, 24.0, 12.0) {
            if let Some(mut slot) = ui::v_stack(0.0) {
                ui::style_div(&mut slot, |s| {
                    s.length(s.at.size[0], ui::gpui_px(20.0));
                    s.length(s.at.size[1], ui::gpui_px(24.0));
                    s.length(s.at.min_size[1], ui::gpui_px(24.0));
                    s.float(s.at.flex_shrink, 0.0);
                    s.set(s.at.position, 0);
                });
                ui::push_any(&mut slot, &mut picture);
                row = ui::push_div(row, slot);
            }
        }
    }
    Some(row)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn original_author_ids_select_real_animated_or_default_avatars() {
        let id = "674710789138939916";
        assert_eq!(
            avatar_url(id, &serde_json::json!({"avatar":"a_deadbeef"})),
            format!("https://cdn.discordapp.com/avatars/{id}/a_deadbeef.gif?size=80")
        );
        assert_eq!(
            avatar_url(
                id,
                &serde_json::json!({"avatar":null,"discriminator":"1234"})
            ),
            "https://cdn.discordapp.com/embed/avatars/4.png"
        );
        assert!(
            avatar_url(id, &serde_json::json!({"avatar":"../../external"}))
                .contains("/embed/avatars/")
        );
    }
}
