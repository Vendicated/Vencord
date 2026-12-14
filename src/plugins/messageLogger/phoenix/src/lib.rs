// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet, VecDeque};

pub const MAX_SNAPSHOT_BYTES: usize = 32 * 1024 * 1024;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub delete_style: String,
    pub persist_logs: bool,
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
            persist_logs: true,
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
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Entry {
    pub message: Value,
    pub deleted: bool,
    pub highlight: bool,
    pub first_edit_timestamp: Value,
    pub edits: Vec<Value>,
    pub removed_attachments: Vec<Value>,
}
#[derive(Default, Serialize, Deserialize)]
pub struct Log {
    entries: BTreeMap<String, Entry>,
    order: VecDeque<String>,
    account: String,
    #[serde(skip)]
    account_pending: bool,
    #[serde(skip)]
    cleared: BTreeSet<String>,
}
#[derive(Debug, PartialEq)]
pub enum Action {
    Keep,
    Drop,
    Replace(Value),
}
impl Log {
    pub fn saved_account(&self) -> &str {
        &self.account
    }
    pub fn restore(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() > MAX_SNAPSHOT_BYTES {
            return Err("Message history file exceeds 32 MiB".into());
        }
        let value: Value = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
        if value["schemaVersion"] != 1 {
            return Err("Unsupported message history version".into());
        }
        let mut log: Self =
            serde_json::from_value(value["log"].clone()).map_err(|e| e.to_string())?;
        log.validate()?;
        // Saved account metadata is not proof of the account in the current session.
        log.account_pending = !log.account.is_empty();
        Ok(log)
    }
    fn validate(&self) -> Result<(), String> {
        if self.entries.len() > 512
            || self.order.len() != self.entries.len()
            || self.order.iter().collect::<BTreeSet<_>>().len() != self.order.len()
            || self.order.iter().any(|id| !self.entries.contains_key(id))
            || (!self.entries.is_empty() && self.account.is_empty())
            || self.entries.iter().any(|(id, entry)| {
                id.is_empty()
                    || entry.message["id"].as_str() != Some(id.as_str())
                    || entry.message["channel_id"]
                        .as_str()
                        .is_none_or(str::is_empty)
                    || entry.edits.len() > 100
            })
        {
            return Err("Invalid message history index, account or limits".into());
        }
        Ok(())
    }
    pub fn snapshot(&self) -> Result<Vec<u8>, String> {
        self.validate()?;
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Snapshot<'a> {
            schema_version: u32,
            log: &'a Log,
        }
        struct BoundedBytes(Vec<u8>);
        impl std::io::Write for BoundedBytes {
            fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
                if bytes.len() > MAX_SNAPSHOT_BYTES - self.0.len() {
                    return Err(std::io::Error::other("Message history exceeds 32 MiB"));
                }
                self.0.extend_from_slice(bytes);
                Ok(bytes.len())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }
        let mut bytes = BoundedBytes(Vec::new());
        serde_json::to_writer(
            &mut bytes,
            &Snapshot {
                schema_version: 1,
                log: self,
            },
        )
        .map_err(|e| e.to_string())?;
        Ok(bytes.0)
    }
    pub fn account(&mut self, id: &str) {
        if self.account != id {
            self.entries.clear();
            self.order.clear();
            self.cleared.clear();
            self.account = id.into();
        }
        self.account_pending = false;
    }
    pub fn get(&self, id: &str) -> Option<&Entry> {
        if self.account_pending {
            return None;
        }
        self.entries.get(id)
    }
    pub fn toggle_highlight(&mut self, id: &str) {
        if self.account_pending {
            return;
        }
        if let Some(entry) = self.entries.get_mut(id) {
            entry.highlight = !entry.highlight;
        }
    }
    pub fn channel_history(&self, channel: &str) -> Vec<String> {
        if self.account_pending {
            return Vec::new();
        }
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
        let entry = self.get(id)?.clone();
        if entry.deleted {
            self.cleared.insert(id.to_owned());
            self.entries.remove(id);
            self.order.retain(|known| known != id);
        } else if let Some(current) = self.entries.get_mut(id) {
            current.edits.clear();
            current.removed_attachments.clear();
        }
        Some(entry)
    }
    pub fn is_cleared(&self, id: &str) -> bool {
        !self.account_pending && self.cleared.contains(id)
    }
    pub fn remember(&mut self, message: Value) {
        if self.account_pending {
            return;
        }
        let Some(id) = message["id"].as_str().map(str::to_owned) else {
            return;
        };
        if self.cleared.contains(&id) {
            return;
        }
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
    pub fn restore_deleted(
        &self,
        messages: &mut Vec<Value>,
        channel: &str,
        before: Option<u64>,
        after: Option<u64>,
    ) -> bool {
        if self.account_pending
            || before
                .zip(after)
                .is_some_and(|(before, after)| before <= after)
        {
            return false;
        }
        let ids: Vec<_> = messages
            .iter()
            .filter_map(|message| message["id"].as_str()?.parse::<u64>().ok())
            .collect();
        if !messages.is_empty() && ids.is_empty() {
            return false;
        }
        let oldest = ids.iter().min().copied();
        let newest = ids.iter().max().copied();
        let mut restored = false;
        for entry in self
            .entries
            .values()
            .filter(|entry| entry.deleted && entry.message["channel_id"].as_str() == Some(channel))
        {
            let Some(id) = entry.message["id"]
                .as_str()
                .and_then(|id| id.parse::<u64>().ok())
            else {
                continue;
            };
            if before.is_some_and(|bound| id >= bound)
                || after.is_some_and(|bound| id <= bound)
                || if after.is_some() {
                    newest.is_some_and(|bound| id > bound)
                } else {
                    oldest.is_some_and(|bound| id < bound)
                }
            {
                continue;
            }
            if messages
                .iter()
                .any(|message| message["id"] == entry.message["id"])
            {
                continue;
            }
            messages.push(entry.message.clone());
            restored = true;
        }
        if restored {
            messages.sort_by_key(|message| {
                std::cmp::Reverse(
                    message["id"]
                        .as_str()
                        .and_then(|id| id.parse::<u64>().ok())
                        .unwrap_or_default(),
                )
            });
        }
        restored
    }
    pub fn clear(&mut self) {
        self.entries.clear();
        self.order.clear();
    }
    pub fn event(&mut self, event: &str, data: &Value, options: &Settings) -> Action {
        if self.account_pending {
            return Action::Keep;
        }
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
    fn persistent_history_round_trips_deleted_and_edited_messages_and_is_account_scoped() {
        let mut log = Log::default();
        log.account("me");
        log.remember(message("one", "friend"));
        log.event(
            "MESSAGE_UPDATE",
            &json!({"id":"one","content":"after","edited_timestamp":"now"}),
            &Settings::default(),
        );
        log.event("MESSAGE_DELETE", &json!({"id":"one"}), &Settings::default());
        let mut restored = Log::restore(&log.snapshot().unwrap()).unwrap();
        assert_eq!(restored.saved_account(), "me");
        restored.account("me");
        assert!(restored.get("one").unwrap().deleted);
        assert_eq!(restored.get("one").unwrap().edits.len(), 1);
        restored.account("different");
        assert!(restored.get("one").is_none());
        assert!(Log::restore(b"{}").is_err());
    }
    #[test]
    fn restored_history_waits_for_live_account_confirmation() {
        let mut log = Log::default();
        log.account("first");
        log.remember(message("200", "friend"));
        log.event("MESSAGE_DELETE", &json!({"id":"200"}), &Settings::default());
        let bytes = log.snapshot().unwrap();
        let mut restored = Log::restore(&bytes).unwrap();
        assert!(restored.get("200").is_none());
        assert!(restored.channel_history("channel").is_empty());
        assert!(!restored.restore_deleted(&mut vec![], "channel", None, None));
        assert!(restored.clear_message("200").is_none());
        restored.remember(message("300", "another account"));
        restored.account("first");
        assert!(restored.get("200").unwrap().deleted);
        assert!(restored.get("300").is_none());
        let mut other_account = Log::restore(&bytes).unwrap();
        other_account.account("second");
        assert!(other_account.get("200").is_none());
        assert!(other_account.channel_history("channel").is_empty());
    }
    #[test]
    fn malformed_snapshot_indexes_and_unscoped_history_are_rejected() {
        let mut log = Log::default();
        log.account("first");
        log.remember(message("200", "friend"));
        let original: Value = serde_json::from_slice(&log.snapshot().unwrap()).unwrap();
        for (field, value) in [
            ("order", json!(["200", "200"])),
            ("order", json!([])),
            ("order", json!(["missing"])),
            ("account", json!("")),
        ] {
            let mut snapshot = original.clone();
            snapshot["log"][field] = value;
            assert!(
                Log::restore(&serde_json::to_vec(&snapshot).unwrap()).is_err(),
                "{field}"
            );
        }
        let mut mismatched = original;
        mismatched["log"]["entries"]["200"]["message"]["id"] = json!("300");
        assert!(Log::restore(&serde_json::to_vec(&mismatched).unwrap()).is_err());
        let mut unscoped = Log::default();
        unscoped.remember(message("200", "friend"));
        assert!(unscoped.snapshot().is_err());
    }
    #[test]
    fn snapshot_serialization_rejects_oversized_history() {
        let mut log = Log::default();
        log.account("first");
        let mut large = message("200", "friend");
        large["content"] = Value::String("x".repeat(32 * 1024 * 1024));
        log.remember(large);
        assert!(log.snapshot().is_err());
    }
    #[test]
    fn forward_history_restores_only_the_requested_page_interval() {
        let mut log = Log::default();
        for id in ["100", "150", "250", "350"] {
            log.remember(message(id, "friend"));
            log.event("MESSAGE_DELETE", &json!({"id":id}), &Settings::default());
        }
        let mut fetched = vec![json!({"id":"300"}), json!({"id":"200"})];
        assert!(log.restore_deleted(&mut fetched, "channel", None, Some(100)));
        assert_eq!(
            fetched
                .iter()
                .map(|m| m["id"].as_str().unwrap())
                .collect::<Vec<_>>(),
            vec!["300", "250", "200", "150"]
        );
    }
    #[test]
    fn backward_history_respects_exclusive_bounds_channel_and_existing_rows() {
        let mut log = Log::default();
        for id in ["99", "100", "150", "200", "250", "300"] {
            log.remember(message(id, "friend"));
            log.event("MESSAGE_DELETE", &json!({"id":id}), &Settings::default());
        }
        let mut other = message("175", "friend");
        other["channel_id"] = json!("other");
        log.remember(other);
        log.event("MESSAGE_DELETE", &json!({"id":"175"}), &Settings::default());
        let existing = json!({"id":"200","content":"server fixture"});
        let mut fetched = vec![existing.clone(), json!({"id":"100"})];
        assert!(log.restore_deleted(&mut fetched, "channel", Some(300), None));
        assert_eq!(
            fetched
                .iter()
                .map(|m| m["id"].as_str().unwrap())
                .collect::<Vec<_>>(),
            vec!["250", "200", "150", "100"]
        );
        assert_eq!(fetched[1], existing);
        assert!(!log.restore_deleted(&mut fetched, "channel", Some(300), None));
        assert!(!log.restore_deleted(&mut vec![], "channel", Some(100), Some(100)));
        assert!(!log.restore_deleted(&mut vec![], "channel", Some(100), Some(200)));
    }
    #[test]
    fn locally_restored_rows_are_cache_bounded_without_truncating_server_history() {
        let mut log = Log::default();
        for id in 1..=600 {
            let id = id.to_string();
            log.remember(message(&id, "friend"));
            log.event("MESSAGE_DELETE", &json!({"id":id}), &Settings::default());
        }
        let server: Vec<_> = (1000..1100)
            .map(|id| json!({"id":id.to_string()}))
            .collect();
        let mut fetched = server.clone();
        // An after query extends up to the newest returned row; its lower bound is exclusive.
        assert!(log.restore_deleted(&mut fetched, "channel", None, Some(0)));
        assert_eq!(fetched.len(), 612);
        for original in &server {
            assert!(fetched.contains(original));
        }
        let mut empty = vec![];
        assert!(log.restore_deleted(&mut empty, "channel", Some(601), Some(599)));
        assert_eq!(empty.len(), 1);
        assert_eq!(empty[0]["id"], "600");
    }
    #[test]
    fn background_deleted_messages_survive_a_later_history_fetch() {
        let mut log = Log::default();
        let mut received = message("200", "friend");
        received["channel_id"] = json!("channel");
        log.event("MESSAGE_CREATE", &received, &Settings::default());
        assert_eq!(
            log.event("MESSAGE_DELETE", &json!({"id":"200"}), &Settings::default()),
            Action::Drop
        );
        let mut fetched = vec![json!({"id":"300"}), json!({"id":"100"})];
        assert!(log.restore_deleted(&mut fetched, "channel", None, None));
        assert_eq!(
            fetched
                .iter()
                .map(|message| message["id"].as_str().unwrap())
                .collect::<Vec<_>>(),
            vec!["300", "200", "100"]
        );
        assert!(!log.restore_deleted(&mut fetched, "channel", None, None));
        assert!(!log.restore_deleted(&mut vec![], "other", None, None));
        assert!(!log.restore_deleted(&mut vec![], "channel", Some(150), None));
        assert!(!log.restore_deleted(&mut vec![], "channel", None, Some(250)));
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
    fn clearing_deleted_message_hides_its_stale_render_copy_until_local_deletion_finishes() {
        let mut log = Log::default();
        log.account("first");
        log.remember(message("one", "friend"));
        log.event("MESSAGE_DELETE", &json!({"id":"one"}), &Settings::default());
        assert!(log.clear_message("one").unwrap().deleted);
        assert!(log.is_cleared("one"));
        log.remember(message("one", "friend"));
        assert!(log.get("one").is_none());
        assert!(
            !Log::restore(&log.snapshot().unwrap())
                .unwrap()
                .is_cleared("one")
        );
        log.account("second");
        assert!(!log.is_cleared("one"));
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
