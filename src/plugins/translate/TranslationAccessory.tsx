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

import { Message } from "@vencord/discord-types";
import { Parser, useEffect, useState } from "@webpack/common";

import { settings } from "./settings";
import { TranslateIcon } from "./TranslateIcon";
import { cl, TranslationValue } from "./utils";

const MAX_CACHE_SIZE = 500;

interface TranslationSetter {
    messageId: string;
    handleTranslation(v: TranslationValue | undefined): void;
}

const TranslationSetters = new Set<TranslationSetter>();
const translationCache = new Map<string, TranslationValue>();
const dismissedMessages = new Set<string>();
let currentConfigKey = "";

function getConfigKey(): string {
    return `${settings.store.service}:${settings.store.receivedInput}:${settings.store.receivedOutput}`;
}

export function ensureCacheConfig(): boolean {
    const key = getConfigKey();
    if (key === currentConfigKey) return false;

    currentConfigKey = key;
    clearTranslationCache();
    return true;
}

export function getCachedTranslation(messageId: string): TranslationValue | undefined {
    ensureCacheConfig();
    return translationCache.get(messageId);
}

export function hasDismissedTranslation(messageId: string): boolean {
    ensureCacheConfig();
    return dismissedMessages.has(messageId);
}

export function invalidateTranslation(messageId: string) {
    translationCache.delete(messageId);
    dismissedMessages.delete(messageId);

    for (const setter of TranslationSetters) {
        if (setter.messageId === messageId) {
            setter.handleTranslation(undefined);
        }
    }
}

export function clearTranslationCache() {
    translationCache.clear();
    dismissedMessages.clear();

    for (const setter of TranslationSetters) {
        setter.handleTranslation(undefined);
    }
}

export function handleTranslate(messageId: string, data: TranslationValue) {
    ensureCacheConfig();

    if (translationCache.size >= MAX_CACHE_SIZE && !translationCache.has(messageId)) {
        const oldestKey = translationCache.keys().next().value;
        if (oldestKey) translationCache.delete(oldestKey);
    }

    dismissedMessages.delete(messageId);
    translationCache.set(messageId, data);

    for (const setter of TranslationSetters) {
        if (setter.messageId === messageId) {
            setter.handleTranslation(data);
        }
    }
}

function Dismiss({ onDismiss }: { onDismiss: () => void; }) {
    return (
        <button
            onClick={onDismiss}
            className={cl("dismiss")}
        >
            Dismiss
        </button>
    );
}

export function TranslationAccessory({ message }: { message: Message; }) {
    const [translation, setTranslation] = useState<TranslationValue | undefined>(
        () => getCachedTranslation(message.id)
    );

    useEffect(() => {
        // Ignore MessageLinkEmbeds messages
        if ((message as any).vencordEmbeddedBy) return;

        const setter: TranslationSetter = {
            messageId: message.id,
            handleTranslation: setTranslation
        };

        TranslationSetters.add(setter);
        return () => void TranslationSetters.delete(setter);
    }, [message.id]);

    if (!translation) return null;

    return (
        <span className={cl("accessory")}>
            <TranslateIcon width={16} height={16} className={cl("accessory-icon")} />
            {Parser.parse(translation.text)}
            <br />
            (translated from {translation.sourceLanguage} - <Dismiss onDismiss={() => {
                translationCache.delete(message.id);
                dismissedMessages.add(message.id);
                setTranslation(undefined);
            }} />)
        </span>
    );
}
