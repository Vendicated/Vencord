/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { Devs } from "@utils/constants";
import { makeLazy } from "@utils/lazy";
import { classes } from "@utils/misc";
import definePlugin, { OptionType, StartAt } from "@utils/types";
import { Channel } from "@vencord/discord-types";
import { findCssClassesLazy } from "@webpack";
import { Clickable, ContextMenuApi, FluxDispatcher, Menu, React } from "@webpack/common";

import { contextMenus } from "./components/contextMenu";
import { openCategoryModal } from "./components/CreateCategoryModal";
import { canMoveCategory, canMoveCategoryInDirection, Category, categoryLen, collapseCategory, getCategoryByIndex, getChannelList, getNavigationChannels, init, moveCategory, removeCategory, usePinnedDms } from "./data";

interface ChannelComponentProps {
    channel: Channel;
    selected: boolean;
}

interface PinnedChannelProps extends ChannelComponentProps {
    ChannelComponent: React.ComponentType<ChannelComponentProps>;
}

const PinnedChannel = ErrorBoundary.wrap(({ ChannelComponent, channel, selected }: PinnedChannelProps) => (
    <ChannelComponent channel={channel} selected={selected} />
), { noop: true });

const getMemoizedPinnedChannel = makeLazy(() => React.memo(PinnedChannel));

const headerClasses = findCssClassesLazy("privateChannelsHeaderContainer", "headerText");

export let instance: any;

export const enum PinOrder {
    LastMessage,
    Custom
}

export const settings = definePluginSettings({
    pinOrder: {
        type: OptionType.SELECT,
        description: "Which order should pinned DMs be displayed in?",
        options: [
            { label: "Most recent message", value: PinOrder.LastMessage, default: true },
            { label: "Custom (right click channels to reorder)", value: PinOrder.Custom }
        ]
    },
    canCollapseDmSection: {
        type: OptionType.BOOLEAN,
        displayName: "Can Collapse DM Section",
        description: "Allow uncategorised DMs section to be collapsable",
        default: false
    },
    dmSectionCollapsed: {
        type: OptionType.BOOLEAN,
        displayName: "DM Section Collapsed",
        description: "Collapse DM section",
        default: false,
        hidden: true
    },
    userBasedCategoryList: {
        type: OptionType.CUSTOM,
        default: {} as Record<string, Category[]>
    }
});

