/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vencord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readPluginManifest, resolvePhoenixPlugin } from "../../native/phoenix/pluginManifest.mjs";

if (!process.argv.includes("--dev")) throw new Error("Phoenix V1 currently supports development builds only; pass --dev");
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const native = join(repo, "native/phoenix");
const vendor = join(native, "vendor/sunbird");
await import("./plugin-settings.mjs");
const revision = "45cdc6a2ecb9e0adf4d773c2c0f8f97695983559";
const env = { ...process.env, LIBCLANG_PATH: process.env.LIBCLANG_PATH ?? "C:\\Program Files\\LLVM\\bin", CARGO_BUILD_JOBS: "4" };
const pathKey = Object.keys(env).find(key => key.toLowerCase() === "path") ?? "PATH";
env[pathKey] = `${env.LIBCLANG_PATH};${env[pathKey] ?? ""}`;
function run(command, args, cwd = native, capture = false) {
    const result = spawnSync(command, args, { cwd, env, encoding: "utf8", stdio: capture ? "pipe" : "inherit" });
    if (result.error || result.status !== 0) throw result.error ?? new Error(`${command} failed: ${result.stderr ?? result.status}`);
    return result.stdout?.trim();
}
await mkdir(dirname(vendor), { recursive: true });
if (!existsSync(join(vendor, ".git"))) {
    run("git", ["clone", "--depth", "1", "https://github.com/sunbird-tools/sunbird.git", vendor]);
    run("git", ["fetch", "--depth", "1", "origin", revision], vendor);
    run("git", ["checkout", "--detach", revision], vendor);
}
if (run("git", ["rev-parse", "HEAD"], vendor, true) !== revision) throw new Error("Unexpected Sunbird revision");
for (const [folder, name] of [["fakeNitro", "FakeNitro"], ["messageLogger", "MessageLogger"], ["showHiddenThings", "ShowHiddenThings"]]) {
    const root = join(repo, "src/plugins", folder);
    if (!await resolvePhoenixPlugin(root) || (await readPluginManifest(root)).name !== name)
        throw new Error(`Missing explicit Phoenix implementation: ${name}`);
}
const patch = join(native, "sunbird-settings.patch");
const patchId = createHash("sha256").update(await readFile(patch)).digest("hex");
const marker = join(vendor, ".vencord-settings-patch");
if (!existsSync(marker)) {
    run("git", ["apply", "--check", patch], vendor);
    run("git", ["apply", patch], vendor);
    await writeFile(marker, patchId);
} else if ((await readFile(marker, "utf8")) !== patchId) {
    throw new Error("Generated vendor folder has an older settings patch; regenerate it before building");
}
run("cargo", ["+1.100.1", "build", "--profile", "dev-fast", "--manifest-path", join(native, "Cargo.toml")]);
const target = resolve(env.CARGO_TARGET_DIR ?? join(native, "target"));
const pluginArg = process.argv.indexOf("--plugin-root");
const plugin = pluginArg < 0 ? join(repo, "src/plugins/phoenixSwitcher.discordDesktop") : resolve(process.argv[pluginArg + 1]);
const pluginEntry = await resolvePhoenixPlugin(plugin);
if (!pluginEntry || (await readPluginManifest(plugin)).name !== "PhoenixSwitcher") throw new Error("Phoenix V1 needs the opted-in PhoenixSwitcher test plugin");
run("cargo", ["+1.100.1", "build", "--release", "--manifest-path", pluginEntry, "--target-dir", join(target, "plugin-build")]);
const dist = join(repo, "dist/phoenix");
await mkdir(dist, { recursive: true });
for (const name of ["winmm.dll", "phoenix_mod_host.dll", "phoenix_mod_loader.exe", "phoenix_compatibility.exe"]) await copyFile(join(target, "dev-fast", name), join(dist, name));
await copyFile(join(target, "plugin-build/release/phoenix_switcher_test.dll"), join(dist, "phoenix_switcher_test.dll"));
await copyFile(join(plugin, "plugin.json"), join(dist, "plugin.json"));
await copyFile(join(vendor, "LICENSE"), join(dist, "SUNBIRD-LICENSE.txt"));
await copyFile(join(native, "THIRD_PARTY_NOTICES.md"), join(dist, "THIRD-PARTY-NOTICES.txt"));
await copyFile(join(repo, "LICENSE"), join(dist, "LICENSE.txt"));
const files = {};
for (const name of ["winmm.dll", "phoenix_mod_loader.exe", "phoenix_mod_host.dll", "phoenix_switcher_test.dll", "plugin.json", "phoenix_compatibility.exe"]) files[name] = createHash("sha256").update(await readFile(join(dist, name))).digest("hex");
const buildRevision = run("git", ["rev-parse", "--short", "HEAD"], repo, true);
for (const name of ["SUNBIRD-LICENSE.txt", "THIRD-PARTY-NOTICES.txt", "LICENSE.txt"]) files[name] = createHash("sha256").update(await readFile(join(dist, name))).digest("hex");
await writeFile(join(dist, "build.json"), JSON.stringify({ schemaVersion: 1, revision: buildRevision, targets: [
    { channel: "stable", version: "2.0.101321", exeSha256: "fac6bd3e5632a0a7f4cd810a9b1db23590eda81123a78bdd0446c4794746d1bc" },
    { channel: "ptb", version: "2.0.101505", exeSha256: "01fb16115e51caf62eb4a5f4d3963dc51723d05ec9feb85282e5de4e844cadd5" },
    { channel: "canary", version: "2.0.101590", exeSha256: "685be83cfb1c3c6a0a78b74a031129e5933ae3e1ead3c70e409773895b397321" }
], version: "2.0.101321", exeSha256: "fac6bd3e5632a0a7f4cd810a9b1db23590eda81123a78bdd0446c4794746d1bc", files }, null, 2));
console.log(`Built Phoenix target: ${dist}`);
