/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { findGroupChildrenByChildId, NavContextMenuPatchCallback } from "@api/ContextMenu";
import { PinOrder, settings } from "@plugins/pinDms";
import { addChannelToCategory, currentUserCategories, getChannelList, moveChannel, removeChannelFromCategory } from "@plugins/pinDms/data";
import { Menu, PrivateChannelSortStore } from "@webpack/common";

import { openCategoryModal } from "./CreateCategoryModal";

function createPinMenuItem(channelId: string) {
    const categoryIndex = currentUserCategories.findIndex(c => c.channels.includes(channelId));
    const category = currentUserCategories[categoryIndex];

    const channels = category && settings.store.pinOrder === PinOrder.Custom
        ? getChannelList(PrivateChannelSortStore.getPrivateChannelIds()).pinnedChannelIds[categoryIndex] ?? []
        : [];
    const index = channels.indexOf(channelId);
    const previous = channels[index - 1];
    const next = index === -1 ? undefined : channels[index + 1];

    return (
        <Menu.MenuItem
            id="vc-pin-dm"
            label="Pin DMs"
        >

            {!category && (
                <>
                    <Menu.MenuItem
                        id="vc-add-category"
                        label="Add Category"
                        color="brand"
                        action={() => openCategoryModal(null, channelId)}
                    />
                    {currentUserCategories.length > 0 && <Menu.MenuSeparator />}

                    {
                        currentUserCategories.map(category => (
                            <Menu.MenuItem
                                key={category.id}
                                id={`pin-category-${category.id}`}
                                label={category.name}
                                action={() => addChannelToCategory(channelId, category.id)}
                            />
                        ))
                    }
                </>
            )}

            {category && (
                <>
                    <Menu.MenuItem
                        id="vc-unpin-dm"
                        label="Unpin DM"
                        color="danger"
                        action={() => removeChannelFromCategory(channelId)}
                    />

                    <Menu.MenuItem
                        id="move-to-category"
                        label="Move to Category"
                    >
                        {
                            currentUserCategories
                                .filter(category => category.channels.includes(channelId) === false)
                                .map(category => (
                                    <Menu.MenuItem
                                        key={category.id}
                                        id={`move-to-category-${category.id}`}
                                        label={category.name}
                                        action={() => {
                                            removeChannelFromCategory(channelId);
                                            addChannelToCategory(channelId, category.id);
                                        }}
                                    />
                                ))
                        }
                        <Menu.MenuSeparator />
                        <Menu.MenuItem
                            id="vc-add-category-move"
                            label="Add Category"
                            color="brand"
                            action={() => openCategoryModal(null, channelId)}
                        />
                    </Menu.MenuItem>

                    {
                        previous && (
                            <Menu.MenuItem
                                id="move-up"
                                label="Move Up"
                                action={() => moveChannel(category, channelId, previous)}
                            />
                        )
                    }

                    {
                        next && (
                            <Menu.MenuItem
                                id="move-down"
                                label="Move Down"
                                action={() => moveChannel(category, channelId, next)}
                            />
                        )
                    }
                </>
            )}

        </Menu.MenuItem>
    );
}

const GroupDMContext: NavContextMenuPatchCallback = (children, props) => {
    const container = findGroupChildrenByChildId("leave-channel", children);
    container?.unshift(createPinMenuItem(props.channel.id));
};

const UserContext: NavContextMenuPatchCallback = (children, props) => {
    const container = findGroupChildrenByChildId("close-dm", children);
    if (container) {
        const idx = container.findIndex(c => c?.props?.id === "close-dm");
        container.splice(idx, 0, createPinMenuItem(props.channel.id));
    }
};

export const contextMenus = {
    "gdm-context": GroupDMContext,
    "user-context": UserContext
};
