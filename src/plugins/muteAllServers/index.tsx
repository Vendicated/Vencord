/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./style.css";

import { addServerListElement, removeServerListElement, ServerListRenderPosition } from "@api/ServerList";
import { TextButton } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Devs } from "@utils/constants";
import { confirmAction } from "@utils/discord";
import { sleep } from "@utils/misc";
import definePlugin from "@utils/types";
import { findByPropsLazy } from "@webpack";
import { GuildStore, showToast, UserGuildSettingsStore } from "@webpack/common";

const NotificationSettings = findByPropsLazy("updateGuildNotificationSettings");

let busy = false;

async function muteAll() {
    if (busy) return;

    // Temporarily muted servers are included, so they stay muted once their timer runs out
    const guilds = GuildStore.getGuildsArray().filter(({ id }) =>
        !UserGuildSettingsStore.isMuted(id) || UserGuildSettingsStore.getMuteConfig(id)?.end_time
    );

    if (!guilds.length) {
        showToast({ text: "All servers are already muted." });
        return;
    }

    busy = true;
    try {
        const confirmed = await confirmAction({
            title: "Mute all servers?",
            subtitle: `${guilds.length} servers will be muted until you unmute them.`,
            confirmText: "Mute All"
        });
        if (!confirmed) return;

        let failed = 0;
        for (const { id } of guilds) {
            try {
                await NotificationSettings.updateGuildNotificationSettings(id, {
                    muted: true,
                    mute_config: { selected_time_window: -1, end_time: null }
                });
            } catch {
                failed++;
            }
            await sleep(350);
        }

        showToast({
            text: failed
                ? `Muted ${guilds.length - failed} servers, ${failed} failed.`
                : `Muted ${guilds.length} servers.`,
            variant: failed ? "critical" : "success"
        });
    } finally {
        busy = false;
    }
}

const MuteAllButton = () => (
    <TextButton
        variant="secondary"
        onClick={muteAll}
        className="vc-mas-button"
    >
        Mute All
    </TextButton>
);

export default definePlugin({
    name: "MuteAllServers",
    description: "Adds a button to the server list that mutes all your servers at once",
    tags: ["Notifications", "Shortcuts"],
    authors: [Devs.rahmibabapro],
    dependencies: ["ServerListAPI"],

    renderMuteAllButton: ErrorBoundary.wrap(MuteAllButton, { noop: true }),

    start() {
        addServerListElement(ServerListRenderPosition.Above, this.renderMuteAllButton);
    },

    stop() {
        removeServerListElement(ServerListRenderPosition.Above, this.renderMuteAllButton);
    }
});
