/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { BrowserWindow, type IpcMainInvokeEvent, powerMonitor } from "electron";

export function getSystemIdleSeconds(_event: IpcMainInvokeEvent): number {
    return powerMonitor.getSystemIdleTime();
}

export function flashTaskbar(event: IpcMainInvokeEvent, flag: boolean): void {
    if (typeof flag !== "boolean") return;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.flashFrame(flag);
}
