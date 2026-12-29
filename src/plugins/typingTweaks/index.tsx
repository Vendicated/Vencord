/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2023 Vendicated and contributors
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
import { getNameColor } from "@plugins/editUsers/data";
import { useUserAvatarURL } from "@plugins/editUsers/images";
import { Devs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { openUserProfile } from "@utils/discord";
import { isNonNullish } from "@utils/guards";
import { areArraysTheSame } from "@utils/react";
import definePlugin, { OptionType } from "@utils/types";
import { Channel, User } from "@vencord/discord-types";
import { AuthenticationStore, Avatar, GuildMemberStore, React, RelationshipStore, TypingStore, UsernameUtils, UserStore, useStateFromStores } from "@webpack/common";
import type { ReactNode } from "react";

import managedStyle from "./style.css?managed";

const cl = classNameFactory("vc-typing-tweaks-");
const settings = definePluginSettings({
    showAvatars: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Show avatars in the typing indicator"
    },
    showRoleColors: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Show role colors in the typing indicator"
    },
    alternativeFormatting: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Show a more useful message when several users are typing"
    }
});

function useTypingUsers(channel: Channel | undefined): User[] {
    const typingUserIds = useStateFromStores(
        [TypingStore, AuthenticationStore, RelationshipStore],
        () => {
            if (channel == null) {
                return [];
            }

            const myId = AuthenticationStore.getId();
            return Object.keys(TypingStore.getTypingUsers(channel.id))
                .filter(id => id && id !== myId && !RelationshipStore.isBlockedOrIgnored(id));
        },
        [channel?.id],
        areArraysTheSame
    );

    return typingUserIds
        .map(id => UserStore.getUser(id))
        .filter(isNonNullish);
}

interface SeveralUsersProps {
    users: User[];
    count: number;
    guildId: string | undefined;
}

export const buildSeveralUsers = ErrorBoundary.wrap(function ({ users, count, guildId }: SeveralUsersProps) {
    return (
        <>
            {users.slice(0, count).map(user => (
                <React.Fragment key={user.id}>
                    <TypingUser user={user} guildId={guildId} />
                    {", "}
                </React.Fragment>
            ))}
            and {count} others are typing...
        </>
    );
}, { noop: true });

interface TypingUserProps {
    user: User;
    guildId: string | undefined;
}

function getDisplayName(user: User, guildId: string | undefined) {
    const nickname = guildId
        ? GuildMemberStore.getNick(guildId, user.id)
        : RelationshipStore.getNickname(user.id);

    return nickname || UsernameUtils.getName(user);
}

const TypingUser = ErrorBoundary.wrap(function TypingUser({ user, guildId }: TypingUserProps) {
    const avatarUrl = useUserAvatarURL(user, guildId, 128);
    const roleColor = guildId ? GuildMemberStore.getMember(guildId, user.id)?.colorString : undefined;

    return (
        <strong
            className={cl("user")}
            role="button"
            onClick={e => {
                e.stopPropagation();
                openUserProfile(user.id);
            }}
            style={{
                color: settings.store.showRoleColors ? getNameColor(user.id, roleColor) ?? roleColor : undefined,
            }}
        >
            {settings.store.showAvatars && (
                <Avatar
                    className={cl("avatar")}
                    size="SIZE_16"
                    src={avatarUrl} />
            )}
            {getDisplayName(user, guildId)}
        </strong>
    );
}, { noop: true });

interface TypingUsersProps {
    channel?: Channel;
    typingUsers?: string[];
    children: ReactNode;
}

function isUserName(child: ReactNode) {
    if (React.isValidElement(child)) {
        return child.type === "strong";
    }

    return child != null && typeof child !== "string";
}

const TypingUsers = ErrorBoundary.wrap(function TypingUsers({ channel, typingUsers, children }: TypingUsersProps) {
    const users = useTypingUsers(channel);
    const guildId = channel?.guild_id;

    if (settings.store.alternativeFormatting && (typingUsers?.length ?? 0) > 3 && users.length > 3) {
        return buildSeveralUsers({ users, count: users.length - 2, guildId });
    }

    if (!Array.isArray(children) || children.filter(isUserName).length > users.length) {
        return children;
    }

    let userIndex = 0;

    return children.map(child => {
        if (!isUserName(child)) {
            return child;
        }

        const user = users[userIndex++];
        return <TypingUser key={user.id} guildId={guildId} user={user} />;
    });
}, { noop: true });

export default definePlugin({
    name: "TypingTweaks",
    description: "Show avatars and role colours in the typing indicator",
    tags: ["Appearance", "Customisation"],
    authors: [Devs.zt, Devs.sadan],
    settings,

    managedStyle,

    patches: [
        {
            find: "#{intl::SEVERAL_USERS_TYPING_STRONG}",
            replacement: {
                match: /"aria-hidden":!0,children:(?=(\i))(?<=\1=.{0,100}?#{intl::MULTIPLE_USERS_TYPING_STRONG}.+?)/,
                replace: "$&$self.renderTypingUsers({channel:arguments[0]?.channel,typingUsers:arguments[0]?.typingUsers,children:$1}),_children:"
            }
        }
    ],

    renderTypingUsers: (props: TypingUsersProps) => <TypingUsers {...props} />
});
