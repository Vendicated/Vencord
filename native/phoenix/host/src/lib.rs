// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::{
    ffi::{CStr, c_char, c_void},
    fs::OpenOptions,
    io::Write,
    path::PathBuf,
};

mod artwork;
mod authors;
mod backup;
mod banner;
mod cloud;
mod cloud_ui;
mod core_plugins;
mod dialog_scroll;
mod dialogs;
mod logger_store;
mod notifications;
mod plugins;
mod preferences;
mod settings;
mod settings_ui;
#[cfg(test)]
static TEST_HOME: std::sync::Mutex<()> = std::sync::Mutex::new(());
mod updater;
mod window_icons;
static INITIALIZED: std::sync::OnceLock<u32> = std::sync::OnceLock::new();
static ACCESS_SCREEN_OVERRIDE: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

#[unsafe(no_mangle)]
pub extern "system" fn phoenix_request_access_screen_override(enabled: u32) -> u32 {
    if enabled > 1 {
        return 2;
    }
    ACCESS_SCREEN_OVERRIDE.store(enabled == 1, std::sync::atomic::Ordering::Release);
    0
}

struct HostLogger;
static LOGGER: HostLogger = HostLogger;
impl log::Log for HostLogger {
    fn enabled(&self, metadata: &log::Metadata<'_>) -> bool {
        metadata.level() <= log::Level::Info
    }
    fn log(&self, record: &log::Record<'_>) {
        if self.enabled(record.metadata()) {
            log(&format!("settings bridge: {}", record.args()));
        }
    }
    fn flush(&self) {}
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn DisableThreadLibraryCalls(module: *mut c_void) -> i32;
    fn CreateThread(
        attributes: *mut c_void,
        stack_size: usize,
        start: unsafe extern "system" fn(*mut c_void) -> u32,
        parameter: *mut c_void,
        flags: u32,
        id: *mut u32,
    ) -> *mut c_void;
    fn CloseHandle(handle: *mut c_void) -> i32;
    fn GetModuleFileNameW(module: *mut c_void, buffer: *mut u16, size: u32) -> u32;
    fn LoadLibraryW(path: *const u16) -> *mut c_void;
    fn GetProcAddress(module: *mut c_void, name: *const c_char) -> *mut c_void;
    fn GetTickCount64() -> u64;
}

#[repr(C)]
struct Plugin {
    abi_version: u32,
    platform_mask: u32,
    name: *const c_char,
    start: unsafe extern "system" fn(extern "system" fn(*const c_char)) -> u32,
}

fn log(message: &str) {
    let _ = std::fs::create_dir_all(settings::home());
    let path = settings::home().join("runtime.log");
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(
            file,
            "pid={} tick_ms={} {message}",
            std::process::id(),
            unsafe { GetTickCount64() }
        );
    }
}

extern "system" fn plugin_log(message: *const c_char) {
    if !message.is_null() {
        log(&unsafe { CStr::from_ptr(message) }.to_string_lossy());
    }
}

unsafe extern "system" fn initialize(module: *mut c_void) -> u32 {
    *INITIALIZED.get_or_init(|| unsafe { initialize_once(module) })
}

