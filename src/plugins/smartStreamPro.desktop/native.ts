/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { app, globalShortcut, IpcMainInvokeEvent } from "electron";

let registeredAccelerator: string | null = null;
let willQuitRegistered = false;

function ensureWillQuitCleanup(): void {
    if (willQuitRegistered) return;
    willQuitRegistered = true;
    app.on("will-quit", () => {
        if (!registeredAccelerator) return;
        try {
            globalShortcut.unregister(registeredAccelerator);
        } catch {
            // Ignore cleanup errors on exit
        }
        registeredAccelerator = null;
    });
}

/**
 * Registers an OS-level global shortcut via Electron as a fallback when
 * Discord's native `discord_utils.inputEventRegister` is unavailable.
 */
export async function registerFallbackShortcut(e: IpcMainInvokeEvent, accelerator: string): Promise<boolean> {
    ensureWillQuitCleanup();
    if (registeredAccelerator) {
        try {
            globalShortcut.unregister(registeredAccelerator);
        } catch {
            // Ignore cleanup errors for stale shortcuts
        }
        registeredAccelerator = null;
    }

    if (!accelerator) return false;

    const webContents = e.sender;
    try {
        const success = globalShortcut.register(accelerator, () => {
            if (!webContents.isDestroyed()) {
                webContents.executeJavaScript("window.__smartStreamProToggle?.()").catch(() => { });
            }
        });

        if (success) {
            registeredAccelerator = accelerator;
        }
        return success;
    } catch {
        return false;
    }
}

/**
 * Unregisters the active Electron fallback global shortcut.
 */
export async function unregisterFallbackShortcut(): Promise<void> {
    if (!registeredAccelerator) return;
    try {
        globalShortcut.unregister(registeredAccelerator);
    } catch {
        // Ignore cleanup errors
    }
    registeredAccelerator = null;
}
