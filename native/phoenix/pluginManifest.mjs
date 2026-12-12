/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vencord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { readFile, realpath, stat } from "fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "path";

/** Read optional Phoenix metadata without changing the Discord plugin's entrypoint. */
export async function readPluginManifest(root) {
    if (!(await stat(root)).isDirectory()) return null;
    let text;
    try {
        text = await readFile(join(root, "plugin.json"), "utf8");
    } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
    }
    const manifest = JSON.parse(text);
    if (manifest.schemaVersion !== 1 || typeof manifest.name !== "string" || !manifest.name.trim())
        throw new Error(`Invalid plugin manifest: ${root}`);
    if (typeof manifest.phoenix !== "boolean") throw new Error(`Missing boolean phoenix: ${root}`);
    return manifest;
}

/** Phoenix support requires explicit opt-in and a separate phoenix/Cargo.toml implementation. */
export async function resolvePhoenixPlugin(root) {
    const manifest = await readPluginManifest(root);
    if (!manifest?.phoenix) return null;
    const rootPath = await realpath(root);
    const resolved = resolve(rootPath, "phoenix/Cargo.toml");
    const inside = path => {
        const rel = relative(rootPath, path);
        return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
    };
    if (!inside(resolved) || !inside(await realpath(resolved)) || !(await stat(resolved)).isFile())
        throw new Error(`Entrypoint must be a file inside plugin folder: ${root}`);
    return resolved;
}
