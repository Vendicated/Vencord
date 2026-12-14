// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::sync::{
    LazyLock, Mutex,
    atomic::{AtomicBool, Ordering},
};
use windows_sys::Win32::{Foundation::*, UI::WindowsAndMessaging::*};

#[link(name = "user32")]
unsafe extern "system" {
    fn GetActiveWindow() -> HWND;
}

static PROCEDURES: LazyLock<Mutex<std::collections::BTreeMap<isize, isize>>> =
    LazyLock::new(|| Mutex::new(std::collections::BTreeMap::new()));
static SCROLL: Mutex<Scroll> = Mutex::new(Scroll::new());
static STARTED: AtomicBool = AtomicBool::new(false);

struct Scroll {
    page: Option<i32>,
    window: isize,
    offset: i32,
    target: i32,
    limit: i32,
}
impl Scroll {
    const fn new() -> Self {
        Self {
            page: None,
            window: 0,
            offset: 0,
            target: 0,
            limit: 0,
        }
    }
    fn begin(&mut self, page: i32) {
        *self = Self {
            page: Some(page),
            ..Self::new()
        };
    }
    fn configure(&mut self, page: i32, window: isize, limit: i32) -> Option<i32> {
        if self.page != Some(page) {
            return None;
        }
        // Background renders can have no active HWND; retain the known owner.
        if window != 0 {
            if self.window != window {
                self.offset = 0;
                self.target = 0;
            }
            self.window = window;
        }
        self.limit = limit.max(0);
        self.offset = self.offset.clamp(0, self.limit);
        self.target = self.target.clamp(0, self.limit);
        Some(self.offset)
    }
    fn handles(&self, window: isize, embedded_open: bool) -> bool {
        embedded_open && self.page.is_some() && self.window != 0 && self.window == window
    }
    fn move_by(&mut self, delta: i32) {
        self.target = self.target.saturating_add(delta).clamp(0, self.limit);
    }
    fn advance(&mut self) -> bool {
        if self.page.is_none() || self.window == 0 || self.offset == self.target {
            return false;
        }
        let distance = self.target - self.offset;
        self.offset = if distance.abs() < 3 {
            self.target
        } else {
            self.offset + distance / 3
        };
        true
    }
    fn destroyed(&mut self, window: isize) {
        if self.window == window {
            *self = Self::new();
        }
    }
}

pub fn begin(page: i32) {
    SCROLL.lock().unwrap_or_else(|e| e.into_inner()).begin(page);
}
pub fn reset() {
    *SCROLL.lock().unwrap_or_else(|e| e.into_inner()) = Scroll::new();
}

