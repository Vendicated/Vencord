/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { PinOrder, settings } from "@plugins/pinDms";
import { useForceUpdater } from "@utils/react";
import { UserStore } from "@webpack/common";

export interface Category {
    id: string;
    name: string;
    color: number;
    channels: string[];
    collapsed?: boolean;
}

let forceUpdateDms: (() => void) | undefined = undefined;
export let currentUserCategories: Category[] = [];

export function init() {
    const userId = UserStore.getCurrentUser()?.id;
    if (userId == null) return;

    // Read back through the settings proxy so edits to a new list trigger updates.
    const lists = settings.store.userBasedCategoryList;
    lists[userId] ??= [];
    currentUserCategories = lists[userId];
    forceUpdateDms?.();
}

export function usePinnedDms() {
    forceUpdateDms = useForceUpdater();
    settings.use(["pinOrder", "canCollapseDmSection", "dmSectionCollapsed", "userBasedCategoryList"]);
}

export function getCategory(id: string) {
    return currentUserCategories.find(c => c.id === id);
}

export function getCategoryByIndex(index: number) {
    return currentUserCategories[index];
}

export function createCategory(category: Category) {
    currentUserCategories.push(category);
}

export function addChannelToCategory(channelId: string, categoryId: string) {
    const category = currentUserCategories.find(c => c.id === categoryId);
    if (category == null) return;

    if (category.channels.includes(channelId)) return;

    category.channels.push(channelId);
}

export function removeChannelFromCategory(channelId: string) {
    const category = currentUserCategories.find(c => c.channels.includes(channelId));
    if (category == null) return;

    category.channels = category.channels.filter(c => c !== channelId);
}

export function removeCategory(categoryId: string) {
    const categoryIndex = currentUserCategories.findIndex(c => c.id === categoryId);
    if (categoryIndex === -1) return;

    currentUserCategories.splice(categoryIndex, 1);
}

export function collapseCategory(id: string, value = true) {
    const category = currentUserCategories.find(c => c.id === id);
    if (category == null) return;

    category.collapsed = value;
}

// Utils
export function categoryLen() {
    return currentUserCategories.length;
}

export function getChannelList(channelIds: string[]) {
    if (!currentUserCategories.length)
        return { pinnedChannelIds: [], privateChannelIds: channelIds };

    try {
        const remaining = new Map<string, number>();
        channelIds.forEach((id, index) => remaining.set(id, index));

        const sortByRecent = settings.store.pinOrder === PinOrder.LastMessage;

        const pinnedChannelIds = currentUserCategories.map(category => {
            // Closed DMs stay pinned in settings in case they're reopened.
            const ids = category.channels.filter(id => remaining.has(id));
            if (sortByRecent)
                ids.sort((a, b) => remaining.get(a)! - remaining.get(b)!);

            for (const id of ids) remaining.delete(id);
            return ids;
        });

        return { pinnedChannelIds, privateChannelIds: Array.from(remaining.keys()) };
    } catch {
        return { pinnedChannelIds: [], privateChannelIds: channelIds };
    }
}

export function getNavigationChannels(channelIds: string[]) {
    const { pinnedChannelIds, privateChannelIds } = getChannelList(channelIds);
    const pins = pinnedChannelIds.filter((_, i) => !currentUserCategories[i].collapsed);
    return pins.flat().concat(privateChannelIds);
}

// Move categories
export const canMoveArrayInDirection = (array: any[], index: number, direction: -1 | 1) => {
    const a = array[index];
    const b = array[index + direction];

    return a && b;
};

export const canMoveCategoryInDirection = (id: string, direction: -1 | 1) => {
    const categoryIndex = currentUserCategories.findIndex(m => m.id === id);
    return canMoveArrayInDirection(currentUserCategories, categoryIndex, direction);
};

export const canMoveCategory = (id: string) => canMoveCategoryInDirection(id, -1) || canMoveCategoryInDirection(id, 1);

function swapElementsInArray(array: any[], index1: number, index2: number) {
    if (!array[index1] || !array[index2]) return;
    [array[index1], array[index2]] = [array[index2], array[index1]];
}

export function moveCategory(id: string, direction: -1 | 1) {
    const a = currentUserCategories.findIndex(m => m.id === id);
    const b = a + direction;

    swapElementsInArray(currentUserCategories, a, b);
}

export function moveChannel(category: Category, channelId: string, targetId: string) {
    const channels = [...category.channels];
    swapElementsInArray(channels, channels.indexOf(channelId), channels.indexOf(targetId));
    category.channels = channels;
}
