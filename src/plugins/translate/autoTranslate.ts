/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2026 Vendicated and contributors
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

import { Message } from "@vencord/discord-types";
import { MessageStore, SelectedChannelStore, showToast, UserStore } from "@webpack/common";

import { settings } from "./settings";
import {
    clearTranslationCache,
    ensureCacheConfig,
    getCachedTranslation,
    handleTranslate,
    hasDismissedTranslation,
    invalidateTranslation
} from "./TranslationAccessory";
import { getMessageContent, translate, TranslationValue } from "./utils";

const MAX_CONCURRENCY = 2;
const MAX_TRACKED_CONTENT = 500;
const MAX_CONSECUTIVE_FAILURES = 3;
const ERROR_COOLDOWN_MS = 30_000;

interface TranslationJob {
    messageId: string;
    channelId: string;
    text: string;
}

const inFlight = new Set<string>();
const translatedContent = new Map<string, string>();
const queue: TranslationJob[] = [];
let activeCount = 0;
let consecutiveFailures = 0;
let pausedUntil = 0;

function setTrackedContent(messageId: string, text: string) {
    if (translatedContent.size >= MAX_TRACKED_CONTENT && !translatedContent.has(messageId)) {
        const oldestKey = translatedContent.keys().next().value;
        if (oldestKey) translatedContent.delete(oldestKey);
    }
    translatedContent.set(messageId, text);
}

export function clearAutoTranslateState() {
    queue.length = 0;
    inFlight.clear();
    translatedContent.clear();
    consecutiveFailures = 0;
    pausedUntil = 0;
    clearTranslationCache();
}

export function getAllowedChannelIds(): Set<string> | null {
    const raw = settings.store.autoTranslateReceivedChannels.trim();
    if (!raw) return null;

    const ids = raw
        .split(/[\s,]+/)
        .map(id => id.trim())
        .filter(Boolean);

    return ids.length > 0 ? new Set(ids) : null;
}

export function isChannelInAllowlist(channelId: string): boolean {
    const allowed = getAllowedChannelIds();
    return Boolean(allowed?.has(channelId));
}

export function toggleChannelAutoTranslate(channelId: string) {
    const current = getAllowedChannelIds() ?? new Set<string>();
    const wasSelected = current.has(channelId);

    if (wasSelected) {
        current.delete(channelId);
    } else {
        current.add(channelId);
    }

    settings.store.autoTranslateReceivedChannels = Array.from(current).join(", ");
    if (!wasSelected && settings.store.autoTranslateReceived) {
        enqueueLoadedChannelMessages(channelId);
    } else if (wasSelected) {
        for (let i = queue.length - 1; i >= 0; i--) {
            if (queue[i].channelId === channelId) {
                inFlight.delete(queue[i].messageId);
                queue.splice(i, 1);
            }
        }
    }
}

export function isTranslatableText(text: string): boolean {
    const stripped = text
        .replace(/```[\s\S]*?```/g, "")
        .replace(/`[^`]*`/g, "")
        .replace(/https?:\/\/\S+/g, "")
        .replace(/<a?:\w+:\d+>/g, "")
        .replace(/<[@#][!&]?\d+>/g, "")
        .replace(/<t:\d+(?::[tTdDfFR])?>/g, "")
        .replace(/[\s\p{P}\p{N}\p{S}]/gu, "");

    return stripped.length >= 2 && /\p{L}/u.test(stripped);
}

export function shouldAutoTranslateMessage(message: Message): boolean {
    if (!settings.store.autoTranslateReceived) return false;
    if (Date.now() < pausedUntil) return false;
    if (!message?.id || !message.channel_id) return false;
    if ((message as any).vencordEmbeddedBy) return false;
    if (message.author?.id === UserStore.getCurrentUser()?.id) return false;
    if (message.channel_id !== SelectedChannelStore.getChannelId()) return false;

    const allowedChannels = getAllowedChannelIds();
    if (allowedChannels && !allowedChannels.has(message.channel_id)) return false;

    if (ensureCacheConfig()) {
        translatedContent.clear();
    }

    if (hasDismissedTranslation(message.id)) return false;
    if (getCachedTranslation(message.id) || inFlight.has(message.id)) return false;

    const content = getMessageContent(message);
    return isTranslatableText(content);
}

function shouldSkipRenderedTranslation(original: string, translated: TranslationValue): boolean {
    return original.trim().toLowerCase() === translated.text.trim().toLowerCase();
}

function processQueue() {
    while (activeCount < MAX_CONCURRENCY && queue.length > 0) {
        if (Date.now() < pausedUntil) {
            for (const job of queue) {
                inFlight.delete(job.messageId);
            }
            queue.length = 0;
            return;
        }

        const job = queue.shift()!;
        activeCount++;

        void runTranslationJob(job).finally(() => {
            activeCount--;
            inFlight.delete(job.messageId);
            processQueue();
        });
    }
}

async function runTranslationJob(job: TranslationJob) {
    if (!settings.store.autoTranslateReceived) return;
    if (job.channelId !== SelectedChannelStore.getChannelId()) return;

    try {
        const result = await translate("received", job.text, { silent: true });
        consecutiveFailures = 0;
        setTrackedContent(job.messageId, job.text);

        if (shouldSkipRenderedTranslation(job.text, result)) return;
        handleTranslate(job.messageId, result);
    } catch {
        consecutiveFailures++;
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
            consecutiveFailures = 0;
            pausedUntil = Date.now() + ERROR_COOLDOWN_MS;
            showToast({
                text: "Auto-translate paused for 30s due to repeated errors.",
                variant: "critical"
            });
        }
    }
}

export function enqueueAutoTranslate(message: Message) {
    if (!shouldAutoTranslateMessage(message)) return;

    const text = getMessageContent(message);
    inFlight.add(message.id);
    queue.push({ messageId: message.id, channelId: message.channel_id, text });
    processQueue();
}

export function enqueueAutoTranslateBatch(messages: Message[]) {
    if (!settings.store.autoTranslateReceived) return;

    // Reverse so the newest messages in a loaded history page are translated first.
    for (let i = messages.length - 1; i >= 0; i--) {
        enqueueAutoTranslate(messages[i]);
    }
}

export function enqueueLoadedChannelMessages(channelId = SelectedChannelStore.getChannelId()) {
    if (!channelId || !settings.store.autoTranslateReceived) return;

    const messages: Message[] | undefined = MessageStore.getMessages(channelId)?._array;
    if (messages?.length) {
        enqueueAutoTranslateBatch(messages);
    }
}

export function handleMessageUpdate(message: Message) {
    if (!settings.store.autoTranslateReceived || !message?.id) return;

    // Ignore partial MESSAGE_UPDATE payloads (e.g. reaction or embed-only updates) without content.
    const content = getMessageContent(message);
    if (!content) return;

    if (translatedContent.get(message.id) === content) return;

    translatedContent.delete(message.id);
    invalidateTranslation(message.id);
    enqueueAutoTranslate(message);
}

export function handleChannelSelect(channelId?: string) {
    for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].channelId !== channelId) {
            inFlight.delete(queue[i].messageId);
            queue.splice(i, 1);
        }
    }

    if (channelId) {
        enqueueLoadedChannelMessages(channelId);
    }
}