unsafe extern "system" fn procedure(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if matches!(message, WM_CLOSE | WM_QUERYENDSESSION | WM_ENDSESSION) {
        super::logger_store::flush();
    }
    if message == WM_MOUSEWHEEL || message == WM_MOUSEHWHEEL {
        let open = phoenix_runtime_desktop::vencord_bridge::embedded_modal_open();
        let mut scroll = SCROLL.lock().unwrap_or_else(|e| e.into_inner());
        if scroll.handles(window as isize, open) {
            if message == WM_MOUSEWHEEL {
                scroll.move_by(-((w >> 16) as u16 as i16 as i32) * 72 / 120);
            }
            return 0;
        }
    }
    let original = {
        let mut map = PROCEDURES.lock().unwrap_or_else(|e| e.into_inner());
        if message == WM_NCDESTROY {
            map.remove(&(window as isize))
        } else {
            map.get(&(window as isize)).copied()
        }
    };
    if message == WM_NCDESTROY {
        SCROLL
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .destroyed(window as isize);
    }
    if let Some(original) = original {
        unsafe {
            CallWindowProcW(
                Some(std::mem::transmute::<
                    isize,
                    unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> LRESULT,
                >(original)),
                window,
                message,
                w,
                l,
            )
        }
    } else {
        unsafe { DefWindowProcW(window, message, w, l) }
    }
}
unsafe extern "system" fn install(window: HWND, _: LPARAM) -> i32 {
    let mut pid = 0;
    unsafe {
        GetWindowThreadProcessId(window, &mut pid);
    }
    if pid != std::process::id() {
        return 1;
    }
    let mut map = PROCEDURES.lock().unwrap_or_else(|e| e.into_inner());
    if map.contains_key(&(window as isize)) {
        return 1;
    }
    unsafe {
        let previous = GetWindowLongPtrW(window, GWLP_WNDPROC);
        if previous == 0 || previous == procedure as *const () as isize {
            return 1;
        }
        // Keep the returned chain only on success; failure must remain retryable.
        SetLastError(0);
        let original = SetWindowLongPtrW(window, GWLP_WNDPROC, procedure as *const () as isize);
        if original != 0 || GetLastError() == 0 {
            map.insert(
                window as isize,
                if original == 0 { previous } else { original },
            );
        }
    }
    1
}
pub fn start() {
    if STARTED.swap(true, Ordering::AcqRel) {
        return;
    }
    std::thread::spawn(|| {
        let mut frames = 0u64;
        loop {
            if frames % 120 == 0 {
                unsafe {
                    EnumWindows(Some(install), 0);
                }
            }
            frames += 1;
            // The bridge uses try_lock: false can also mean a render is in progress.
            // Reset on explicit transitions, not on a potentially busy modal lock.
            let changed = phoenix_runtime_desktop::vencord_bridge::embedded_modal_open()
                && SCROLL.lock().unwrap_or_else(|e| e.into_inner()).advance();
            if changed {
                phoenix_runtime_desktop::vencord_bridge::modal_refresh();
            }
            std::thread::sleep(std::time::Duration::from_millis(16));
        }
    });
}
pub fn wrap(
    mut content: phoenix_runtime_desktop::vencord_bridge::RawDiv,
    page: i32,
    height: f32,
    total: f32,
) -> Option<phoenix_runtime_desktop::vencord_bridge::RawDiv> {
    use phoenix_runtime_desktop::vencord_bridge as ui;
    let mut viewport = ui::v_stack(0.0)?;
    let window = unsafe { GetActiveWindow() };
    let mut pid = 0;
    unsafe {
        GetWindowThreadProcessId(window, &mut pid);
    }
    let owner = if pid == std::process::id() {
        window as isize
    } else {
        0
    };
    let offset = SCROLL.lock().unwrap_or_else(|e| e.into_inner()).configure(
        page,
        owner,
        (total - height).max(0.0) as i32,
    )?;
    ui::style_div(&mut viewport, |s| {
        s.length(s.at.size[0], ui::gpui_px(680.0));
        s.length(s.at.size[1], ui::gpui_px(total.min(height)));
        s.set(s.at.overflow_y, 2);
        s.set(s.at.overflow_x, 2);
        s.float(s.at.flex_shrink, 0.0);
    });
    ui::style_div(&mut content, |s| {
        s.length(s.at.min_size[1], ui::gpui_px(total));
        s.length(s.at.margin[0], ui::gpui_px(-(offset as f32)));
        s.float(s.at.flex_shrink, 0.0);
    });
    Some(ui::push_div(viewport, content))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_wrapped_plugin_window_intercepts_wheel() {
        let mut scroll = Scroll::new();
        assert!(!scroll.handles(1, true)); // Updater or another embedded modal.
        scroll.begin(2);
        assert!(!scroll.handles(1, true)); // Not wrapped yet.
        scroll.configure(2, 1, 100).unwrap();
        assert!(scroll.handles(1, true));
        assert!(!scroll.handles(2, true));
        assert!(!scroll.handles(1, false));
        scroll = Scroll::new(); // Switching to Updater or closing the dialog.
        assert!(!scroll.handles(1, true));
        assert!(scroll.configure(2, 1, 100).is_none()); // Stale plugin render.
    }

    #[test]
    fn wheel_clamps_and_smoothly_reaches_boundaries() {
        let mut scroll = Scroll::new();
        scroll.begin(1);
        scroll.configure(1, 1, 100).unwrap();
        scroll.move_by(i32::MAX);
        scroll.move_by(i32::MAX);
        assert_eq!(scroll.target, 100);
        assert!(scroll.advance());
        assert!(scroll.offset > 0 && scroll.offset < 100);
        for _ in 0..30 {
            scroll.advance();
        }
        assert_eq!(scroll.offset, 100);
        scroll.move_by(i32::MIN);
        assert_eq!(scroll.target, 0);
        for _ in 0..30 {
            scroll.advance();
        }
        assert_eq!(scroll.offset, 0);
    }

    #[test]
    fn resize_reopen_and_window_destruction_reset_safely() {
        let mut scroll = Scroll::new();
        scroll.begin(1);
        scroll.configure(1, 1, 100).unwrap();
        scroll.move_by(100);
        for _ in 0..30 {
            scroll.advance();
        }
        assert_eq!(scroll.configure(1, 1, 20), Some(20));
        assert_eq!(scroll.target, 20);
        assert_eq!(scroll.configure(1, 0, 20), Some(20));
        assert!(scroll.handles(1, true));
        scroll.destroyed(2);
        assert!(scroll.handles(1, true));
        scroll.destroyed(1);
        assert!(!scroll.handles(1, true));
        scroll.begin(1);
        assert_eq!(scroll.configure(1, 1, 100), Some(0));
        assert_eq!(scroll.target, 0);
        scroll.move_by(100);
        scroll.begin(2);
        assert!(scroll.configure(1, 1, 100).is_none());
        assert_eq!(scroll.configure(2, 1, 100), Some(0));
    }
}
