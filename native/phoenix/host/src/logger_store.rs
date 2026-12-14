// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use vencord_phoenix_message_logger::{Log, MAX_SNAPSHOT_BYTES};

static STARTED: AtomicBool = AtomicBool::new(false);
static DIRTY: AtomicBool = AtomicBool::new(false);
static STORE: OnceLock<Store> = OnceLock::new();

struct Store {
    file: PathBuf,
    lock: Mutex<()>,
}
impl Store {
    fn new(home: &Path) -> Self {
        Self {
            file: home.join("message-logger.json"),
            lock: Mutex::new(()),
        }
    }
    fn load(&self) -> Result<Option<Log>, String> {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let file = match std::fs::File::open(&self.file) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.to_string()),
        };
        let mut bytes = Vec::new();
        file.take(MAX_SNAPSHOT_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        Log::restore(&bytes).map(Some)
    }
    fn update(
        &self,
        enabled: impl FnOnce() -> bool,
        snapshot: impl FnOnce() -> Result<Vec<u8>, String>,
    ) -> Result<(), String> {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        if !enabled() {
            return self.remove_saved();
        }
        let bytes = snapshot()?;
        if bytes.len() > MAX_SNAPSHOT_BYTES {
            return Err("history exceeds 32 MiB".into());
        }
        let tmp = self.file.with_extension("tmp");
        let result = (|| -> std::io::Result<()> {
            let mut file = std::fs::File::create(&tmp)?;
            file.write_all(&bytes)?;
            file.sync_all()?;
            drop(file);
            use std::os::windows::ffi::OsStrExt;
            use windows_sys::Win32::Storage::FileSystem::{
                MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MoveFileExW,
            };
            let wide = |p: &Path| {
                p.as_os_str()
                    .encode_wide()
                    .chain(Some(0))
                    .collect::<Vec<_>>()
            };
            // Replace only after the complete temporary snapshot has been flushed.
            if unsafe {
                MoveFileExW(
                    wide(&tmp).as_ptr(),
                    wide(&self.file).as_ptr(),
                    MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
                )
            } == 0
            {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        })();
        if result.is_err() {
            if let Err(error) = std::fs::remove_file(&tmp) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    return Err(format!(
                        "{}; temporary snapshot cleanup failed: {error}",
                        result.unwrap_err()
                    ));
                }
            }
        }
        result.map_err(|e| e.to_string())
    }
    fn remove_saved(&self) -> Result<(), String> {
        let mut errors = Vec::new();
        for file in [&self.file, &self.file.with_extension("tmp")] {
            if let Err(error) = std::fs::remove_file(file) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    errors.push(format!("{}: {error}", file.display()));
                }
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors.join("; "))
        }
    }
}
fn store() -> &'static Store {
    STORE.get_or_init(|| Store::new(&super::settings::home()))
}
fn persistence_enabled(config: &serde_json::Value) -> bool {
    config["plugins"]["MessageLogger"]["persistLogs"]
        .as_bool()
        .unwrap_or(true)
}
fn enabled() -> bool {
    persistence_enabled(&super::settings::config())
}
pub fn dirty() {
    DIRTY.store(true, Ordering::Release);
}
pub fn preference_changed() {
    if enabled() {
        dirty();
    } else if let Err(error) = store().update(|| false, || unreachable!("disabled persistence")) {
        super::log(&format!(
            "MessageLogger: could not remove saved log: {error}"
        ));
    }
}
pub fn flush() {
    if !STARTED.load(Ordering::Acquire) {
        return;
    }
    if let Err(error) = store().update(enabled, super::plugins::snapshot_log) {
        super::log(&format!(
            "MessageLogger: saving history before shutdown failed: {error}"
        ));
    }
}

