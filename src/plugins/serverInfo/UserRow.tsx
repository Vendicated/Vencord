/*
 * Vencord, a Discord client mod
 * Copyright (c) 2023 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import ErrorBoundary from "@components/ErrorBoundary";
import { openUserProfile } from "@utils/discord";
import { classes } from "@utils/misc";
import { areStatesTheSame } from "@utils/react";
import { findByPropsLazy, findComponentByCodeLazy, findCssClassesLazy } from "@webpack";
import { Clickable, PresenceStore, SelectedChannelStore, UserStore, useState, useStateFromStores } from "@webpack/common";

const UserMention = findByPropsLazy("handleUserContextMenu", "react");

const PeopleListClasses = findCssClassesLazy("peopleListItem", "activeDivider");
const UserInfo = findComponentByCodeLazy("showAccountIdentifier:", "onlyAnimateOnHoverOrFocus:");
const ActivityStatus = findComponentByCodeLazy('"ActivityStatus"', "hasCustomStatusText:");

interface UserRowProps {
    id: string;
    guildId: string;
}

export const UserRow = ErrorBoundary.wrap(({ id, guildId }: UserRowProps) => {
    const [hovered, setHovered] = useState(false);
    const { user, status, isMobile, activities } = useStateFromStores(
        [UserStore, PresenceStore],
        () => ({
            user: UserStore.getUser(id),
            status: PresenceStore.getStatus(id),
            isMobile: PresenceStore.isMobileOnline(id),
            activities: PresenceStore.getActivities(id)
        }),
        [id],
        areStatesTheSame
    );

    if (!user) {
        return null;
    }

    return (
        <Clickable
            className={classes(PeopleListClasses.peopleListItem, "vc-gp-user-row")}
            onClick={() => openUserProfile(id)}
            onContextMenu={event => {
                const channelId = SelectedChannelStore.getChannelId(guildId);
                UserMention.handleUserContextMenu(user, channelId, guildId, event);
            }}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
        >
            <UserInfo
                className="vc-gp-user-info"
                user={user}
                status={status}
                isMobile={isMobile}
                hovered={hovered}
                showAccountIdentifier
                subText={<ActivityStatus user={user} activities={activities} />}
            />
        </Clickable>
    );
}, { noop: true });
