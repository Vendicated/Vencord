/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings, Settings } from "@api/Settings";
import { Devs } from "@utils/constants";
import { confirmAction } from "@utils/discord";
import { Logger } from "@utils/Logger";
import definePlugin, { StartAt } from "@utils/types";
import { filters, findStoreLazy, onceReady, waitFor } from "@webpack";
import { AuthenticationStore, SettingsRouter } from "@webpack/common";

const logger = new Logger("BlockPhoenix");
const ApexExperimentStore = findStoreLazy("ApexExperimentStore");

const settings = definePluginSettings({}).withPrivateSettings<{
    shownPhoenixNotice?: boolean;
}>();

async function showPhoenixNotice() {
    // Our patch disables the install experiment, so check the original assignment.
    const [, assignment] = ApexExperimentStore.getConfigEvaluationAndAssignment(
        "user", AuthenticationStore.getId(), "2026-11-phoenix-install"
    );
    if (assignment?.variantId !== 1 || assignment.useAsEligibility) return;

    // Discord can load the rollout module after CONNECTION_OPEN.
    const getRolloutClient = await new Promise<(location: string) => string | null>(resolve => {
        waitFor(filters.byCode("forcedClient:", ".ownerId", ".client"), resolve);
    });
    if (getRolloutClient("AutoUpdateManager") !== "phoenix") return;
    if (!await window.DiscordNative?.app.canInstallPhoenix?.()) return;

    const openSettings = await confirmAction({
        title: "Vencord disabled Discord Phoenix",
        subtitle: (
            <>
                Discord was going to switch you to their new client, but Vencord doesn't work there.
                If you want to use Phoenix, uninstall Vencord or turn off <strong>Block Discord Phoenix</strong> in Vencord settings.
            </>
        ),
        cancelText: "Got it",
        confirmText: "Open Vencord Settings",
        variant: "primary"
    });

    settings.store.shownPhoenixNotice = true;
    if (openSettings) {
        await SettingsRouter.openUserSettings("vencord_main_panel");
    }
}

export default definePlugin({
    name: "BlockPhoenix",
    description: "Stop Discord from switching to Phoenix, which isn't supported by Vencord",
    authors: [Devs.Ven],
    enabledByDefault: true,
    startAt: StartAt.DOMContentLoaded,
    settings,

    patches: [
        {
            find: "2026-11-phoenix-install",
            predicate: () => Settings.blockPhoenix,
            replacement: {
                match: /(?<=name:"2026-11-phoenix-install",.{0,200}?enabled:)(?:!0|true)/,
                replace: "false"
            }
        }
    ],

    start() {
        if (!Settings.blockPhoenix) return;

        // Discord may have already selected Phoenix for the next launch.
        window.DiscordNative?.app.selectLauncherDistribution?.("app")
            .catch((err: Error) => logger.warn("Failed to select classic Discord", err));

        if (!settings.store.shownPhoenixNotice) {
            onceReady.then(showPhoenixNotice)
                .catch(err => logger.warn("Failed to check the Phoenix rollout", err));
        }
    }
});
