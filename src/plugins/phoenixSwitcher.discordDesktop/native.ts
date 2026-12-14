/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 PhoenixSwitcher contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { access } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { DATA_DIR } from "@main/utils/constants";
import type { IpcMainInvokeEvent } from "electron";

import { ensurePhoenixSelection } from "./launcherSelection";
import { createSetupStore } from "./setupStore";

const setup = createSetupStore(join(DATA_DIR, "phoenix/setup"), dirname(dirname(process.execPath)));

export function claimSetup(_: IpcMainInvokeEvent) {
    return process.platform === "win32" ? setup.claim() : null;
}

export function isSetupActive(_: IpcMainInvokeEvent, token: string) {
    return setup.isActive(token);
}

export function reportSetup(_: IpcMainInvokeEvent, token: string, stage: string, message: string) {
    return setup.report(token, stage, message);
}

export async function verifyPhoenixSelection(_: IpcMainInvokeEvent) {
    if (process.platform !== "win32") return "unsupported";
    const executable = basename(process.execPath);
    if (!["Discord.exe", "DiscordPTB.exe", "DiscordCanary.exe"].includes(executable))
        throw new Error("Unknown Discord channel executable");
    const root = dirname(dirname(process.execPath));
    await access(join(root, executable));
    return ensurePhoenixSelection(join(root, "launcher_settings.toml"));
}
