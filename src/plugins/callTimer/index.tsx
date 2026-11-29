/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2022 Vendicated and contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { Devs } from "@utils/constants";
import { useTimer } from "@utils/react";
import { formatDuration } from "@utils/text";
import definePlugin, { OptionType } from "@utils/types";
import { findComponentByCodeLazy } from "@webpack";
import { useStateFromStores, VoiceStateStore } from "@webpack/common";

import alignedChatInputFix from "./alignedChatInputFix.css?managed";

const settings = definePluginSettings({
    format: {
        type: OptionType.SELECT,
        description: "The timer format. This can be any valid moment.js format",
        options: [
            {
                label: "30d 23:00:42",
                value: "stopwatch",
                default: true
            },
            {
                label: "30d 23h 00m 42s",
                value: "human"
            }
        ] as const
    },
    showForAllUsers: {
        type: OptionType.BOOLEAN,
        description: "Show how long each user has been in the voice channel",
        default: false,
        restartNeeded: true
    }
});

const ActivityTimer = findComponentByCodeLazy<{ entry: { start: number; }; textColor: string; }>("a11yTimeStamp", "textTabularNumbers");

function useConnectedAt(channelId: string | null | undefined, userId?: string) {
    const connectedAt = useStateFromStores([VoiceStateStore], () => channelId ? VoiceStateStore.getVoiceStateForChannel(channelId, userId)?.connectedAt : null);
    return connectedAt ? connectedAt * 1000 : null;
}

const UserTimer = ErrorBoundary.wrap(({ channelId, userId }: { channelId: string | null; userId: string; }) => {
    const connectedAt = useConnectedAt(channelId, userId);
    if (!connectedAt) return null;

    return <ActivityTimer entry={{ start: connectedAt }} textColor="text-voice-connected" />;
}, { noop: true });

export default definePlugin({
    name: "CallTimer",
    description: "Adds a timer to vcs",
    tags: ["Voice", "Utility"],
    authors: [Devs.Ven, Devs.acer, Devs.yagiz],
    managedStyle: alignedChatInputFix,
    settings,

    startTime: 0,
    interval: void 0 as NodeJS.Timeout | undefined,

    patches: [
        {
            find: '"RTCConnectionMenu"',
            replacement: {
                match: /("RTCConnectionMenu".{0,300}?lineClamp:1,children:)(\i)(?=,|}\))/,
                replace: "$1[$2,$self.renderTimer({ channelId: this?.props?.channel?.id })]"
            }
        },
        // Add a timer to the icons of each user in voice channel lists
        {
            find: ',"ring")',
            predicate: () => settings.store.showForAllUsers,
            replacement: {
                match: /(\i)\.push\(.{0,300}?stopRinging\((\i),\[(\i)\.id\]\).{0,300}?"ring"\)\)/,
                replace: "$&,$1.push($self.renderUserTimer({ channelId: $2, userId: $3.id }))"
            }
        }
    ],

    renderTimer: ErrorBoundary.wrap(({ channelId }: { channelId: string; }) => {
        const connectedAt = useConnectedAt(channelId);
        // also re-renders every second while connectedAt is used
        const time = useTimer({ deps: [channelId] });

        return (
            <p style={{ margin: 0, fontFamily: "var(--font-code)" }}>
                {formatDuration(connectedAt ? Math.max(0, Date.now() - connectedAt) : time, settings.store.format === "human")}
            </p>
        );
    }, { noop: true }),

    renderUserTimer({ channelId, userId }: { channelId: string | null; userId: string; }) {
        return <UserTimer key="vc-call-timer" channelId={channelId} userId={userId} />;
    },
});
