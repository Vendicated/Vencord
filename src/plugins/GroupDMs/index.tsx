/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import ErrorBoundary from "@components/ErrorBoundary";
import { Text } from "@components/Text";
import { Devs } from "@utils/constants";
import { classes } from "@utils/misc";
import definePlugin from "@utils/types";
import { Channel } from "@vencord/discord-types";
import {
    extractAndLoadChunksLazy,
    findByCodeLazy,
    findByPropsLazy,
    findComponentByCodeLazy,
    findCssClassesLazy,
    findExportedComponentLazy,
    mapMangledModuleLazy
} from "@webpack";
import {
    Avatar,
    ChannelStore,
    Clickable,
    ContextMenuApi,
    IconUtils,
    RelationshipStore,
    ScrollerThin,
    useMemo,
    UserStore,
    useState,
    useStateFromStores
} from "@webpack/common";

const GROUP_DMS_ROUTE = "/group-dms";

const LinkButton = findComponentByCodeLazy("showHoverGradient", "backgroundImageSrc");
const HeaderBar = findByCodeLazy("HEADER_BAR", "isAuthenticated");
const SearchBar = findComponentByCodeLazy('role:"searchbox"', "MagnifyingGlassIcon", "clearable");
const ActionButton = findComponentByCodeLazy("actionType", "shouldHighlight", "ariaLabelMessage");
const computeChannelName = findByCodeLazy("isProvisional", "GUILD_CATEGORY", "GROUP_DM");
const SelectedChannelActionCreators = findByPropsLazy("selectPrivateChannel");

const GroupIcon = findExportedComponentLazy("GroupIcon");
const ChatIcon = findExportedComponentLazy("ChatIcon");
const MoreVerticalIcon = findExportedComponentLazy("MoreVerticalIcon");

const FriendsClasses = findCssClassesLazy("container", "peopleColumn", "tabBody");
const PeopleListClasses = findCssClassesLazy("peopleList", "searchBar", "sectionTitle", "emptyStateContainer");
const PeopleListItemClasses = findCssClassesLazy("peopleListItem", "active", "divider", "rowContent");
const FriendRowClasses = findCssClassesLazy("listItemContents", "actions", "friendAnniversaryRow");
const UserInfoClasses = findCssClassesLazy("userInfo", "avatar", "text", "username", "subtext", "hovered");

const loadGroupDMContextMenu = extractAndLoadChunksLazy(["DM_LIST_RIGHT_CLICK_MENU_SHOWN", "isMultiUserDM()"]);
const GroupDMContextMenuModule = mapMangledModuleLazy('navId:"gdm-context"', {
    GroupDMContextMenu: m => typeof m === "function"
});

function matchesQuery(channel: Channel, query: string) {
    if (!query) return true;
    const lower = query.toLowerCase();
    if (computeChannelName(channel, UserStore, RelationshipStore).toLowerCase().includes(lower)) return true;

    return channel.recipients.some(id => {
        const user = UserStore.getUser(id);
        if (!user) return false;
        const nick = RelationshipStore.getNickname(id);
        return (
            user.username.toLowerCase().includes(lower) ||
            user.globalName?.toLowerCase().includes(lower) ||
            nick?.toLowerCase().includes(lower)
        );
    });
}

function openGroupMenu(e: React.MouseEvent, channel: Channel) {
    e.preventDefault();
    e.stopPropagation();
    ContextMenuApi.openContextMenuLazy(e, async () => {
        await loadGroupDMContextMenu();
        const { GroupDMContextMenu } = GroupDMContextMenuModule;
        return props => <GroupDMContextMenu {...props} channel={channel} selected={false} />;
    });
}

function GroupDMRow({ channel }: { channel: Channel; }) {
    const [hovered, setHovered] = useState(false);
    const name = computeChannelName(channel, UserStore, RelationshipStore);
    const memberCount = channel.recipients.length + 1;
    const iconUrl = IconUtils.getChannelIconURL({ id: channel.id, icon: channel.icon, size: 32 });
    const openChannel = () => SelectedChannelActionCreators.selectPrivateChannel(channel.id);

    return (
        <>
            <div className={PeopleListItemClasses.divider} />
            <Clickable
                role="listitem"
                className={PeopleListItemClasses.peopleListItem}
                onMouseEnter={() => setHovered(true)}
                onMouseLeave={() => setHovered(false)}
                onClick={openChannel}
                onContextMenu={e => openGroupMenu(e, channel)}
            >
                <div className={PeopleListItemClasses.rowContent}>
                    <div className={FriendRowClasses.listItemContents}>
                        <div className={classes(UserInfoClasses.userInfo, hovered && UserInfoClasses.hovered)}>
                            <Avatar
                                src={iconUrl}
                                size="SIZE_32"
                                aria-label={name}
                                className={UserInfoClasses.avatar}
                            />
                            <div className={UserInfoClasses.text}>
                                <span className={UserInfoClasses.username}>{name}</span>
                                <div className={UserInfoClasses.subtext}>
                                    {memberCount} {memberCount === 1 ? "Member" : "Members"}
                                </div>
                            </div>
                        </div>
                        <div className={FriendRowClasses.actions}>
                            <ActionButton
                                icon={ChatIcon}
                                tooltip="Message"
                                shouldHighlight={hovered}
                                onClick={e => {
                                    e.stopPropagation();
                                    openChannel();
                                }}
                            />
                            <ActionButton
                                icon={MoreVerticalIcon}
                                tooltip="More"
                                shouldHighlight={hovered}
                                onClick={e => openGroupMenu(e, channel)}
                            />
                        </div>
                    </div>
                </div>
            </Clickable>
        </>
    );
}

