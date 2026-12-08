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

import { Heading } from "@components/Heading";
import { Paragraph } from "@components/Paragraph";
import { Span } from "@components/Span";
import { cl } from "@plugins/showHiddenChannels";
import { LazyComponent } from "@utils/lazyReact";
import { classes } from "@utils/misc";
import { formatDurationVerbose } from "@utils/text";
import type { Channel, ForumSortOrder } from "@vencord/discord-types";
import { ChannelFlags, ChannelType, ForumLayout, VideoQualityMode } from "@vencord/discord-types/enums";
import { filters, findCssClassesLazy, mapMangledModuleLazy } from "@webpack";
import {
    ChannelStore,
    Clickable,
    GuildMemberStore,
    Parser,
    PermissionsBits,
    PermissionStore,
    SnowflakeUtils,
    Tooltip,
    useRef,
    UserStore,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";
import type { ReactNode } from "react";

import { PaidChannelBadge, SubscriptionTiers } from "./PaidChannel";

const ChatScrollClasses = findCssClassesLazy("auto", "managedReactiveScroller", "customTheme");

const UserPopoutModule = mapMangledModuleLazy('type:"popout",withMutualGuilds:', {
    UserPopoutWrapper: filters.componentByCode(".getCurrentUser()")
});

const UserPopoutWrapper = LazyComponent(() => UserPopoutModule.UserPopoutWrapper);

// Icon from the modal when clicking a message link you don't have access to view
const HiddenChannelLogo = "/assets/433e3ec4319a9d11b0cbe39342614982.svg";

const ChannelTypeNames: Partial<Record<ChannelType, string>> = {
    [ChannelType.GUILD_TEXT]: "Text",
    [ChannelType.GUILD_ANNOUNCEMENT]: "Announcement",
    [ChannelType.GUILD_FORUM]: "Forum",
    [ChannelType.GUILD_MEDIA]: "Media",
    [ChannelType.GUILD_VOICE]: "Voice",
    [ChannelType.GUILD_STAGE_VOICE]: "Stage"
};

const ForumLayoutNames: Record<ForumLayout, string> = {
    [ForumLayout.DEFAULT]: "Not set",
    [ForumLayout.LIST]: "List",
    [ForumLayout.GRID]: "Gallery"
};

const ForumSortOrderNames: Record<ForumSortOrder, string> = {
    0: "Latest activity",
    1: "Creation date"
};

const VideoQualityModeNames: Record<VideoQualityMode, string> = {
    [VideoQualityMode.AUTO]: "Auto",
    [VideoQualityMode.FULL]: "720p"
};

interface ChannelDetail {
    label: string;
    value: ReactNode;
}

function hasThreads(channel: Channel) {
    return channel.type === ChannelType.GUILD_TEXT
        || channel.type === ChannelType.GUILD_ANNOUNCEMENT
        || channel.isForumLikeChannel();
}

function formatSlowmode(seconds: number | undefined) {
    if (!seconds) {
        return "Off";
    }

    return formatDurationVerbose(seconds, "seconds");
}

function getCategoryName(channel: Channel) {
    if (channel.parent_id == null) {
        return "None";
    }

    const category = ChannelStore.getChannel(channel.parent_id);
    if (category == null || category.hasFlag(ChannelFlags.OBFUSCATED)) {
        return "Hidden Category Name";
    }

    return category.name;
}

function DateWithTooltip({ date }: { date: Date; }) {
    const fullDate = date.toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" });

    return (
        <Tooltip text={fullDate}>
            {tooltipProps => (
                <time {...tooltipProps} dateTime={date.toISOString()}>
                    {date.toLocaleDateString(undefined, { dateStyle: "long" })}
                </time>
            )}
        </Tooltip>
    );
}

function getChannelDetails(channel: Channel) {
    const details: ChannelDetail[] = [];
    const threadName = channel.isForumLikeChannel() ? "post" : "thread";

    details.push({ label: "Category", value: getCategoryName(channel) });

    const createdAt = new Date(SnowflakeUtils.extractTimestamp(channel.id));
    details.push({ label: "Created", value: <DateWithTooltip date={createdAt} /> });

    // Discord only guarantees the id, type, position and parent of obfuscated channels, other settings may be fake or missing
    if (channel.hasFlag(ChannelFlags.OBFUSCATED)) {
        return details;
    }

    // Announcement channels don't support slowmode
    if (channel.type !== ChannelType.GUILD_ANNOUNCEMENT) {
        const slowmodeLabel = channel.isForumLikeChannel() ? "Post slowmode" : "Slowmode";
        details.push({ label: slowmodeLabel, value: formatSlowmode(channel.rateLimitPerUser) });
    }

    if (channel.isForumLikeChannel()) {
        details.push({ label: "Slowmode in posts", value: formatSlowmode(channel.defaultThreadRateLimitPerUser) });
    }

    if (hasThreads(channel)) {
        // Discord falls back to 3 days when the channel doesn't set it
        const autoArchiveMinutes = channel.defaultAutoArchiveDuration ?? 4320;
        details.push({
            label: `Hides inactive ${threadName}s after`,
            value: formatDurationVerbose(autoArchiveMinutes, "minutes")
        });
    }

    if (channel.isForumChannel()) {
        details.push({ label: "Default layout", value: ForumLayoutNames[channel.getDefaultLayout()] });
    }

    if (channel.isForumLikeChannel()) {
        details.push({ label: "Default sort order", value: ForumSortOrderNames[channel.getDefaultSortOrder()] });
    }

    if (channel.isGuildVocal()) {
        // Stage channels are capped at 64 kbps regardless of the stored bitrate
        const bitrate = channel.isGuildStageVoice() ? Math.min(channel.bitrate, 64000) : channel.bitrate;
        details.push({ label: "Bitrate", value: `${Math.round(bitrate / 1000)} kbps` });

        const userLimit = channel.userLimit > 0 ? `${channel.userLimit} users` : "Unlimited";
        details.push({ label: "User limit", value: userLimit });

        const videoQualityMode = channel.videoQualityMode ?? VideoQualityMode.AUTO;
        details.push({ label: "Video quality", value: VideoQualityModeNames[videoQualityMode] });

        // Stage channels don't have a region setting, and null means automatic
        if (channel.isGuildVoice() && channel.rtcRegion !== undefined) {
            details.push({ label: "Region", value: channel.rtcRegion ?? "Automatic" });
        }
    }

    return details;
}

function getChannelTags(channel: Channel) {
    const tags: string[] = [];

    if (channel.nsfw) {
        tags.push("Age-restricted");
    }

    if (channel.hasFlag(ChannelFlags.IS_SPOILER_CHANNEL)) {
        tags.push("Spoiler");
    }

    if (channel.hasFlag(ChannelFlags.REQUIRE_TAG)) {
        tags.push("Posts require a tag");
    }

    return tags;
}

function ChannelHeader({ channel, isHidden }: { channel: Channel; isHidden: boolean; }) {
    const typeName = (ChannelTypeNames[channel.type] ?? "Unknown").toLowerCase();
    const isObfuscated = channel.hasFlag(ChannelFlags.OBFUSCATED);
    const tags = getChannelTags(channel);

    let title = `${isHidden ? "Hidden" : "Locked"} ${typeName} channel`;
    let description = "You don't have access, so Discord hides its name and contents.";

    if (!isObfuscated) {
        title = channel.name;
        description = isHidden
            ? `You don't have access to this ${typeName} channel.`
            : `You don't have permission to connect to this ${typeName} channel.`;
    } else if (!isHidden) {
        description = "You don't have permission to connect to this channel.";
    }

    return (
        <div className={cl("header")}>
            <img className={cl("logo")} src={HiddenChannelLogo} alt="" />

            <Heading tag="h1" className={cl("title")}>{title}</Heading>

            <PaidChannelBadge channel={channel} />

            {!isObfuscated && channel.topic && (
                <Paragraph className={cl("topic")}>
                    {Parser.parseTopic(channel.topic, true, { channelId: channel.id })}
                </Paragraph>
            )}

            <Paragraph size="md" className={cl("description")}>{description}</Paragraph>

            {!isObfuscated && tags.length > 0 && (
                <div className={cl("tags")}>
                    {tags.map(tag => (
                        <Span key={tag} size="xs" weight="semibold" defaultColor={false} className={cl("tag")}>
                            {tag}
                        </Span>
                    ))}
                </div>
            )}
        </div>
    );
}

function ConnectedUser({ userId, guildId }: { userId: string; guildId: string; }) {
    const user = useStateFromStores([UserStore], () => UserStore.getUser(userId));
    const nick = useStateFromStores([GuildMemberStore], () => GuildMemberStore.getNick(guildId, userId));

    const rowRef = useRef<HTMLElement>(null);

    const name = nick ?? user?.globalName ?? user?.username ?? "Unknown user";
    const avatarUrl = user?.getAvatarURL(guildId, 40);

    return (
        <UserPopoutWrapper targetElementRef={rowRef} userId={userId} guildId={guildId} position="right" clickTrap>
            {(popoutProps: any) => (
                <Clickable {...popoutProps} innerRef={rowRef} className={cl("user")}>
                    {avatarUrl != null && <img className={cl("user-avatar")} src={avatarUrl} alt="" />}
                    <Span size="md" weight="medium" className={cl("user-name")}>{name}</Span>
                </Clickable>
            )}
        </UserPopoutWrapper>
    );
}

function ConnectedUsers({ channel }: { channel: Channel; }) {
    const userIds = useStateFromStores(
        [VoiceStateStore],
        () => Object.keys(VoiceStateStore.getVoiceStatesForChannel(channel.id) ?? {}),
        [channel.id],
        (oldIds, newIds) => oldIds.length === newIds.length && oldIds.every((id, index) => id === newIds[index])
    );

    return (
        <section className={cl("section")}>
            <Heading tag="h2" size="md" weight="semibold" className={cl("section-title")}>
                Connected{userIds.length > 0 && ` - ${userIds.length}`}
            </Heading>

            {userIds.length === 0
                ? <Paragraph size="sm" className={cl("empty")}>Nobody is connected right now.</Paragraph>
                : (
                    <div className={cl("users")}>
                        {userIds.map(userId => <ConnectedUser key={userId} userId={userId} guildId={channel.guild_id} />)}
                    </div>
                )
            }
        </section>
    );
}

function ChannelDetails({ channel }: { channel: Channel; }) {
    const details = getChannelDetails(channel);

    return (
        <section className={cl("section")}>
            <Heading tag="h2" size="md" weight="semibold" className={cl("section-title")}>Details</Heading>

            <dl className={cl("details")}>
                {details.map(({ label, value }) => (
                    <div key={label} className={cl("detail")}>
                        <dt className={cl("detail-label")}>
                            <Span size="xs" weight="medium" defaultColor={false}>{label}</Span>
                        </dt>
                        <dd className={cl("detail-value")}>
                            <Span weight="medium">{value}</Span>
                        </dd>
                    </div>
                ))}
            </dl>
        </section>
    );
}

export function HiddenChannelLockScreen({ channel }: { channel: Channel; }) {
    const isHidden = !PermissionStore.can(PermissionsBits.VIEW_CHANNEL, channel);
    const scrollerClasses = classes(
        ChatScrollClasses.auto,
        ChatScrollClasses.customTheme,
        ChatScrollClasses.managedReactiveScroller
    );

    return (
        <div className={scrollerClasses}>
            <div className={cl("container")}>
                <ChannelHeader channel={channel} isHidden={isHidden} />
                {channel.isGuildVocal() && <ConnectedUsers channel={channel} />}
                <ChannelDetails channel={channel} />
                <SubscriptionTiers channel={channel} />
            </div>
        </div>
    );
}
