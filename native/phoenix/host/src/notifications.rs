// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use phoenix_runtime_desktop::vencord_bridge as ui;
use serde_json::{Value, json};
use std::{
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
static LOCK: Mutex<()> = Mutex::new(());

fn path() -> std::path::PathBuf {
    super::settings::home().join("notification-history.json")
}

pub fn entries() -> Vec<Value> {
    use std::io::Read;
    let mut bytes = Vec::new();
    if let Ok(file) = std::fs::File::open(path()) {
        if file.take(1024 * 1024).read_to_end(&mut bytes).is_ok() {
            return serde_json::from_slice::<Vec<Value>>(&bytes).unwrap_or_default();
        }
    }
    Vec::new()
}

fn bounded(mut entries: Vec<Value>, record: Option<Value>, limit: usize) -> Vec<Value> {
    if let Some(record) = record {
        entries.push(record);
    }
    let extra = entries.len().saturating_sub(limit);
    entries.drain(..extra);
    entries
}

pub fn trim(clear: bool) -> Result<(), String> {
    let _guard = LOCK.lock().map_err(|_| "Notification log lock poisoned")?;
    let limit = if clear {
        0
    } else {
        super::settings::config()["notifications"]["logLimit"]
            .as_u64()
            .unwrap_or(50) as usize
    };
    store(&bounded(entries(), None, limit))
}

fn store(entries: &[Value]) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(entries).map_err(|e| e.to_string())?;
    super::preferences::replace(&path(), &bytes)
}

pub fn show(mut notice: ui::Notice) -> Option<u64> {
    let config = super::settings::config();
    if notice.duration.is_some() {
        let ms = config["notifications"]["timeoutMs"]
            .as_u64()
            .unwrap_or(5000);
        notice.duration = (ms != 0).then(|| Duration::from_millis(ms));
    }
    let id = ui::show_notice(notice.clone())?;
    if notice.no_persist {
        return Some(id);
    }
    let result = (|| {
        let _guard = LOCK.lock().map_err(|_| "Notification log lock poisoned")?;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let short = |s: &str| s.chars().take(256).collect::<String>();
        let record = json!({"time":now,"source":short(&notice.source),"title":short(&notice.title),"body":short(notice.body.as_deref().unwrap_or_default())});
        store(&bounded(
            entries(),
            Some(record),
            config["notifications"]["logLimit"].as_u64().unwrap_or(50) as usize,
        ))
    })();
    if let Err(error) = result {
        super::log(&format!("Notification history: {error}"));
    }
    Some(id)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn history_discards_oldest_and_zero_disables_recording() {
        let rows = bounded(
            vec![json!({"title":"old"}), json!({"title":"recent"})],
            Some(json!({"title":"new"})),
            2,
        );
        assert_eq!(
            rows,
            vec![json!({"title":"recent"}), json!({"title":"new"})]
        );
        assert!(bounded(rows, Some(json!({"title":"disabled"})), 0).is_empty());
    }
}
