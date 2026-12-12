/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vencord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { resolvePhoenixPlugin } from "./pluginManifest.mjs";

async function fixture(t, metadata) {
    const root = await mkdtemp(join(tmpdir(), "phoenix-plugin-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    await writeFile(join(root, "index.tsx"), "export default 'classic unchanged';\n");
    if (metadata !== undefined) await writeFile(join(root, "plugin.json"), JSON.stringify(metadata));
    return root;
}
const metadata = phoenix => ({ schemaVersion: 1, name: "Example", phoenix });

test("legacy Discord plugins are excluded from Phoenix", async t => {
    assert.equal(await resolvePhoenixPlugin(await fixture(t)), null);
});
test("phoenix false skips a plugin without loading its native folder", async t => {
    assert.equal(await resolvePhoenixPlugin(await fixture(t, metadata(false))), null);
});
test("truthy values do not enable native code", async t => {
    await assert.rejects(resolvePhoenixPlugin(await fixture(t, metadata("true"))), /boolean phoenix/);
});
test("phoenix true requires its separate implementation", async t => {
    await assert.rejects(resolvePhoenixPlugin(await fixture(t, metadata(true))), /ENOENT/);
});
test("an existing Discord entrypoint stays in place", async t => {
    const root = await fixture(t, metadata(true));
    await mkdir(join(root, "phoenix"));
    await writeFile(join(root, "phoenix", "Cargo.toml"), "[package]\nname = 'example'\n");
    assert.equal(await resolvePhoenixPlugin(root), await realpath(join(root, "phoenix", "Cargo.toml")));
    const { readFile } = await import("node:fs/promises");
    assert.equal(await readFile(join(root, "index.tsx"), "utf8"), "export default 'classic unchanged';\n");
});