unsafe fn initialize_once(module: *mut c_void) -> u32 {
    log("native host entered; ABI=1 platform=phoenix");
    let mut buffer = [0u16; 32768];
    let len = unsafe { GetModuleFileNameW(module, buffer.as_mut_ptr(), buffer.len() as u32) };
    if len == 0 || len as usize >= buffer.len() {
        log("failed to resolve host DLL path");
        return 1;
    }
    let path = PathBuf::from(String::from_utf16_lossy(&buffer[..len as usize]));
    let manifest = std::fs::read_to_string(path.with_file_name("plugin.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok());
    let supported = manifest.as_ref().is_some_and(|value| {
        value["schemaVersion"].as_u64() == Some(1)
            && value["name"].as_str() == Some("PhoenixSwitcher")
            && value["phoenix"].as_bool() == Some(true)
    });
    if !supported {
        log("test plugin rejected: manifest must explicitly declare phoenix: true");
        return 6;
    }
    let path = path.with_file_name("phoenix_switcher_test.dll");
    let wide: Vec<_> = path
        .as_os_str()
        .to_string_lossy()
        .encode_utf16()
        .chain(Some(0))
        .collect();
    let plugin = unsafe { LoadLibraryW(wide.as_ptr()) };
    if plugin.is_null() {
        log("test plugin DLL could not load");
        return 2;
    }
    let entry = unsafe { GetProcAddress(plugin, c"phoenix_plugin_v1".as_ptr()) };
    if entry.is_null() {
        log("test plugin ABI export missing");
        return 3;
    }
    let entry: unsafe extern "system" fn() -> *const Plugin = unsafe { std::mem::transmute(entry) };
    let descriptor = unsafe { entry() };
    if descriptor.is_null() {
        log("test plugin descriptor missing");
        return 4;
    }
    let descriptor = unsafe { &*descriptor };
    if descriptor.abi_version != 1 || descriptor.platform_mask & 2 == 0 {
        log("test plugin rejected: incompatible ABI or Phoenix unsupported");
        return 5;
    }
    let stop = unsafe { GetProcAddress(plugin, c"phoenix_plugin_stop".as_ptr()) };
    if stop.is_null() {
        log("plugin stop export missing");
        return 7;
    }
    let stop = unsafe {
        std::mem::transmute::<
            *mut c_void,
            unsafe extern "system" fn(extern "system" fn(*const c_char)) -> u32,
        >(stop)
    };
    match settings::register(descriptor.start, stop) {
        Ok(()) => {
            log("plugin control ready");
            let report_path = settings::home().join("compatibility-last.json");
            if std::fs::read(&report_path)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
                .is_some_and(|report| report["restored"] == true)
            {
                std::thread::spawn(move || {
                    for _ in 0..120 {
                        if phoenix_runtime_desktop::vencord_bridge::notifications_ready() {
                            let mut notice = phoenix_runtime_desktop::vencord_bridge::Notice::plain(
                                "Compatibility",
                                "Vencord compatibility restored",
                                Some(
                                    "Previously failing compatibility checks now pass. Warning dismissals for those repaired features have been cleared.",
                                ),
                            );
                            notice.no_persist = true;
                            notifications::show(notice);
                            break;
                        }
                        std::thread::sleep(std::time::Duration::from_millis(500));
                    }
                });
            }
            0
        }
        Err(error) => {
            log(&error);
            8
        }
    }
}

#[unsafe(no_mangle)]
pub extern "system" fn phoenix_plugin_enabled() -> u32 {
    u32::from(settings::enabled())
}

#[unsafe(no_mangle)]
pub extern "system" fn phoenix_controller_ready() -> u32 {
    u32::from(settings::ready())
}

#[unsafe(no_mangle)]
pub extern "system" fn phoenix_set_plugin_enabled(enabled: u32) -> u32 {
    if enabled > 1 {
        return 2;
    }
    match settings::set_enabled(enabled == 1) {
        Ok(()) => 0,
        Err(error) => {
            log(&error);
            1
        }
    }
}

#[unsafe(no_mangle)]
pub extern "system" fn phoenix_prepare_settings(_: *mut c_void) -> u32 {
    let _ = log::set_logger(&LOGGER);
    log::set_max_level(log::LevelFilter::Info);
    for _ in 0..300 {
        if settings::ready() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    if !settings::ready() {
        log("plugin controller not ready for settings");
        return 3;
    }
    let result = std::panic::catch_unwind(|| {
        let home = settings::home();
        std::fs::create_dir_all(&home).map_err(|_| "could not create settings directory")?;
        phoenix_runtime_desktop::vencord_bridge::prepare(&home, settings::render)
    });
    match result {
        Ok(Ok(())) => {
            log("native Vencord settings category prepared");
            phoenix_runtime_desktop::vencord_bridge::set_notification_metrics(dialogs::window_size);
            plugins::prepare();
            0
        }
        Ok(Err(error)) => {
            log(error);
            1
        }
        Err(_) => {
            log("native settings preparation panicked");
            2
        }
    }
}

#[unsafe(no_mangle)]
/// # Safety
/// The caller supplies this DLL's module handle while Phoenix's main thread is suspended.
pub unsafe extern "system" fn phoenix_prepare_startup(module: *mut c_void) -> u32 {
    if module.is_null() {
        log("startup rejected: missing native host module");
        return 9;
    }
    log("startup barrier entered; client main thread is suspended");
    let result = unsafe { initialize(module) };
    if result != 0 {
        log(&format!("startup plugin initialization failed: {result}"));
        return result;
    }
    log(if settings::enabled() {
        "startup plugin lifecycle completed: PhoenixSwitcher enabled"
    } else {
        "startup plugin registered: PhoenixSwitcher disabled by saved setting"
    });
    let result = phoenix_prepare_settings(std::ptr::null_mut());
    if result != 0 {
        return result;
    }
    if ACCESS_SCREEN_OVERRIDE.load(std::sync::atomic::Ordering::Acquire) {
        match std::panic::catch_unwind(|| {
            phoenix_runtime_desktop::vencord_bridge::prepare_access_screen_override(
                &settings::home(),
            )
        }) {
            Ok(Ok(())) => log(
                "PhoenixSwitcher: local access screen override prepared before client main-thread resume",
            ),
            Ok(Err(error)) => {
                log(&format!(
                    "PhoenixSwitcher: access screen preparation failed: {error}"
                ));
                return 10;
            }
            Err(_) => {
                log("PhoenixSwitcher: access screen preparation panicked");
                return 11;
            }
        }
    } else {
        log("PhoenixSwitcher: local access screen unchanged by saved plugin setting");
    }
    phoenix_runtime_desktop::vencord_bridge::set_actions(settings_ui::action);
    log("startup barrier complete: native host and plugin registration ready");
    window_icons::start();
    dialog_scroll::start();
    settings_ui::apply_preferences();
    cloud::start();
    if settings::flag("updates", "checkOnStartup") {
        updater::check();
    }
    0
}

#[unsafe(no_mangle)]
/// # Safety
/// As for phoenix_prepare_startup; retained for the old development proxy ABI.
pub unsafe extern "system" fn phoenix_prepare_persistent(module: *mut c_void) -> u32 {
    unsafe { phoenix_prepare_startup(module) }
}

#[unsafe(no_mangle)]
/// # Safety
/// Called by the Windows loader with this DLL's module handle and a loader reason.
pub unsafe extern "system" fn DllMain(module: *mut c_void, reason: u32, _: *mut c_void) -> i32 {
    if reason == 1 {
        unsafe {
            DisableThreadLibraryCalls(module);
        }
        // Do initialization on a worker after Windows releases the loader lock.
        let thread = unsafe {
            CreateThread(
                std::ptr::null_mut(),
                0,
                initialize,
                module,
                0,
                std::ptr::null_mut(),
            )
        };
        if thread.is_null() {
            return 0;
        }
        unsafe {
            CloseHandle(thread);
        }
    }
    1
}
