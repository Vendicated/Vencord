/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { existsSync, realpathSync, renameSync, rmSync, writeFileSync } from "fs";

export function writeFileAtomicSync(path: string, data: string) {
    const target = existsSync(path) ? realpathSync(path) : path;
    const tempPath = `${target}.tmp`;

    try {
        writeFileSync(tempPath, data);
        renameSync(tempPath, target);
    } catch {
        writeFileSync(target, data);
        rmSync(tempPath, { force: true });
    }
}
