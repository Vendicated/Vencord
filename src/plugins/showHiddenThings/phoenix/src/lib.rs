// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub show_timeouts: bool,
    pub show_invites_paused: bool,
    pub show_mod_view: bool,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            show_timeouts: true,
            show_invites_paused: true,
            show_mod_view: true,
        }
    }
}
#[derive(Default)]
pub struct Cache {
    pub guilds: BTreeMap<String, Value>,
    pub members: BTreeMap<(String, String), Value>,
    pub channels: BTreeMap<String, Value>,
    pub emojis: BTreeMap<String, (String, Value)>,
    pub stickers: BTreeMap<String, Value>,
}
impl Cache {
    pub fn guild(&mut self, guild: &Value) {
        let Some(id) = guild["id"].as_str() else {
            return;
        };
        let data = guild.get("properties").unwrap_or(guild);
        let saved = self
            .guilds
            .entry(id.into())
            .or_insert_with(|| serde_json::json!({"id":id}));
        if let (Some(saved), Some(fields)) = (saved.as_object_mut(), data.as_object()) {
            for (key, value) in fields {
                if !matches!(key.as_str(), "members" | "channels" | "emojis" | "stickers") {
                    saved.insert(key.clone(), value.clone());
                }
            }
        }
        for member in guild["members"].as_array().into_iter().flatten() {
            self.member(id, member);
        }
        for channel in guild["channels"].as_array().into_iter().flatten() {
            if let Some(channel_id) = channel["id"].as_str() {
                let mut channel = channel.clone();
                channel["guild_id"] = id.into();
                self.channels.insert(channel_id.into(), channel);
            }
        }
        if let Some(emojis) = guild["emojis"].as_array() {
            self.emojis.retain(|_, (owner, _)| owner != id);
            for emoji in emojis {
                if let Some(e) = emoji["id"].as_str() {
                    self.emojis.insert(e.into(), (id.into(), emoji.clone()));
                }
            }
        }
        for sticker in guild["stickers"].as_array().into_iter().flatten() {
            if let Some(sticker_id) = sticker["id"].as_str() {
                let mut sticker = sticker.clone();
                sticker["guild_id"] = id.into();
                self.stickers.insert(sticker_id.into(), sticker);
            }
        }
    }
    pub fn member(&mut self, guild: &str, member: &Value) {
        if let Some(id) = member["user"]["id"].as_str().or(member["user_id"].as_str()) {
            if self.members.len() >= 50000 {
                self.members.pop_first();
            }
            let saved = self
                .members
                .entry((guild.into(), id.into()))
                .or_insert_with(|| serde_json::json!({}));
            if let (Some(saved), Some(fields)) = (saved.as_object_mut(), member.as_object()) {
                for (key, value) in fields {
                    saved.insert(key.clone(), value.clone());
                }
            }
        }
    }
    pub fn invites_paused(&self, guild: &str) -> bool {
        self.guilds.get(guild).is_some_and(|guild| {
            guild["features"]
                .as_array()
                .is_some_and(|features| features.iter().any(|f| f == "INVITES_DISABLED"))
        })
    }
    pub fn highest_role(&self, guild: &str, user: &str) -> Option<&Value> {
        let roles = self.members.get(&(guild.into(), user.into()))?["roles"].as_array()?;
        self.guilds.get(guild)?["roles"]
            .as_array()?
            .iter()
            .filter(|role| roles.contains(&role["id"]))
            .max_by_key(|role| role["position"].as_i64().unwrap_or(0))
    }
    pub fn timeout(&self, guild: &str, user: &str, unix_ms: i128) -> Option<String> {
        let until = self.members.get(&(guild.into(), user.into()))?["communication_disabled_until"]
            .as_str()?;
        let time =
            time::OffsetDateTime::parse(until, &time::format_description::well_known::Rfc3339)
                .ok()?;
        (time.unix_timestamp_nanos() / 1_000_000 > unix_ms).then(|| until.into())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn cache() -> Cache {
        let mut c = Cache::default();
        c.guild(&json!({"id":"g","features":["INVITES_DISABLED"],"roles":[
            {"id":"low","position":1,"name":"Low"},{"id":"high","position":10,"name":"High"}],
            "members":[{"user":{"id":"u"},"roles":["low","high"],"communication_disabled_until":"2030-01-01T00:00:00Z"}],
            "channels":[{"id":"c","guild_id":"g"}],"emojis":[{"id":"e","name":"emoji"}],"stickers":[{"id":"s","name":"sticker"}]}));
        c
    }
    #[test]
    fn member_metadata_uses_received_roles_without_requiring_the_members_page() {
        let c = cache();
        assert_eq!(c.highest_role("g", "u").unwrap()["name"], "High");
        assert!(c.invites_paused("g"));
        assert_eq!(c.channels["c"]["guild_id"], "g");
        assert_eq!(c.emojis["e"].0, "g");
        assert_eq!(c.stickers["s"]["name"], "sticker");
    }
    #[test]
    fn expired_or_malformed_timeouts_are_not_shown() {
        let mut c = cache();
        assert!(c.timeout("g", "u", 0).is_some());
        assert!(c.timeout("g", "u", 2_000_000_000_000).is_none());
        c.member(
            "g",
            &json!({"user":{"id":"u"},"communication_disabled_until":"bad"}),
        );
        assert!(c.timeout("g", "u", 0).is_none());
        assert!(c.highest_role("missing", "u").is_none());
    }
}
