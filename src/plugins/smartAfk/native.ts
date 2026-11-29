/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { BrowserWindow, powerMonitor } from "electron";

export function getSystemIdleSeconds(): number {
    try {
        if (powerMonitor && typeof powerMonitor.getSystemIdleTime === "function") {
            return powerMonitor.getSystemIdleTime();
        }
    } catch {
        // Ignore if unavailable
    }
    return -1;
}

export function flashTaskbar(flag = true): void {
    try {
        const windows = BrowserWindow.getAllWindows();
        for (const win of windows) {
            if (!win.isDestroyed()) {
                win.flashFrame(flag);
            }
        }
    } catch {
        // Ignore if unavailable
    }
}