function GroupDMsPage() {
    const [query, setQuery] = useState("");
    const groupDMs = useStateFromStores(
        [ChannelStore, UserStore, RelationshipStore],
        () => ChannelStore.getSortedPrivateChannels().filter(c => c.isGroupDM())
    );
    const filtered = useMemo(
        () => groupDMs.filter(c => matchesQuery(c, query.trim())),
        [groupDMs, query]
    );

    return (
        <main className={FriendsClasses.container} aria-label="Group DMs">
            <HeaderBar role="navigation" scrollable keepToastsBelow>
                <HeaderBar.Icon icon={GroupIcon} aria-hidden />
                <HeaderBar.Title>Group DMs</HeaderBar.Title>
            </HeaderBar>
            <div className={FriendsClasses.tabBody}>
                <div className={FriendsClasses.peopleColumn}>
                    <div className={PeopleListClasses.searchBar}>
                        <SearchBar query={query} onChange={setQuery} onClear={() => setQuery("")} />
                    </div>
                    <div className={PeopleListClasses.sectionTitle}>
                        <Text tag="h2" size="sm" weight="medium" className="vc-group-dms-title">
                            All Group DMs — {filtered.length}
                        </Text>
                    </div>
                    {filtered.length === 0 ? (
                        <div className={PeopleListClasses.emptyStateContainer}>
                            <Text size="md" weight="normal" className="vc-group-dms-empty">
                                {query.trim() ? "No group DMs match your search." : "You aren't in any group DMs."}
                            </Text>
                        </div>
                    ) : (
                        <ScrollerThin className={PeopleListClasses.peopleList}>
                            <div role="list">
                                {filtered.map(channel => (
                                    <GroupDMRow key={channel.id} channel={channel} />
                                ))}
                            </div>
                        </ScrollerThin>
                    )}
                </div>
            </div>
        </main>
    );
}

export default definePlugin({
    name: "GroupDMs",
    description: "Adds a tab for all your group DMs",
    authors: [{ name: "smokedopee2016" }],
    tags: ["Friends", "Utility"],

    patches: [
        {
            find: '.FRIENDS},"friends"',
            replacement: [
                {
                    match: /(\[\i\.\i\.FAMILY_CENTER,\i\.\i\.QUEST_HOME,\i\.\i\.COLLECTIBLES_SHOP,\i\.\i\.MESSAGE_REQUESTS)/,
                    replace: `$1,"${GROUP_DMS_ROUTE}"`
                },
                {
                    match: /(\(0,\i\.jsx\)\(\i,\{selected:(\i)===\i\.\i\.FRIENDS\},"friends"\),)/,
                    replace: "$1$self.renderTab({selectionPath:$2}),"
                },
                {
                    match: /(\(0,(\i)\.jsx\)\((\i\.A),\{path:\i\.\i\.MESSAGE_REQUESTS,render:\i,disableTrack:!0\}\),)/,
                    replace: `$1(0,$2.jsx)($3,{path:"${GROUP_DMS_ROUTE}",render:$self.renderPage,disableTrack:!0}),`
                },
                {
                    match: /(\i\.\i\.APPLICATION_LIBRARY,\i\.\i\.APPLICATION_STORE,\i\.\i\.MESSAGE_REQUESTS)/,
                    replace: `$1,"${GROUP_DMS_ROUTE}"`
                }
            ]
        },
        {
            find: /new Set\(\[\i\.\i\.APP_WITH_INVITE_AND_GUILD_ONBOARDING/,
            replacement: {
                match: /(\i\.\i\.APPLICATION_LIBRARY,\i\.\i\.APPLICATION_STORE,\i\.\i\.MESSAGE_REQUESTS)/,
                replace: `$1,"${GROUP_DMS_ROUTE}"`
            }
        }
    ],

    renderTab({ selectionPath }: { selectionPath?: string; }) {
        return (
            <LinkButton
                key="group-dms"
                selected={selectionPath === GROUP_DMS_ROUTE}
                route={GROUP_DMS_ROUTE}
                icon={GroupIcon}
                text="Group DMs"
            />
        );
    },

    renderPage() {
        return (
            <ErrorBoundary>
                <GroupDMsPage />
            </ErrorBoundary>
        );
    }
});