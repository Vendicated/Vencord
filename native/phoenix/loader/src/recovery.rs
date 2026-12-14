use std::{
    ptr::{null, null_mut},
    sync::atomic::{AtomicU32, Ordering},
};
use windows_sys::Win32::Graphics::Gdi::COLOR_WINDOW;
use windows_sys::Win32::{
    Foundation::*, System::LibraryLoader::GetModuleHandleW, UI::WindowsAndMessaging::*,
};

static ACTION: AtomicU32 = AtomicU32::new(0);
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}
unsafe extern "system" fn procedure(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match message {
        WM_COMMAND => {
            let action = (w & 0xffff) as u32;
            if (1..=5).contains(&action) {
                ACTION.store(action, Ordering::Release);
                unsafe {
                    DestroyWindow(window);
                }
            }
            0
        }
        WM_SIZE => {
            let width = (l & 0xffff) as i32;
            let height = ((l >> 16) & 0xffff) as i32;
            unsafe {
                MoveWindow(GetDlgItem(window, 10), 32, 24, width - 64, 72, 1);
                MoveWindow(
                    GetDlgItem(window, 11),
                    32,
                    108,
                    width - 64,
                    (height - 236).max(80),
                    1,
                );
                for id in 1..=5 {
                    let button = GetDlgItem(window, id);
                    if !button.is_null() {
                        MoveWindow(
                            button,
                            32 + (id - 1) * ((width - 64) / 5),
                            height - 96,
                            (width - 84) / 5,
                            60,
                            1,
                        );
                    }
                }
            }
            0
        }
        WM_CLOSE => {
            unsafe {
                DestroyWindow(window);
            }
            0
        }
        WM_DESTROY => {
            unsafe {
                PostQuitMessage(0);
            }
            0
        }
        _ => unsafe { DefWindowProcW(window, message, w, l) },
    }
}

pub fn show(details: &str, critical: bool, update: bool) -> u32 {
    show_window(details, critical, update, true)
}

fn show_window(details: &str, critical: bool, update: bool, visible: bool) -> u32 {
    ACTION.store(0, Ordering::Release);
    unsafe {
        let instance = GetModuleHandleW(null());
        let class = wide("VencordPhoenixCompatibility");
        let wc = WNDCLASSW {
            lpfnWndProc: Some(procedure),
            hInstance: instance,
            lpszClassName: class.as_ptr(),
            hCursor: LoadCursorW(null_mut(), IDC_ARROW),
            hbrBackground: (COLOR_WINDOW + 1) as _,
            ..std::mem::zeroed()
        };
        RegisterClassW(&wc);
        let window = CreateWindowExW(
            0,
            class.as_ptr(),
            wide("Vencord for Phoenix — Compatibility & Updates").as_ptr(),
            WS_OVERLAPPEDWINDOW,
            CW_USEDEFAULT,
            CW_USEDEFAULT,
            1000,
            700,
            null_mut(),
            null_mut(),
            instance,
            null(),
        );
        if window.is_null() {
            return 0;
        }
        let heading = if critical {
            "Vencord needs a compatibility update before it can load."
        } else {
            "Some Vencord features need a compatibility update."
        };
        CreateWindowExW(0,wide("STATIC").as_ptr(),wide(&format!("{heading}\r\nThis Vencord window runs independently so it works even when Discord's renderer changes.")).as_ptr(),WS_CHILD|WS_VISIBLE,32,24,900,72,window,10 as _,instance,null());
        CreateWindowExW(
            WS_EX_CLIENTEDGE,
            wide("EDIT").as_ptr(),
            wide(details).as_ptr(),
            WS_CHILD | WS_VISIBLE | WS_VSCROLL | 0x0004 | 0x0800,
            32,
            108,
            900,
            420,
            window,
            11 as _,
            instance,
            null(),
        );
        for (id, label) in [
            (
                1,
                if update {
                    "Install update"
                } else {
                    "Check for updates"
                },
            ),
            (2, "Recheck compatibility"),
            (3, "Uninstall Vencord"),
            (4, "Continue anyway"),
            (5, "Continue; don't warn for these failures"),
        ] {
            if critical && id >= 4 {
                continue;
            }
            CreateWindowExW(
                0,
                wide("BUTTON").as_ptr(),
                wide(label).as_ptr(),
                WS_CHILD | WS_VISIBLE | WS_TABSTOP,
                32 + (id - 1) * 180,
                560,
                172,
                60,
                window,
                id as _,
                instance,
                null(),
            );
        }
        if visible {
            ShowWindow(window, SW_MAXIMIZE);
        }
        let mut rect: RECT = std::mem::zeroed();
        GetClientRect(window, &mut rect);
        SendMessageW(
            window,
            WM_SIZE,
            0,
            ((rect.bottom as isize) << 16) | (rect.right as isize),
        );
        let mut message: MSG = std::mem::zeroed();
        while GetMessageW(&mut message, null_mut(), 0, 0) > 0 {
            TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
    ACTION.load(Ordering::Acquire)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_recovery_has_only_allowed_actions() {
        for critical in [true, false] {
            let worker = std::thread::spawn(move || {
                let start = std::time::Instant::now();
                loop {
                    unsafe {
                        let window =
                            FindWindowW(wide("VencordPhoenixCompatibility").as_ptr(), null());
                        if !window.is_null() {
                            let mut pid = 0;
                            GetWindowThreadProcessId(window, &mut pid);
                            if pid == std::process::id() && !GetDlgItem(window, 3).is_null() {
                                let optional = !GetDlgItem(window, 4).is_null()
                                    && !GetDlgItem(window, 5).is_null();
                                let valid = optional == !critical;
                                let selected = if critical { 2 } else { 5 };
                                PostMessageW(window, WM_COMMAND, selected, 0);
                                return valid;
                            }
                        }
                    }
                    assert!(
                        start.elapsed() < std::time::Duration::from_secs(5),
                        "recovery window did not initialize"
                    );
                    std::thread::sleep(std::time::Duration::from_millis(10));
                }
            });
            let selected = show_window("Owned test fixture", critical, false, false);
            assert_eq!(selected, if critical { 2 } else { 5 });
            assert!(worker.join().unwrap());
        }
    }
}
