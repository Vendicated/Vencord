/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 PhoenixSwitcher contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { dirname, join } from "node:path";

import { DATA_DIR } from "@main/utils/constants";
import type { IpcMainInvokeEvent } from "electron";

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
