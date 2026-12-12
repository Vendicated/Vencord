// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::ffi::{c_char, c_void};

#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetModuleHandleW(name: *const u16) -> *mut c_void;
    fn GetProcAddress(module: *mut c_void, name: *const c_char) -> *mut c_void;
}

fn request_override(enabled: u32) -> u32 {
    let name: Vec<u16> = "phoenix_mod_host.dll\0".encode_utf16().collect();
    // The host retains this plugin and its own module until process exit.
    let host = unsafe { GetModuleHandleW(name.as_ptr()) };
    if host.is_null() {
        return 1;
    }
    let entry = unsafe { GetProcAddress(host, c"phoenix_request_access_screen_override".as_ptr()) };
    if entry.is_null() {
        return 2;
    }
    // This export belongs to the matching native host and accepts a boolean u32.
    let request: extern "system" fn(u32) -> u32 = unsafe { std::mem::transmute(entry) };
    request(enabled)
}

#[repr(C)]
pub struct Plugin {
    abi_version: u32,
    platform_mask: u32,
    name: *const c_char,
    start: unsafe extern "system" fn(extern "system" fn(*const c_char)) -> u32,
}

unsafe extern "system" fn start(log: extern "system" fn(*const c_char)) -> u32 {
    log(c"PhoenixSwitcher: startup ready; no account context required".as_ptr());
    let result = request_override(1);
    if result == 0 {
        log(
            c"PhoenixSwitcher: local access screen override requested; changes apply on restart"
                .as_ptr(),
        );
    } else {
        log(c"PhoenixSwitcher: native host does not support access screen control".as_ptr());
    }
    result
}

// Descriptor storage lives as long as this DLL; the host must keep it loaded.
static mut PLUGIN: Plugin = Plugin {
    abi_version: 1,
    platform_mask: 2,
    name: c"PhoenixSwitcher".as_ptr(),
    start,
};

#[unsafe(no_mangle)]
pub extern "system" fn phoenix_plugin_v1() -> *const Plugin {
    &raw const PLUGIN
}

#[unsafe(no_mangle)]
pub extern "system" fn phoenix_plugin_stop(log: extern "system" fn(*const c_char)) -> u32 {
    let result = request_override(0);
    if result == 0 {
        log(c"PhoenixSwitcher: local access screen override disabled for next restart".as_ptr());
    }
    result
}
