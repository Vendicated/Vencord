/*
 * Vencord, a Discord client mod
 * Copyright (c) 2023 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import ErrorBoundary from "@components/ErrorBoundary";
import { openUserProfile } from "@utils/discord";
import { classes } from "@utils/misc";
import { areStatesTheSame } from "@utils/react";
import { findComponentByCodeLazy, findCssClassesLazy } from "@webpack";
import { Clickable, PresenceStore, UserStore, useState, useStateFromStores } from "@webpack/common";

// This component is not exported

const PeopleListClasses = findCssClassesLazy("peopleListItem", "activeDivider");
const UserInfo = findComponentByCodeLazy("showAccountIdentifier:", "onlyAnimateOnHoverOrFocus:");
const ActivityStatus = findComponentByCodeLazy('"ActivityStatus"', "hasCustomStatusText:");

export const UserRow = ErrorBoundary.wrap(({ id }: { id: string; }) => {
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
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
        >
            <UserInfo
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
