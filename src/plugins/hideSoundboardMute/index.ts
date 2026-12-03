/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Devs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    hideInCall: {
        type: OptionType.BOOLEAN,
        description: "Hide the soundboard mute badge on avatars in calls",
        default: true,
        restartNeeded: true
    },
    hideInChannelList: {
        type: OptionType.BOOLEAN,
        description: "Hide the soundboard mute icon in the voice channel member list",
        default: true,
        restartNeeded: true
    }
});

export default definePlugin({
    name: "HideSoundboardMute",
    description: "Hides the soundboard mute indicator on users whose soundboard you muted",
    authors: [Devs.javanix],
    settings,

    patches: [
        {
            find: '.displayName="CallTile"',
            predicate: () => settings.store.hideInCall,
            replacement: {
                match: /\i\.\i\.isLocalSoundboardMuted\(\i\)/,
                replace: "false"
            }
        },
        {
            find: "AVATAR_CALL_ICON_STATUS_80:",
            predicate: () => settings.store.hideInCall,
            replacement: {
                match: /\i\.\i\.isLocalSoundboardMuted\(\i\)/,
                replace: "false"
            }
        },
        {
            find: '"ConnectedVoiceUser"',
            predicate: () => settings.store.hideInChannelList,
            replacement: {
                match: /\i\.\i\.isLocalSoundboardMuted\(\i\)/,
                replace: "false"
            }
        }
    ]
});
