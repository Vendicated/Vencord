// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, VecDeque};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub delete_style: String,
    pub log_deletes: bool,
    pub collapse_deleted: bool,
    pub log_edits: bool,
    pub log_deleted_attachments: bool,
    pub inline_edits: bool,
    pub ignore_bots: bool,
    pub ignore_self: bool,
    pub ignore_users: String,
    pub ignore_channels: String,
    pub ignore_guilds: String,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            delete_style: "text".into(),
            log_deletes: true,
            collapse_deleted: false,
            log_edits: true,
            log_deleted_attachments: true,
            inline_edits: true,
            ignore_bots: true,
            ignore_self: false,
            ignore_users: String::new(),
            ignore_channels: String::new(),
            ignore_guilds: String::new(),
        }
    }
}
#[derive(Clone, Debug)]
pub struct Entry {
    pub message: Value,
    pub deleted: bool,
    pub highlight: bool,
    pub first_edit_timestamp: Value,
    pub edits: Vec<Value>,
    pub removed_attachments: Vec<Value>,
}
#[derive(Default)]
pub struct Log {
    entries: BTreeMap<String, Entry>,
    order: VecDeque<String>,
    account: String,
}
#[derive(Debug, PartialEq)]
pub enum Action {
    Keep,
    Drop,
    Replace(Value),
}
impl Log {
    pub fn account(&mut self, id: &str) {
        if self.account != id {
            self.entries.clear();
            self.order.clear();
            self.account = id.into();
        }
    }
    pub fn get(&self, id: &str) -> Option<&Entry> {
        self.entries.get(id)
    }
    pub fn toggle_highlight(&mut self, id: &str) {
        if let Some(entry) = self.entries.get_mut(id) {
            entry.highlight = !entry.highlight;
        }
    }
    pub fn channel_history(&self, channel: &str) -> Vec<String> {
        self.order
            .iter()
            .filter(|id| {
                self.entries.get(*id).is_some_and(|entry| {
                    entry.message["channel_id"].as_str() == Some(channel)
                        && (entry.deleted
                            || !entry.edits.is_empty()
                            || !entry.removed_attachments.is_empty())
                })
            })
            .cloned()
            .collect()
    }
    pub fn clear_message(&mut self, id: &str) -> Option<Entry> {
        let entry = self.entries.get(id)?.clone();
        if entry.deleted {
            self.entries.remove(id);
            self.order.retain(|known| known != id);
        } else if let Some(current) = self.entries.get_mut(id) {
            current.edits.clear();
            current.removed_attachments.clear();
        }
        Some(entry)
    }
    pub fn remember(&mut self, message: Value) {
        let Some(id) = message["id"].as_str().map(str::to_owned) else {
            return;
        };
        if !self.entries.contains_key(&id) {
            if self.order.len() >= 512 {
                if let Some(old) = self.order.pop_front() {
                    self.entries.remove(&old);
                }
            }
            self.order.push_back(id.clone());
            self.entries.insert(
                id,
                Entry {
                    first_edit_timestamp: message
                        .get("edited_timestamp")
                        .filter(|value| !value.is_null())
                        .or_else(|| message.get("timestamp"))
                        .cloned()
                        .unwrap_or(Value::Null),
                    message,
                    deleted: false,
                    highlight: true,
                    edits: Vec::new(),
                    removed_attachments: Vec::new(),
                },
            );
        }
    }
    pub fn clear(&mut self) {
        self.entries.clear();
        self.order.clear();
    }
    pub fn event(&mut self, event: &str, data: &Value, options: &Settings) -> Action {
        if event == "MESSAGE_CREATE" {
            self.remember(data.clone());
            return Action::Keep;
        }
        if event == "MESSAGE_UPDATE" {
            let Some(entry) = data["id"].as_str().and_then(|id| self.entries.get_mut(id)) else {
                return Action::Keep;
            };
            let ignored = ignored(&entry.message, options, &self.account)
                || data["flags"].as_u64().unwrap_or(0) & 64 != 0;
            if !ignored && options.log_edits {
                if let Some(text) = data["content"].as_str() {
                    if data["edited_timestamp"].as_str().is_some()
                        && entry.message["content"]
                            .as_str()
                            .is_some_and(|old| old != text)
                    {
                        if entry.edits.len() >= 100 {
                            entry.edits.remove(0);
                        }
                        entry.edits.push(json!({"content":entry.message["content"], "timestamp":data["edited_timestamp"]}));
                    }
                }
            }
            if !ignored && options.log_deleted_attachments {
                if let (Some(old), Some(new)) = (
                    entry.message["attachments"].as_array(),
                    data["attachments"].as_array(),
                ) {
                    for attachment in old {
                        if !new.iter().any(|item| item["id"] == attachment["id"])
                            && !entry
                                .removed_attachments
                                .iter()
                                .any(|item| item["id"] == attachment["id"])
                        {
                            entry.removed_attachments.push(attachment.clone());
                        }
                    }
                }
            }
            if let (Some(message), Some(fields)) = (entry.message.as_object_mut(), data.as_object())
            {
                for (key, value) in fields {
                    message.insert(key.clone(), value.clone());
                }
            }
            if !ignored
                && options.log_deleted_attachments
                && data.get("attachments").is_some()
                && !entry.removed_attachments.is_empty()
            {
                let mut shown = data.clone();
                let mut attachments = entry.message["attachments"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default();
                for attachment in &entry.removed_attachments {
                    if !attachments
                        .iter()
                        .any(|item| item["id"] == attachment["id"])
                    {
                        attachments.push(attachment.clone());
                    }
                }
                shown["attachments"] = Value::Array(attachments);
                return Action::Replace(shown);
            }
            return Action::Keep;
        }
        if !matches!(event, "MESSAGE_DELETE" | "MESSAGE_DELETE_BULK") || !options.log_deletes {
            return Action::Keep;
        }
        let bulk = event == "MESSAGE_DELETE_BULK";
        let ids: Vec<_> = if bulk {
            data["ids"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect()
        } else {
            data["id"].as_str().into_iter().collect()
        };
        let mut allowed = Vec::new();
        for id in &ids {
            let keep = self.entries.get_mut(*id).is_some_and(|entry| {
                if ignored(&entry.message, options, &self.account)
                    || entry.message["flags"].as_u64().unwrap_or(0) & 64 != 0
                {
                    return false;
                }
                entry.deleted = true;
                true
            });
            if !keep {
                allowed.push(Value::String((*id).into()));
            }
        }
        if allowed.len() == ids.len() {
            Action::Keep
        } else if allowed.is_empty() {
            Action::Drop
        } else {
            let mut result = data.clone();
            result["ids"] = Value::Array(allowed);
            Action::Replace(result)
        }
    }
}
fn ignored(message: &Value, options: &Settings, account: &str) -> bool {
    fn listed(list: &str, value: Option<&str>) -> bool {
        value.is_some_and(|value| !value.is_empty() && list.split(',').any(|id| id.trim() == value))
    }
    (options.ignore_bots && message["author"]["bot"].as_bool() == Some(true))
        || (options.ignore_self && message["author"]["id"].as_str() == Some(account))
        || listed(&options.ignore_users, message["author"]["id"].as_str())
        || listed(&options.ignore_channels, message["channel_id"].as_str())
        || listed(&options.ignore_channels, message["parent_id"].as_str())
        || listed(&options.ignore_guilds, message["guild_id"].as_str())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn message(id: &str, author: &str) -> Value {
        json!({"id":id, "channel_id":"channel", "guild_id":"guild", "content":"before",
            "author":{"id":author,"bot":false}, "attachments":[{"id":"file","filename":"one.txt"}]})
    }
    #[test]
    fn history_keeps_the_initial_state_timestamp_and_clear_removes_only_local_history() {
        let mut log = Log::default();
        let mut original = message("one", "friend");
        original["timestamp"] = json!("2026-12-13T01:00:00Z");
        log.remember(original.clone());
        log.event("MESSAGE_UPDATE", &json!({"id":"one","content":"after","edited_timestamp":"2026-12-13T01:01:00Z","attachments":[]}), &Settings::default());
        let entry = log.get("one").unwrap();
        assert_eq!(entry.first_edit_timestamp, original["timestamp"]);
        assert_eq!(entry.edits[0]["timestamp"], "2026-12-13T01:01:00Z");
        assert_eq!(log.channel_history("channel"), vec!["one"]);
        let cleared = log.clear_message("one").unwrap();
        assert!(!cleared.deleted);
        assert_eq!(cleared.message["content"], "after");
        assert!(log.channel_history("channel").is_empty());
        log.event("MESSAGE_DELETE", &json!({"id":"one"}), &Settings::default());
        assert!(log.clear_message("one").unwrap().deleted);
        assert!(log.get("one").is_none());
    }
    #[test]
    fn embed_only_updates_and_ephemeral_edits_do_not_create_history() {
        let mut log = Log::default();
        log.remember(message("one", "friend"));
        log.event(
            "MESSAGE_UPDATE",
            &json!({"id":"one","content":"changed without edit timestamp"}),
            &Settings::default(),
        );
        assert!(log.get("one").unwrap().edits.is_empty());
        log.event(
            "MESSAGE_UPDATE",
            &json!({"id":"one","content":"ephemeral","flags":64,"edited_timestamp":"now"}),
            &Settings::default(),
        );
        assert!(log.get("one").unwrap().edits.is_empty());
    }
    #[test]
    fn edits_keep_original_text_and_removed_attachments_without_erasing_partial_fields() {
        let mut log = Log::default();
        log.remember(message("one", "friend"));
        log.event(
            "MESSAGE_UPDATE",
            &json!({"id":"one","content":"after","edited_timestamp":"now","attachments":[]}),
            &Settings::default(),
        );
        let entry = log.get("one").unwrap();
        assert_eq!(entry.edits[0]["content"], "before");
        assert_eq!(entry.message["author"]["id"], "friend");
        assert_eq!(entry.message["content"], "after");
        assert_eq!(entry.removed_attachments[0]["id"], "file");
        log.event(
            "MESSAGE_UPDATE",
            &json!({"id":"one","flags":4}),
            &Settings::default(),
        );
        assert_eq!(log.get("one").unwrap().edits.len(), 1);
    }
    #[test]
    fn bulk_delete_retains_logged_rows_and_allows_ignored_or_unknown_deletes() {
        let mut log = Log::default();
        log.remember(message("keep", "friend"));
        log.remember(message("ignore", "ignored"));
        let options = Settings {
            ignore_users: "ignored".into(),
            ..Default::default()
        };
        assert_eq!(
            log.event(
                "MESSAGE_DELETE_BULK",
                &json!({"channel_id":"channel","ids":["keep","ignore","unknown"]}),
                &options
            ),
            Action::Replace(json!({"channel_id":"channel","ids":["ignore","unknown"]}))
        );
        assert!(log.get("keep").unwrap().deleted);
        assert!(!log.get("ignore").unwrap().deleted);
    }
    #[test]
    fn ephemeral_messages_and_disabled_or_ignored_logging_are_not_retained() {
        let mut log = Log::default();
        log.account("me");
        let mut ephemeral = message("ephemeral", "friend");
        ephemeral["flags"] = json!(64);
        log.remember(ephemeral);
        log.remember(message("mine", "me"));
        let options = Settings {
            ignore_self: true,
            ..Default::default()
        };
        assert_eq!(
            log.event("MESSAGE_DELETE", &json!({"id":"mine"}), &options),
            Action::Keep
        );
        assert_eq!(
            log.event("MESSAGE_DELETE", &json!({"id":"ephemeral"}), &options),
            Action::Keep
        );
        assert_eq!(
            log.event("MESSAGE_DELETE", &json!({"id":"missing"}), &options),
            Action::Keep
        );
    }
    #[test]
    fn account_switch_clears_history_and_the_cache_is_bounded() {
        let mut log = Log::default();
        log.account("first");
        for i in 0..600 {
            log.remember(message(&i.to_string(), "friend"));
        }
        assert_eq!(log.entries.len(), 512);
        assert!(log.get("0").is_none());
        log.account("second");
        assert!(log.entries.is_empty());
    }
}