export default definePlugin({
    name: "PinDMs",
    description: "Allows you to pin private channels to the top of your DM list. To pin/unpin or re-order pins, right click DMs",
    tags: ["Friends", "Organisation"],
    authors: [Devs.Ven, Devs.Aria],
    settings,
    contextMenus,

    patches: [
        {
            // Filtering DMs without rendering their new sections would make them disappear.
            find: '"dm-quick-launcher"===',
            group: true,
            replacement: [
                {
                    // Filter out pinned channels from the private channel list
                    match: /(?<=channels:\i,)privateChannelIds:(\i)(?=,listRef:)/,
                    replace: "...$self.getChannelList($1)"
                },
                {
                    // Insert the pinned channels to sections
                    match: /(?<=renderRow:this\.renderRow,)sections:\[.+?1\)]/,
                    replace: "...$self.makeProps(this,{$&})"
                },

                // Rendering
                {
                    match: /renderRow(?:",|=)(\i)=>{(?<=renderDM(?:",|=).+?(\i\.\i),\{channel:.+?)/,
                    replace: "$&if($self.isChannelHidden($1.section,$1.row))return null;if($self.isCategoryIndex($1.section))return $self.renderChannel($1.section,$1.row,$2);"
                },
                {
                    match: /renderSection(?:",|=)(\i)=>{/,
                    replace: "$&if($self.isCategoryIndex($1.section))return $self.renderCategory($1);"
                },

                // Fix Row Height
                {
                    match: /(\.startsWith\("section-divider"\).+?return 1===)(\i)/,
                    replace: "$1($2-$self.categoryLen())"
                },
                {
                    match: /getRowHeight(?:",|=)\((\i),(\i)\)=>{/,
                    replace: "$&if($self.isChannelHidden($1,$2))return 0;"
                }
            ]
        },
        {
            find: '"dm-quick-launcher"===',
            replacement: [
                {
                    match: /let{density:\i}.{0,80}?listScrollerRef:/,
                    replace: "$self.usePinnedDms();$&"
                },
                {
                    match: /renderSection(?:",|=).{0,300}?"span",{/,
                    replace: "$&...$self.makeSpanProps(),"
                },

                // Let the list measure section headers and rows at the current density.
                {
                    match: /scrollToChannel\((\i)\){/,
                    replace: "$&if($self.scrollToChannel(this,$1))return;"
                }
            ]
        },

        // Fix Alt Up/Down navigation
        {
            find: ".APPLICATION_STORE&&",
            replacement: {
                // channelIds = __OVERLAY__ ? stuff : [...getStaticPaths(),...channelIds)]
                match: /(?<=\i=__OVERLAY__\?\i:\[\.\.\.\i\(\),\.\.\.)\i/,
                replace: "$self.getNavigationChannels($&)"
            }
        },

        // fix alt+shift+up/down
        {
            find: "=()=>!1,ensureChatIsVisible:",
            replacement: {
                match: /(?<=\i===\i\.ME\?)\i\.\i\.getPrivateChannelIds\(\)/,
                replace: "$self.getNavigationChannels($&)"
            }
        },
    ],

    channelSections: [] as string[][],

    set _instance(i: any) {
        this.instance = i;
        instance = i;
    },

    startAt: StartAt.WebpackReady,
    start: init,
    flux: {
        CONNECTION_OPEN: init,
    },

    usePinnedDms,
    categoryLen,
    getChannelList,
    getNavigationChannels,

    makeProps(instance, { sections }: { sections: number[]; }) {
        this._instance = instance;
        if (!instance?.props?.privateChannelIds) {
            this.channelSections = [];
            return { sections };
        }

        const { pinnedChannelIds = [], privateChannelIds, selectedChannelId } = instance.props;
        const pins = pinnedChannelIds.map((ids: string[], i: number) =>
            getCategoryByIndex(i)?.collapsed ? ids.filter(id => id === selectedChannelId) : ids
        );

        // Section 0 contains the links above the DMs.
        const collapsed = settings.store.canCollapseDmSection && settings.store.dmSectionCollapsed;
        this.channelSections = [[], ...pins, collapsed ? [] : privateChannelIds];

        // Empty categories need a zero-height row to show their header.
        const pinCounts = pins.map(ids => Math.max(ids.length, 1));
        const dmCount = collapsed ? Math.min(privateChannelIds.length, 1) : privateChannelIds.length;

        return {
            sections: [sections[0], ...pinCounts, dmCount],
        };
    },

    makeSpanProps() {
        return settings.store.canCollapseDmSection ? {
            onClick: () => this.collapseDMList(),
            role: "button",
            style: { cursor: "pointer" }
        } : undefined;
    },

    isCategoryIndex(sectionIndex: number) {
        return sectionIndex > 0 && sectionIndex < this.channelSections.length - 1;
    },

    collapseDMList() {
        settings.store.dmSectionCollapsed = !settings.store.dmSectionCollapsed;
    },

    isChannelHidden(section: number, row: number) {
        const ids = this.channelSections[section];
        if (section === 0 || !ids) return false;

        const channels = this.instance?.props?.channels;
        return channels ? !channels[ids[row]] : this.isCategoryIndex(section);
    },

    scrollToChannel(instance, channelId: string | null) {
        if (!channelId || !instance?._list || !instance.props) return false;

        try {
            for (let section = 1; section < this.channelSections.length; section++) {
                const row = this.channelSections[section].indexOf(channelId);
                if (row === -1) continue;

                instance._list.scrollToIndex({ section, row, padding: instance.props.padding });
                return true;
            }
        } catch {
            // Fall back to Discord's scroll handling.
        }

        return false;
    },

    renderCategory: ErrorBoundary.wrap(({ section }: { section: number; }) => {
        const category = getCategoryByIndex(section - 1);
        if (!category) return null;

        return (
            <Clickable
                onClick={() => collapseCategory(category.id, !category.collapsed)}
                onContextMenu={e => {
                    ContextMenuApi.openContextMenu(e, () => (
                        <Menu.Menu
                            navId="vc-pindms-header-menu"
                            onClose={() => FluxDispatcher.dispatch({ type: "CONTEXT_MENU_CLOSE" })}
                            color="danger"
                            aria-label="Pin DMs Category Menu"
                        >
                            <Menu.MenuItem
                                id="vc-pindms-edit-category"
                                label="Edit Category"
                                action={() => openCategoryModal(category.id, null)}
                            />

                            {
                                canMoveCategory(category.id) && (
                                    <>
                                        {
                                            canMoveCategoryInDirection(category.id, -1) && <Menu.MenuItem
                                                id="vc-pindms-move-category-up"
                                                label="Move Up"
                                                action={() => moveCategory(category.id, -1)}
                                            />
                                        }
                                        {
                                            canMoveCategoryInDirection(category.id, 1) && <Menu.MenuItem
                                                id="vc-pindms-move-category-down"
                                                label="Move Down"
                                                action={() => moveCategory(category.id, 1)}
                                            />
                                        }
                                    </>

                                )
                            }

                            <Menu.MenuSeparator />
                            <Menu.MenuItem
                                id="vc-pindms-delete-category"
                                color="danger"
                                label="Delete Category"
                                action={() => removeCategory(category.id)}
                            />


                        </Menu.Menu>
                    ));
                }}
            >
                <h2
                    className={classes(headerClasses.privateChannelsHeaderContainer, "vc-pindms-section-container", category.collapsed ? "vc-pindms-collapsed" : "")}
                    style={{ color: `#${category.color.toString(16).padStart(6, "0")}` }}
                >
                    <span className={headerClasses.headerText}>
                        {category?.name ?? "uh oh"}
                    </span>
                    <svg className="vc-pindms-collapse-icon" aria-hidden="true" role="img" xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" viewBox="0 0 24 24">
                        <path fill="currentColor" d="M9.3 5.3a1 1 0 0 0 0 1.4l5.29 5.3-5.3 5.3a1 1 0 1 0 1.42 1.4l6-6a1 1 0 0 0 0-1.4l-6-6a1 1 0 0 0-1.42 0Z"></path>
                    </svg>
                </h2>
            </Clickable>
        );
    }, { noop: true }),

    renderChannel(sectionIndex: number, index: number, ChannelComponent: React.ComponentType<ChannelComponentProps>) {
        const props = this.instance?.props;
        const channel = props?.channels?.[this.channelSections[sectionIndex]?.[index]];
        if (!channel) return null;

        const MemoizedPinnedChannel = getMemoizedPinnedChannel();

        return (
            <MemoizedPinnedChannel
                key={channel.id}
                ChannelComponent={ChannelComponent}
                channel={channel}
                selected={props.selectedChannelId === channel.id}
            />
        );
    }
});
