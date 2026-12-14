/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 PhoenixSwitcher contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { randomUUID } from "node:crypto";
import { lstat, open, readFile, rename, rm } from "node:fs/promises";

export function withPhoenixSelection(text: string) {
    if (
        Buffer.byteLength(text) > 16384 ||
        text.includes("\0") ||
        text.includes('"""') ||
        text.includes("'''")
    )
        throw new Error("Unsupported Discord launcher settings format");
    const newline = text.includes("\r\n") ? "\r\n" : "\n";
    const lines = text.split(/\r?\n/);
    const table = lines.findIndex((line) => /^\s*\[/.test(line));
    const rootEnd = table < 0 ? lines.length : table;
    const entries = lines
        .slice(0, rootEnd)
        .map((line, index) => (/^\s*distribution\s*=/.test(line) ? index : -1))
        .filter((index) => index >= 0);
    if (entries.length > 1) throw new Error("Duplicate Discord launcher distribution");
    if (entries.length) {
        const index = entries[0];
        const value = /^\s*distribution\s*=\s*(["'])(app|phoenix)\1\s*(?:#.*)?$/.exec(lines[index]);
        if (!value) throw new Error("Invalid Discord launcher distribution");
        if (value[2] === "phoenix") return text;
        lines[index] = lines[index].replace(/(["'])app\1/, '"phoenix"');
    } else {
        lines.splice(rootEnd, 0, 'distribution = "phoenix"');
    }
    return lines.join(newline);
}

export async function ensurePhoenixSelection(file: string) {
    for (let attempt = 0; attempt < 2; attempt++) {
        const stat = await lstat(file).catch((error) => {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
            throw error;
        });
        if (stat && (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16384))
            throw new Error("Unsupported Discord launcher settings file");
        const before = stat ? await readFile(file, "utf8") : "";
        const after = withPhoenixSelection(before);
        if (before === after) return "verified";
        const temporary = `${file}.vencord-${randomUUID()}.tmp`;
        try {
            const output = await open(temporary, "wx", 0o600);
            try {
                await output.writeFile(after, "utf8");
                await output.sync();
            } finally {
                await output.close();
            }
            const current = await readFile(file, "utf8").catch((error) => {
                if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
                throw error;
            });
            if (current !== before) continue;
            await rename(temporary, file);
            const saved = await readFile(file, "utf8");
            if (withPhoenixSelection(saved) === saved) return "repaired";
        } finally {
            await rm(temporary, { force: true });
        }
    }
    throw new Error(
        "Discord launcher selection changed during verification; retry Switch to Phoenix",
    );
}
