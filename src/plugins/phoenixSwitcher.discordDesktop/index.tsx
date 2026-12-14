/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 PhoenixSwitcher contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Devs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin, { PluginNative, StartAt } from "@utils/types";

import { patches } from "./patches";
import { PhoenixSetupBridge, runPhoenixSetup } from "./setupController";

const Native = VencordNative.pluginHelpers.PhoenixSwitcher as PluginNative<
    typeof import("./native")
>;
const logger = new Logger("PhoenixSwitcher");
let setupAbort: AbortController | undefined;

async function runPendingSetup(signal: AbortSignal) {
    const request = await Native.claimSetup();
    if (!request) return;
    try {
        const native = window.DiscordNative as unknown as {
            app?: Omit<PhoenixSetupBridge, "flushStorageData">;
            processUtils?: Pick<PhoenixSetupBridge, "flushStorageData">;
        };
        const { app, processUtils } = native;
        if (
            !app ||
            !processUtils ||
            [
                app.canInstallPhoenix,
                app.isPhoenixInstalled,
                app.updatePhoenix,
                app.selectLauncherDistribution,
                processUtils.flushStorageData,
            ].some((method) => typeof method !== "function")
        ) {
            throw new Error(
                "Discord does not expose the Phoenix setup APIs. Update Discord and retry.",
            );
        }
        await runPhoenixSetup(
            {
                canInstallPhoenix: () => app.canInstallPhoenix(),
                isPhoenixInstalled: () => app.isPhoenixInstalled(),
                updatePhoenix: () => app.updatePhoenix(),
                flushStorageData: () => processUtils.flushStorageData(),
                selectLauncherDistribution: async (distribution) => {
                    const result = await app.selectLauncherDistribution(distribution);
                    if (result !== "selected" && result !== "unchanged")
                        throw new Error(`Discord could not select Phoenix: ${String(result)}`);
                    await Native.verifyPhoenixSelection();
                    return result;
                },
            },
            {
                active: async () => !signal.aborted && (await Native.isSetupActive(request.token)),
                report: (stage, message) => Native.reportSetup(request.token, stage, message),
                wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
            },
        );
    } catch (error) {
        await Native.reportSetup(request.token, "failed", String(error).slice(0, 1000)).catch(
            () => {},
        );
        throw error;
    }
}

export default definePlugin({
    name: "PhoenixSwitcher",
    description:
        "Shows Discord's Phoenix switch controls and provides native startup support for the early Phoenix beta.",
    authors: [Devs.JohnClout],
    patches,
    startAt: StartAt.DOMContentLoaded,
    start() {
        setupAbort = new AbortController();
        void runPendingSetup(setupAbort.signal).catch((error) =>
            logger.error("Automatic Phoenix setup failed", error),
        );
    },
    stop() {
        setupAbort?.abort();
    },
    async verifySwitch(result: Promise<unknown>) {
        const status = await result;
        if (status === "started") {
            try {
                const selection = await Native.verifyPhoenixSelection();
                logger.info(`Phoenix launcher selection ${selection}`);
            } catch (error) {
                logger.error("Could not verify the manual Phoenix launcher selection", error);
            }
        }
        return status;
    },
    isManualLocation(location: unknown) {
        return location === "PhoenixClientSetting" || location === "PhoenixSwitch";
    },
});
