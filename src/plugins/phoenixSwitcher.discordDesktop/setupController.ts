/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 PhoenixSwitcher contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export interface PhoenixSetupBridge {
    canInstallPhoenix(): Promise<boolean>;
    isPhoenixInstalled(): Promise<boolean>;
    updatePhoenix(): Promise<unknown>;
    flushStorageData(): Promise<unknown>;
    selectLauncherDistribution(distribution: "phoenix"): Promise<unknown>;
}

export interface PhoenixSetupSession {
    active(): Promise<boolean>;
    report(stage: "installing" | "ready", message: string): Promise<unknown>;
    wait(ms: number): Promise<void>;
}

export async function runPhoenixSetup(bridge: PhoenixSetupBridge, session: PhoenixSetupSession) {
    const ensureActive = async () => {
        if (!(await session.active())) throw new Error("Phoenix setup was cancelled or expired.");
    };
    await ensureActive();
    if (!(await bridge.isPhoenixInstalled())) {
        if (!(await bridge.canInstallPhoenix()))
            throw new Error("This Discord host cannot install Phoenix. Update Discord and retry.");
        await session.report("installing", "Downloading Phoenix through Discord's updater...");
        let installed = false;
        for (let attempt = 0; attempt < 20; attempt++) {
            await ensureActive();
            const result = await bridge.updatePhoenix();
            if (result === "updated") {
                installed = true;
                break;
            }
            if (!["busy", "retry-later", "preempted"].includes(String(result))) {
                throw new Error(`Discord's Phoenix updater returned ${String(result)}.`);
            }
            await session.report(
                "installing",
                "Waiting for Discord's updater to become available...",
            );
            await session.wait(3000);
        }
        if (!installed)
            throw new Error("Discord's updater is still busy. Close other installers and retry.");
    }
    await ensureActive();
    if (!(await bridge.isPhoenixInstalled()))
        throw new Error("Discord did not finish installing Phoenix.");
    await bridge.flushStorageData();
    await ensureActive();
    await bridge.selectLauncherDistribution("phoenix");
    await session.report(
        "ready",
        "Phoenix is installed and selected. Waiting for the native patch...",
    );
}
