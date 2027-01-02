/*
 * Vencord, a Discord client mod
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// hodogcat
import { app, type IpcMainInvokeEvent } from "electron";
import { readFile } from "fs/promises";
import { join } from "path";

export async function readVideo(_event: IpcMainInvokeEvent, lowPower = false): Promise<Uint8Array> {
    const directory = join(app.getPath("appData"), "Vencord", "themes");
    if (lowPower) {
        try {
            return await readFile(join(directory, "AokumoBackground-1080p.mp4"));
        } catch {
            // Older installations may only have the original video.
        }
    }
    return readFile(join(directory, "AokumoBackground.mp4"));
}
