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

import "./style.css";

import { definePluginSettings } from "@api/Settings";
import { Card } from "@components/Card";
import ErrorBoundary from "@components/ErrorBoundary";
import { Flex } from "@components/Flex";
import { Heading } from "@components/Heading";
import { Link } from "@components/Link";
import { Paragraph } from "@components/Paragraph";
import { Devs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { classes } from "@utils/misc";
import definePlugin, { OptionType } from "@utils/types";
import type { Channel } from "@vencord/discord-types";
import { findCssClassesLazy } from "@webpack";
import { ChannelStore, PermissionsBits, PermissionStore, SelectedChannelStore, Tooltip, VoiceStateStore } from "@webpack/common";

import { HiddenChannelLockScreen } from "./components/HiddenChannelLockScreen";

export const cl = classNameFactory("vc-shc-");

const ChannelListClasses = findCssClassesLazy("modeSelected", "modeMuted", "unread", "icon");

const enum ShowMode {
    LockIcon,
    HiddenIconWithMutedStyle
}

const enum ChannelFilter {
    All,
    VoiceChannels,
    VoiceChannelsWithUsers
}

export const settings = definePluginSettings({
    channelFilter: {
        description: "Which hidden channels to show. Other hidden channels only show their name and topic if Discord didn't hide them, but in voice channels you can still see who's connected.",
        type: OptionType.SELECT,
        options: [
            { label: "All hidden channels", value: ChannelFilter.All, default: true },
            { label: "Only voice and stage channels", value: ChannelFilter.VoiceChannels },
            { label: "Only voice and stage channels with users connected", value: ChannelFilter.VoiceChannelsWithUsers },
        ],
        restartNeeded: true
    },
    showMode: {
        description: "The mode used to display hidden channels.",
        type: OptionType.SELECT,
        options: [
            { label: "Plain style with Lock Icon instead", value: ShowMode.LockIcon, default: true },
            { label: "Muted style with hidden eye icon on the right", value: ShowMode.HiddenIconWithMutedStyle },
        ],
        restartNeeded: true
    }
});

interface GuildChannelEntry {
    channel: Channel;
    comparator: number;
}

type GuildChannelGroups = Record<string | number, GuildChannelEntry[] | string | number>;

// Discord adds a fake "Uncategorized" category entry for channels without a parent
function isUncategorizedPlaceholder(entry: GuildChannelEntry) {
    return entry.channel.id === "null" && entry.channel.name === "Uncategorized" && entry.comparator === -1;
}

type ChannelTarget = Channel | { channelId: string | null | undefined; } | null | undefined;

const StaticRouteChannelIds = new Set(["browse", "customize", "guide"]);

function resolveChannel(target: ChannelTarget) {
    if (target == null || !("channelId" in target)) {
        return target;
    }

    if (target.channelId == null) {
        return undefined;
    }

    return ChannelStore.getChannel(target.channelId);
}

function hasConnectedUsers(channel: Channel) {
    const voiceStates = VoiceStateStore.getVoiceStatesForChannel(channel.id);
    return voiceStates != null && Object.keys(voiceStates).length > 0;
}

function matchesChannelFilter(channel: Channel) {
    switch (settings.store.channelFilter) {
        case ChannelFilter.VoiceChannels:
            return channel.isGuildVocal();
        case ChannelFilter.VoiceChannelsWithUsers:
            return channel.isGuildVocal() && hasConnectedUsers(channel);
        default:
            return true;
    }
}

export default definePlugin({
    name: "ShowHiddenChannels",
    description: "Shows hidden channels. Discord heavily limited this functionality. More info in the plugin settings.",
    tags: ["Servers", "Utility"],
    authors: [Devs.BigDuck, Devs.AverageReactEnjoyer, Devs.D3SOX, Devs.Ven, Devs.Nuckyz, Devs.Nickyux, Devs.Rini],
    settings,

    settingsAboutComponent() {
        return (
            <Card variant="danger">
                <Flex flexDirection="column" gap="0.5em">
                    <Heading tag="h3">Limited Functionality</Heading>
                    <Paragraph>
                        Discord patched most of this plugin's functionality (<Link href="https://docs.discord.com/developers/change-log#channel-obfuscation-for-users-and-bots">read their announcement</Link>).
                        Hidden channels now show up as "No Access" instead, and seeing things like the name, topic, or people with access is no longer possible.
                    </Paragraph>
                    <Paragraph>
                        There is nothing we can do to fix this. However, you can still know that channels exist and see who's connected to private voice channels.
                    </Paragraph>
                </Flex>
            </Card>
        );
    },

    patches: [
        {
            // RenderLevel defines if a channel is hidden, collapsed in category, visible, etc
            // Render hidden channels like normal ones by replacing the permission checks that hide them
            find: '"placeholder-channel-id"',
            replacement: [
                {
                    match: /(?<=if\(!)\i\.\i\.can\(\i\.\i\.VIEW_CHANNEL,this\.record\)(?=\){if\(this\.id===)/,
                    replace: "$self.canShowInChannelList(this?.record)"
                },
                {
                    match: /(?<=return )\i\.\i\.can\(\i\.\i\.VIEW_CHANNEL,this\.record\)(?=\?{renderLevel:)/,
                    replace: "$self.canShowInChannelList(this?.record)"
                },
                {
                    match: /(getRenderLevel\(\i\){.{0,50}?return!)\i\.\i\.can\(\i\.\i\.VIEW_CHANNEL,this\.record\)/,
                    replace: "$1$self.canShowInChannelList(this?.record)"
                }
            ]
        },
        {
            find: "VoiceChannel, transitionTo: Channel does not have a guildId",
            replacement: [
                {
                    // Do not show confirmation to join a voice channel when already connected to another if clicking on a hidden voice channel
                    match: /(?<=getIgnoredUsersForVoiceChannel\((\i)\.id\)[^;]{0,300}?;return\()/,
                    replace: (_, channel) => `!$self.isHiddenChannel(${channel})&&`
                },
                {
                    // Prevent Discord from trying to connect to hidden voice channels
                    match: /(?=\|\|\i\.\i\.selectVoiceChannel\((\i)\.id\))/,
                    replace: (_, channel) => `||$self.isHiddenChannel(${channel})`
                },
                {
                    // Make Discord show inside the channel if clicking on a hidden or locked channel
                    match: /!__OVERLAY__&&\((?<=selectVoiceChannel\((\i)\.id\).+?)/,
                    replace: (m, channel) => `${m}$self.isHiddenChannel(${channel},true)||`
                }
            ]
        },
        {
            find: ".AUDIENCE),{isSubscriptionGated",
            replacement: {
                // Prevent Discord from trying to connect to hidden stage channels
                match: /(\i)\.isRoleSubscriptionTemplatePreviewChannel\(\)/,
                replace: (m, channel) => `${m}||$self.isHiddenChannel(${channel})`
            }
        },
        {
            find: 'tutorialId:"instant-invite"',
            replacement: [
                // Render null instead of the buttons if the channel is hidden
                ...[
                    "renderEditButton",
                    "renderInviteButton",
                ].map(func => ({
                    match: new RegExp(String.raw`${func}\(\i?\){`, "g"), // Global because Discord has multiple declarations of the same functions
                    replace: "$&if($self.isHiddenChannel(this?.props?.channel))return null;"
                }))
            ]
        },
        {
            find: "VoiceChannel.renderPopout: There must always be something to render",
            replacement: {
                // Render null instead of the open chat button if the channel is hidden
                match: /renderOpenChatButton=\(\)=>{/g, // Global because both voice and stage channel items declare it
                replace: "$&if($self.isHiddenChannel(this?.props?.channel))return null;"
            }
        },
        {
            find: "#{intl::CHANNEL_TOOLTIP_DIRECTORY}",
            predicate: () => settings.store.showMode === ShowMode.LockIcon,
            replacement: {
                // Lock Icon
                match: /(?<=(\i)\.isNSFW\(\);)switch\(\i\.type\).{0,15}\.GUILD_ANNOUNCEMENT/,
                replace: (m, channel) => `if($self.isHiddenChannel(${channel}))return $self.LockIcon;${m}`
            }
        },
        {
            find: ".CHANNEL(void 0===",
            predicate: () => settings.store.showMode === ShowMode.HiddenIconWithMutedStyle,
            replacement: [
                // Make the channel appear as muted if it's hidden
                {
                    match: /Children\.count.+?;(?=return\(0,\i\.jsxs?\)\(\i\.\i,{focusTarget:)(?<={channel:(\i),name:\i,muted:(\i).+?;)/,
                    replace: (m, channel, muted) => `${m}${muted}=$self.isHiddenChannel(${channel})?true:${muted};`
                },
                // Add the hidden eye icon if the channel is hidden
                {
                    match: /\.Children\.count.+?:null(?<=,channel:(\i).+?)/,
                    replace: (m, channel) => `${m},$self.isHiddenChannel(${channel})?$self.HiddenChannelIcon():null`
                },
                // Make voice channels also appear as muted if they are muted
                {
                    match: /(?<=\?\i\.\i:\i\.\i,)(.{0,150}?)if\((\i)(?:\)return |\?)(\i\.MUTED)/,
                    replace: (_, otherClasses, isMuted, mutedClassExpression) => `${isMuted}?${mutedClassExpression}:"",${otherClasses}if(${isMuted})return ""`
                }
            ]
        },
        {
            // Hide the unreads box for hidden channels. The new and old versions of it are in the same module
            find: '"ChannelListUnreadsStore"',
            replacement: [
                {
                    // Make the state of both versions not include hidden channels
                    match: /(?<=\.id\)\))(?=&&\(0,\i\.\i\)\((\i)\))/g,
                    replace: (_, channel) => `&&!$self.isHiddenChannel(${channel})`
                },
                {
                    // Make the old version not visible for hidden channels
                    match: /(?<=!0\))(?=&&\(0,\i\.\i\)\((\i\.record)\))/,
                    replace: (_, channel) => `&&!$self.isHiddenChannel(${channel})`
                }
            ]
        },
        {
            // Render the same lock screen and bare header for every type of hidden channel
            find: "Missing channel in Channel.renderHeaderToolbar",
            replacement: [
                {
                    // Render the chat view instead of the voice or stage call
                    match: /shouldRenderCall\(\){/,
                    replace: "$&if($self.shouldShowLockScreen(this?.props?.channel))return false;"
                },
                {
                    // Hide the announcement follow button
                    match: /renderFollowButton=\(\)=>{/,
                    replace: "$&if($self.shouldShowLockScreen(this?.props?.channel))return null;"
                },
                {
                    // Remove all header toolbar buttons, both desktop and mobile
                    match: /"Missing channel in Channel\.renderHeaderToolbar"\);let (\i)=\[\];/g,
                    replace: (m, toolbar) => `${m}if($self.shouldShowLockScreen(this?.props?.channel))return ${toolbar};`
                },
                {
                    match: /hideSearch:(\i)\.isDirectory\(\)/,
                    replace: (m, channel) => `${m}||$self.shouldShowLockScreen(${channel})`
                },
                {
                    match: /renderSidebar\(\){/,
                    replace: "$&if($self.shouldShowLockScreen(this?.props?.channel))return null;"
                },
                {
                    match: /renderChat\(\){/,
                    replace: "$&if($self.shouldShowLockScreen(this?.props?.channel))return $self.HiddenChannelLockScreen({channel:this?.props?.channel});"
                }
            ]
        },
        {
            find: '"MessageManager"',
            replacement: {
                // Avoid trying to fetch messages from hidden channels
                match: /forceFetch:\i,isPreload:.+?}=\i;(?=.+?getChannel\((\i)\))/,
                replace: (m, channelId) => `${m}if($self.isHiddenChannel({channelId:${channelId}}))return;`
            }
        },
        {
            find: "loadThreadsBulk:",
            replacement: {
                // On startup Discord tries to fetch the selected channel as a thread before guild channels are loaded.
                // The fetch fails for hidden channels, so don't delete them, otherwise Discord redirects away from them
                match: /(?<=\i\[(\i)\]={type:"NOT_FOUND"}),(?=\i\.\i\.dispatch\({type:"CHANNEL_DELETE")/,
                replace: (_, channelId) => `,$self.isHiddenChannel({channelId:${channelId}})||`
            }
        },
        {
            find: '"alt+shift+down"',
            replacement: {
                // Patch keybind handlers so you can't accidentally jump to hidden channels
                match: /(?<=getChannel\(\i\);return null!=(\i))(?=.{0,200}?>0\)&&\(0,\i\.\i\)\(\i\))/,
                replace: (_, channel) => `&&!$self.isHiddenChannel(${channel})`
            }
        },
        {
            find: ".APPLICATION_STORE&&null!=",
            replacement: {
                // Patch keybind handlers so you can't accidentally jump to hidden channels
                match: /getState\(\)\.channelId.+?(?=\.map\(\i=>\i\.id)/,
                replace: "$&.filter(e=>!$self.isHiddenChannel(e))"
            }
        },
        {
            // Make the chat input bar channel autocomplete contain hidden channels
            find: ",queryStaticRouteChannels(",
            replacement: [
                {
                    // Make the getChannels call to GuildChannelStore return hidden channels
                    match: /getChannels\(\i(?=\)\[\i\]\)\.map\()/,
                    replace: "$&,true"
                },
                {
                    // Skip the permission check for hidden channels allowed by the channel filter
                    match: /(?<=\)\((\i)\.type\))(?=&&!\i\.\i\.can\()/,
                    replace: (_, channel) => `&&!$self.canMentionHiddenChannel(${channel})`
                }
            ]
        },
        {
            find: "\"^/guild-stages/(\\\\d+)(?:/)?(\\\\d+)?\"",
            replacement: {
                // Make mentions of hidden channels work
                match: /\i\.\i\.can\(\i\.\i\.VIEW_CHANNEL,\i\)/,
                replace: "true"
            },
        },
        {
            find: ",openChatWithoutConnecting:",
            replacement: {
                // Show inside voice channel instead of trying to join them when clicking on a channel mention
                match: /(getChannel\(\i\);if\(null!=(\i))(?=&&.{0,100}?selectVoiceChannel)/,
                replace: (_, prefix, channel) => `${prefix}&&!$self.isHiddenChannel(${channel})`
            }
        },
        {
            find: '"GuildChannelStore"',
            replacement: [
                {
                    // Make GuildChannelStore contain hidden channels
                    match: /isChannelGated\(.+?\)(?=&&)/,
                    replace: m => `${m}&&false`
                },
                {
                    // Filter hidden channels from GuildChannelStore.getChannels unless told otherwise
                    match: /(?<=getChannels\(\i)(\){.*?)return (.+?)}/,
                    replace: (_, rest, channels) => `,shouldIncludeHidden${rest}return $self.resolveGuildChannels(${channels},shouldIncludeHidden??arguments[0]==="@favorites");}`
                },
            ]
        },
        {
            find: "GuildTooltip - ",
            replacement: {
                // Make GuildChannelStore.getChannels return hidden channels
                match: /getChannels\(\i(?=\))/,
                replace: "$&,true"
            }
        },
        {
            find: '"NowPlayingViewStore"',
            replacement: {
                // Make active now voice states on hidden channels
                match: /(getVoiceStateForUser.{0,150}?)&&\i\.\i\.canWithPartialContext.{0,20}VIEW_CHANNEL.+?}\)(?=\?)/,
                replace: "$1"
            }
        }
    ],

    isHiddenChannel(target: ChannelTarget, checkConnect = false) {
        try {
            const channel = resolveChannel(target);
            if (channel == null || channel.isPrivate() || StaticRouteChannelIds.has(channel.id)) {
                return false;
            }

            if (!PermissionStore.can(PermissionsBits.VIEW_CHANNEL, channel)) {
                return true;
            }

            return checkConnect && channel.isGuildVocal() && !PermissionStore.can(PermissionsBits.CONNECT, channel);
        } catch (e) {
            return false;
        }
    },

    canShowInChannelList(channel: Channel | undefined) {
        try {
            if (channel == null) {
                return false;
            }

            return !this.isHiddenChannel(channel) || matchesChannelFilter(channel);
        } catch (e) {
            return true;
        }
    },

    canMentionHiddenChannel(channel: Channel | undefined) {
        try {
            if (channel == null) {
                return false;
            }

            return this.isHiddenChannel(channel) && matchesChannelFilter(channel);
        } catch (e) {
            return false;
        }
    },

    shouldShowLockScreen(channel: Channel | undefined) {
        try {
            // Someone with permissions can move us into a locked voice channel, so render the call there
            if (channel?.id === SelectedChannelStore.getVoiceChannelId()) {
                return false;
            }

            return this.isHiddenChannel(channel, true);
        } catch (e) {
            return false;
        }
    },

    resolveGuildChannels(channelGroups: GuildChannelGroups, shouldIncludeHidden: boolean) {
        try {
            if (shouldIncludeHidden) {
                return channelGroups;
            }

            const isVisibleEntry = (entry: GuildChannelEntry) => {
                if (isUncategorizedPlaceholder(entry) || entry.channel.id === null) {
                    return true;
                }

                return !this.isHiddenChannel(entry.channel);
            };

            const visibleChannelGroups: GuildChannelGroups = {};

            for (const [groupKey, groupValue] of Object.entries(channelGroups)) {
                if (Array.isArray(groupValue)) {
                    visibleChannelGroups[groupKey] = groupValue.filter(isVisibleEntry);
                } else {
                    visibleChannelGroups[groupKey] = groupValue;
                }
            }

            return visibleChannelGroups;
        } catch (e) {
            return channelGroups;
        }
    },

    HiddenChannelLockScreen: ErrorBoundary.wrap(HiddenChannelLockScreen),

    LockIcon: ErrorBoundary.wrap(() => (
        <svg
            className={ChannelListClasses.icon}
            height="18"
            width="20"
            viewBox="0 0 24 24"
            aria-hidden={true}
            role="img"
        >
            <path fill="currentcolor" fillRule="evenodd" d="M17 11V7C17 4.243 14.756 2 12 2C9.242 2 7 4.243 7 7V11C5.897 11 5 11.896 5 13V20C5 21.103 5.897 22 7 22H17C18.103 22 19 21.103 19 20V13C19 11.896 18.103 11 17 11ZM12 18C11.172 18 10.5 17.328 10.5 16.5C10.5 15.672 11.172 15 12 15C12.828 15 13.5 15.672 13.5 16.5C13.5 17.328 12.828 18 12 18ZM15 11H9V7C9 5.346 10.346 4 12 4C13.654 4 15 5.346 15 7V11Z" />
        </svg>
    ), { noop: true }),

    HiddenChannelIcon: ErrorBoundary.wrap(() => (
        <Tooltip text="Hidden Channel">
            {({ onMouseLeave, onMouseEnter }) => (
                <svg
                    onMouseLeave={onMouseLeave}
                    onMouseEnter={onMouseEnter}
                    className={classes(ChannelListClasses.icon, cl("hidden-channel-icon"))}
                    width="24"
                    height="24"
                    viewBox="0 0 24 24"
                    aria-hidden={true}
                    role="img"
                >
                    <path fill="currentcolor" fillRule="evenodd" d="m19.8 22.6-4.2-4.15q-.875.275-1.762.413Q12.95 19 12 19q-3.775 0-6.725-2.087Q2.325 14.825 1 11.5q.525-1.325 1.325-2.463Q3.125 7.9 4.15 7L1.4 4.2l1.4-1.4 18.4 18.4ZM12 16q.275 0 .512-.025.238-.025.513-.1l-5.4-5.4q-.075.275-.1.513-.025.237-.025.512 0 1.875 1.312 3.188Q10.125 16 12 16Zm7.3.45-3.175-3.15q.175-.425.275-.862.1-.438.1-.938 0-1.875-1.312-3.188Q13.875 7 12 7q-.5 0-.938.1-.437.1-.862.3L7.65 4.85q1.025-.425 2.1-.638Q10.825 4 12 4q3.775 0 6.725 2.087Q21.675 8.175 23 11.5q-.575 1.475-1.512 2.738Q20.55 15.5 19.3 16.45Zm-4.625-4.6-3-3q.7-.125 1.288.112.587.238 1.012.688.425.45.613 1.038.187.587.087 1.162Z" />
                </svg>
            )}
        </Tooltip>
    ), { noop: true })
});