pub fn start() {
    if STARTED.swap(true, Ordering::AcqRel) {
        return;
    }
    if enabled() {
        match store().load() {
            Ok(Some(log)) => super::plugins::restore_log(log),
            Ok(None) => {}
            Err(error) => super::log(&format!("MessageLogger: saved log not loaded: {error}")),
        }
    } else {
        preference_changed();
    }
    std::thread::spawn(|| {
        loop {
            std::thread::sleep(Duration::from_millis(250));
            if !DIRTY.swap(false, Ordering::AcqRel) {
                continue;
            }
            if let Err(error) = store().update(enabled, super::plugins::snapshot_log) {
                super::log(&format!("MessageLogger: saving history failed: {error}"));
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::{Arc, atomic::AtomicU64, mpsc};
    use vencord_phoenix_message_logger::{Action, Settings};

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let root = std::env::temp_dir().join(format!(
                "vencord-logger-test-{}-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir(&root).unwrap();
            Self(root)
        }
        fn store(&self) -> Store {
            Store::new(&self.0)
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).unwrap();
        }
    }
    fn history(content: &str) -> Log {
        let mut log = Log::default();
        log.account("fixture-account");
        log.remember(
            json!({"id":"200","channel_id":"fixture-channel","content":content,
            "author":{"id":"fixture-author","bot":false},"attachments":[]}),
        );
        assert_eq!(
            log.event("MESSAGE_DELETE", &json!({"id":"200"}), &Settings::default()),
            Action::Drop
        );
        log
    }
    #[test]
    fn absent_persistence_preference_defaults_on_and_explicit_false_disables_it() {
        assert!(persistence_enabled(&json!({})));
        assert!(
            serde_json::from_value::<Settings>(json!({}))
                .unwrap()
                .persist_logs
        );
        assert!(!persistence_enabled(
            &json!({"plugins":{"MessageLogger":{"persistLogs":false}}})
        ));
        assert!(
            !serde_json::from_value::<Settings>(json!({"persistLogs":false}))
                .unwrap()
                .persist_logs
        );
    }
    #[test]
    fn disabling_removes_saved_and_temp_files_synchronously_but_keeps_live_entries() {
        let fixture = Fixture::new();
        let store = fixture.store();
        let log = history("synthetic live entry");
        store.update(|| true, || log.snapshot()).unwrap();
        std::fs::write(store.file.with_extension("tmp"), b"interrupted save").unwrap();
        store
            .update(
                || false,
                || panic!("disabled persistence must not snapshot memory"),
            )
            .unwrap();
        assert!(!store.file.exists());
        assert!(!store.file.with_extension("tmp").exists());
        assert!(log.get("200").unwrap().deleted);
        assert!(Log::default().get("200").is_none());
        assert!(store.load().unwrap().is_none());
        store.update(|| true, || log.snapshot()).unwrap();
        let mut restarted = store.load().unwrap().unwrap();
        assert!(restarted.get("200").is_none());
        restarted.account("fixture-account");
        assert_eq!(
            restarted.get("200").unwrap().message["content"],
            "synthetic live entry"
        );
    }
    #[test]
    fn disable_serializes_with_in_flight_save_and_later_saves_cannot_recreate_files() {
        let fixture = Fixture::new();
        let store = Arc::new(fixture.store());
        let enabled = Arc::new(AtomicBool::new(true));
        let (saving, entered) = mpsc::channel();
        let (release, proceed) = mpsc::channel();
        let writer_store = store.clone();
        let writer_enabled = enabled.clone();
        let writer = std::thread::spawn(move || {
            writer_store.update(
                || writer_enabled.load(Ordering::Acquire),
                || {
                    saving.send(()).unwrap();
                    proceed.recv().unwrap();
                    history("in-flight fixture").snapshot()
                },
            )
        });
        entered.recv_timeout(Duration::from_secs(5)).unwrap();
        enabled.store(false, Ordering::Release);
        let deleting_store = store.clone();
        let deleting_enabled = enabled.clone();
        let disable = std::thread::spawn(move || {
            deleting_store.update(
                || deleting_enabled.load(Ordering::Acquire),
                || panic!("disabled snapshot"),
            )
        });
        release.send(()).unwrap();
        writer.join().unwrap().unwrap();
        disable.join().unwrap().unwrap();
        assert!(!store.file.exists());
        assert!(!store.file.with_extension("tmp").exists());
        store
            .update(
                || enabled.load(Ordering::Acquire),
                || panic!("late snapshot"),
            )
            .unwrap();
        assert!(!store.file.exists());
        assert!(!store.file.with_extension("tmp").exists());
    }
    #[test]
    fn failed_atomic_replace_removes_temp_file() {
        let fixture = Fixture::new();
        let store = fixture.store();
        std::fs::create_dir(&store.file).unwrap();
        assert!(
            store
                .update(|| true, || history("fixture").snapshot())
                .is_err()
        );
        assert!(!store.file.with_extension("tmp").exists());
    }
    #[test]
    fn temporary_file_deletion_errors_are_reported() {
        let fixture = Fixture::new();
        let store = fixture.store();
        store
            .update(|| true, || history("fixture").snapshot())
            .unwrap();
        std::fs::create_dir(store.file.with_extension("tmp")).unwrap();
        assert!(
            store
                .update(|| false, || panic!("disabled snapshot"))
                .is_err()
        );
        assert!(!store.file.exists());
    }
    #[test]
    fn failed_main_file_deletion_still_removes_temporary_file() {
        let fixture = Fixture::new();
        let store = fixture.store();
        std::fs::create_dir(&store.file).unwrap();
        std::fs::write(store.file.with_extension("tmp"), b"fixture").unwrap();
        assert!(
            store
                .update(|| false, || panic!("disabled snapshot"))
                .is_err()
        );
        assert!(!store.file.with_extension("tmp").exists());
    }
    #[test]
    fn oversized_or_corrupt_files_do_not_load_and_rejected_saves_preserve_the_last_snapshot() {
        let fixture = Fixture::new();
        let store = fixture.store();
        store
            .update(|| true, || history("last good fixture").snapshot())
            .unwrap();
        let good = std::fs::read(&store.file).unwrap();
        assert!(
            store
                .update(|| true, || Ok(vec![0; MAX_SNAPSHOT_BYTES + 1]))
                .is_err()
        );
        assert_eq!(std::fs::read(&store.file).unwrap(), good);
        assert!(!store.file.with_extension("tmp").exists());
        std::fs::write(&store.file, b"{broken").unwrap();
        assert!(store.load().is_err());
        std::fs::File::create(&store.file)
            .unwrap()
            .set_len(MAX_SNAPSHOT_BYTES as u64 + 1)
            .unwrap();
        assert!(store.load().is_err());
    }
    #[test]
    fn concurrent_readers_see_only_complete_snapshots_during_replacement() {
        let fixture = Fixture::new();
        let store = fixture.store();
        store.update(|| true, || history("old").snapshot()).unwrap();
        let bytes = Arc::new(history(&"new".repeat(4096)).snapshot().unwrap());
        let old = std::fs::read(&store.file).unwrap();
        let path = store.file.clone();
        let running = Arc::new(AtomicBool::new(true));
        let reader_running = running.clone();
        let new = bytes.clone();
        let reader = std::thread::spawn(move || {
            let mut reads = 0;
            while reader_running.load(Ordering::Acquire) || reads == 0 {
                let observed = std::fs::read(&path).unwrap();
                assert!(observed == old || observed == *new);
                assert!(Log::restore(&observed).is_ok());
                reads += 1;
            }
            reads
        });
        for _ in 0..20 {
            // Windows can deny replacement while a reader owns a non-shareable handle.
            // Either outcome must leave a complete snapshot and no temporary file.
            let _ = store.update(|| true, || Ok((*bytes).clone()));
            assert!(!store.file.with_extension("tmp").exists());
        }
        running.store(false, Ordering::Release);
        assert!(reader.join().unwrap() > 0);
        store.update(|| true, || Ok((*bytes).clone())).unwrap();
        assert_eq!(std::fs::read(&store.file).unwrap(), *bytes);
        assert!(!store.file.with_extension("tmp").exists());
    }
}
