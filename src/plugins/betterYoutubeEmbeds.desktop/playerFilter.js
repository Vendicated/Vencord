/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

(() => {
    const installed = Symbol.for("Vencord.YoutubeAdblock");
    if (window[installed]) {
        return;
    }
    window[installed] = true;

    const playerUrl = `${location.origin}/youtubei/v1/player`;
    const resolveUrl = `${location.origin}/youtubei/v1/navigation/resolve_url`;
    const adFields = ["adPlacements", "playerAds", "adSlots"];
    const readText = Response.prototype.text;
    const readJson = Response.prototype.json;

    function matchesEndpoint(url, endpoint) {
        return url === endpoint || url.startsWith(`${endpoint}?`);
    }

    function isPlayerResponse(url) {
        return matchesEndpoint(url, playerUrl) || matchesEndpoint(url, resolveUrl);
    }

    function removeAds(data) {
        // resolve_url prefetches the player response inside the watch endpoint
        const prefetchedPlayer = data?.endpoint?.watchEndpoint?.unserializedPrefetchData?.playerResponse;
        if (prefetchedPlayer) {
            return removeAdFields(prefetchedPlayer);
        }

        return removeAdFields(data);
    }

    function removeAdFields(data) {
        if (!data || typeof data !== "object") {
            return false;
        }

        let changed = false;
        for (const field of adFields) {
            if (Object.hasOwn(data, field)) {
                delete data[field];
                changed = true;
            }
        }
        return changed;
    }

    Response.prototype.text = async function () {
        const text = await readText.call(this);
        if (!isPlayerResponse(this.url)) {
            return text;
        }

        try {
            const data = JSON.parse(text);
            if (removeAds(data)) {
                return JSON.stringify(data);
            }
        } catch {
            // Let the player handle errors in the original response.
        }

        return text;
    };

    Response.prototype.json = async function () {
        const data = await readJson.call(this);
        if (isPlayerResponse(this.url)) {
            removeAds(data);
        }
        return data;
    };
})();
