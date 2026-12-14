// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::{ptr::null_mut, time::Duration};
use windows_sys::Win32::{Foundation::*, UI::WindowsAndMessaging::*};

unsafe extern "system" fn set_icon(window: HWND, icons: LPARAM) -> i32 {
    let mut pid = 0;
    unsafe {
        GetWindowThreadProcessId(window, &mut pid);
    }
    if pid != std::process::id() {
        return 1;
    }
    let icons = unsafe { &*(icons as *const [usize; 2]) };
    for (kind, icon) in icons.iter().enumerate() {
        unsafe {
            SendMessageTimeoutW(
                window,
                WM_SETICON,
                kind,
                *icon as isize,
                SMTO_ABORTIFHUNG,
                200,
                null_mut(),
            );
        }
    }
    1
}

pub fn start() {
    std::thread::spawn(|| {
        let Some(path) = std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent()?.parent().map(|root| root.join("app.ico")))
        else {
            return;
        };
        if !path.is_file() {
            return;
        }
        let wide = path
            .as_os_str()
            .to_string_lossy()
            .encode_utf16()
            .chain(Some(0))
            .collect::<Vec<_>>();
        let icons = unsafe {
            [
                LoadImageW(
                    null_mut(),
                    wide.as_ptr(),
                    IMAGE_ICON,
                    GetSystemMetrics(SM_CXSMICON),
                    GetSystemMetrics(SM_CYSMICON),
                    LR_LOADFROMFILE,
                ) as usize,
                LoadImageW(
                    null_mut(),
                    wide.as_ptr(),
                    IMAGE_ICON,
                    GetSystemMetrics(SM_CXICON),
                    GetSystemMetrics(SM_CYICON),
                    LR_LOADFROMFILE,
                ) as usize,
            ]
        };
        if icons.contains(&0) {
            super::log("Window icon: failed to load the channel's Discord icon");
            return;
        }
        // Windows retains these handles in the window for this process's lifetime.
        for _ in 0..60 {
            unsafe {
                EnumWindows(Some(set_icon), &icons as *const _ as isize);
            }
            std::thread::sleep(Duration::from_millis(500));
        }
        super::log("Window icon: refreshed owned Phoenix windows from the channel icon");
    });
}
