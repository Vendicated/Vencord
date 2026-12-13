// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later
use std::{path::PathBuf, ptr};
use windows_sys::Win32::{
    Foundation::{HWND, LocalFree},
    Security::{Credentials::*, Cryptography::*},
    UI::{Controls::Dialogs::*, WindowsAndMessaging::*},
};
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}
fn owner() -> HWND {
    unsafe extern "system" fn find(hwnd: HWND, context: isize) -> i32 {
        let mut pid = 0;
        unsafe {
            GetWindowThreadProcessId(hwnd, &mut pid);
        }
        if pid == std::process::id() && unsafe { IsWindowVisible(hwnd) } != 0 {
            unsafe {
                *(context as *mut HWND) = hwnd;
            }
            return 0;
        }
        1
    }
    let mut result = ptr::null_mut();
    unsafe {
        EnumWindows(Some(find), (&mut result as *mut HWND) as isize);
    }
    result
}
pub fn window_width() -> Option<f32> {
    window_size().map(|size| size.0)
}
pub fn window_size() -> Option<(f32, f32)> {
    let hwnd = owner();
    let mut rect = unsafe { std::mem::zeroed() };
    if hwnd.is_null() || unsafe { GetClientRect(hwnd, &mut rect) } == 0 {
        return None;
    }
    let dpi = unsafe { windows_sys::Win32::UI::HiDpi::GetDpiForWindow(hwnd) }.max(96);
    Some((
        (rect.right - rect.left) as f32 * 96.0 / dpi as f32,
        (rect.bottom - rect.top) as f32 * 96.0 / dpi as f32,
    ))
}
pub fn choose(save: bool) -> Result<Option<PathBuf>, String> {
    let mut buffer = vec![0u16; 32768];
    if save {
        let name = wide("vencord-settings-backup.json");
        buffer[..name.len()].copy_from_slice(&name);
    }
    let filter = wide("Vencord Settings Backup (*.json)\0*.json\0All files (*.*)\0*.*\0");
    let title = wide(if save {
        "Export Vencord Settings"
    } else {
        "Import Vencord Settings"
    });
    let ext = wide("json");
    let mut options: OPENFILENAMEW = unsafe { std::mem::zeroed() };
    options.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
    options.hwndOwner = owner();
    options.lpstrFile = buffer.as_mut_ptr();
    options.nMaxFile = buffer.len() as u32;
    options.lpstrFilter = filter.as_ptr();
    options.lpstrTitle = title.as_ptr();
    options.lpstrDefExt = ext.as_ptr();
    options.Flags = OFN_EXPLORER
        | OFN_NOCHANGEDIR
        | OFN_PATHMUSTEXIST
        | if save {
            OFN_OVERWRITEPROMPT
        } else {
            OFN_FILEMUSTEXIST
        };
    let success = unsafe {
        if save {
            GetSaveFileNameW(&mut options)
        } else {
            GetOpenFileNameW(&mut options)
        }
    };
    if success == 0 {
        let error = unsafe { CommDlgExtendedError() };
        return if error == 0 {
            Ok(None)
        } else {
            Err(format!("File dialog failed: {error}"))
        };
    }
    Ok(Some(PathBuf::from(String::from_utf16_lossy(
        &buffer[..buffer.iter().position(|&c| c == 0).unwrap_or(buffer.len())],
    ))))
}
pub fn credentials(user: &str) -> Result<Option<(String, String)>, String> {
    let title = wide("Vencord Cloud — Complete Authorization");
    let message = wide(
        "Username: your Discord user ID. Password: the cloud secret shown by the backend after authorizing. Never enter your Discord password or Discord token here.",
    );
    let target = wide("Vencord Phoenix Cloud");
    let info = CREDUI_INFOW {
        cbSize: std::mem::size_of::<CREDUI_INFOW>() as u32,
        hwndParent: owner(),
        pszMessageText: message.as_ptr(),
        pszCaptionText: title.as_ptr(),
        hbmBanner: ptr::null_mut(),
    };
    let mut name = vec![0u16; 514];
    let initial = wide(user);
    let length = initial.len().min(name.len());
    name[..length].copy_from_slice(&initial[..length]);
    let mut password = vec![0u16; 514];
    let mut remember = 0;
    let result = unsafe {
        CredUIPromptForCredentialsW(
            &info,
            target.as_ptr(),
            ptr::null(),
            0,
            name.as_mut_ptr(),
            name.len() as u32,
            password.as_mut_ptr(),
            password.len() as u32,
            &mut remember,
            CREDUI_FLAGS_GENERIC_CREDENTIALS
                | CREDUI_FLAGS_DO_NOT_PERSIST
                | CREDUI_FLAGS_ALWAYS_SHOW_UI,
        )
    };
    let text = |v: &[u16]| {
        String::from_utf16_lossy(&v[..v.iter().position(|&c| c == 0).unwrap_or(v.len())])
    };
    let secret = text(&password);
    password.fill(0);
    match result {
        0 => Ok(Some((text(&name), secret))),
        1223 => Ok(None),
        _ => Err(format!("Cloud authorization dialog failed: {result}")),
    }
}
pub fn protect(bytes: &[u8], decrypt: bool) -> Result<Vec<u8>, String> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let mut output: CRYPT_INTEGER_BLOB = unsafe { std::mem::zeroed() };
    let result = unsafe {
        if decrypt {
            CryptUnprotectData(
                &input,
                ptr::null_mut(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptProtectData(
                &input,
                ptr::null(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
    };
    if result == 0 {
        return Err("Windows could not protect or unlock the cloud authorization. Reauthorize on this device.".into());
    }
    let bytes =
        unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec();
    unsafe {
        LocalFree(output.pbData.cast());
    }
    Ok(bytes)
}
