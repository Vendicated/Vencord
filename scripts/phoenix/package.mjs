/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vencord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { zipSync } from "fflate";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const installerArgument = process.argv.indexOf("--installer-cli");
if (installerArgument < 0 || !process.argv[installerArgument + 1])
    throw new Error("Pass --installer-cli with the paired CLI build");
const installer = resolve(process.argv[installerArgument + 1]);
const option = (name, fallback) => {
    const index = process.argv.indexOf(name);
    return index < 0 ? fallback : process.argv[index + 1];
};
const expected = {
    vencordRepository: option("--client-repository", "Vendicated/Vencord"),
    installerRepository: option("--installer-repository", "Vencord/Installer"),
    channel: option("--channel", ""),
};
const configured = JSON.parse(execFileSync(installer, ["--release-info"], { encoding: "utf8" }));
if (configured.phoenixSetupProtocol !== 1)
    throw new Error(
        "Build the paired installer with automatic Phoenix setup support before packaging this release",
    );
if (configured.phoenixCompatibilityProtocol !== 1)
    throw new Error(
        "The paired installer must support per-channel structural compatibility checks",
    );
for (const [key, value] of Object.entries(expected)) {
    if (configured[key] !== value)
        throw new Error(`Update helper ${key} does not match the package release configuration`);
}
const outputArgument = process.argv.indexOf("--output");
const output =
    outputArgument < 0
        ? join(root, "dist/phoenix-release")
        : resolve(process.argv[outputArgument + 1]);
const bundle = join(root, "dist/phoenix");
const manifest = JSON.parse(await readFile(join(bundle, "build.json"), "utf8"));
if (!manifest.revision) throw new Error("Rebuild the native target to record its source revision");
await mkdir(output, { recursive: true });
const entries = {};
for (const [name, expected] of Object.entries(manifest.files)) {
    if (!/^[A-Za-z0-9_.-]+$/.test(name)) throw new Error(`Invalid native bundle name: ${name}`);
    const bytes = await readFile(join(bundle, name));
    if (createHash("sha256").update(bytes).digest("hex") !== expected)
        throw new Error(`Native file changed after build: ${name}`);
    entries[name] = bytes;
}
const helper = await readFile(installer);
entries["VencordInstallerCli.exe"] = helper;
manifest.files["VencordInstallerCli.exe"] = createHash("sha256").update(helper).digest("hex");
entries["build.json"] = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
await writeFile(join(output, "phoenix-win-x64.zip"), zipSync(entries, { level: 6 }));
await writeFile(join(output, "phoenix-build.json"), entries["build.json"]);
await copyFile(installer, join(output, "VencordInstallerCli.exe"));
const guiArgument = process.argv.indexOf("--installer-gui");
if (guiArgument >= 0)
    await copyFile(resolve(process.argv[guiArgument + 1]), join(output, "VencordInstaller.exe"));
const checksums = {};
const names = ["phoenix-win-x64.zip", "phoenix-build.json", "VencordInstallerCli.exe"];
if (guiArgument >= 0) names.push("VencordInstaller.exe");
for (const name of names) {
    checksums[name] = createHash("sha256")
        .update(await readFile(join(output, name)))
        .digest("hex");
}
await writeFile(join(output, "checksums.json"), JSON.stringify(checksums, null, 2));
console.log(`Packaged native Phoenix release ${manifest.revision}: ${output}`);
