/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "@utils/Logger";

import { ScrobblerBackend, settings, TrackData } from ".";

// Last.FM is insane and made their API paid. Yet, Last.FM api keys are literally public information, all OAuth apps have to expose their key to clients.
// We can't expect people to subscribe to Last.FM Pro just to use this plugin.
// Here's a variety of API keys from different Last.FM apps. It sucks to have to do this, but we have no choice.
// And Last.FM gives these apps special treatment anyway, so it shouldn't hurt them.

// Keys of OpenScrobbler, Web Scrobbler, fmbot, Chuu
const API_KEYS = [
    "0aa2e9944f3e38f7a64358dde668ff63", // OpenScrobbler
    "d9bb1870d3269646f740544d9def2c95", // fm Discord bot
    "2f011c00b92acc431cd13dd5aebf06a3", // Chuu Discord bot
    "0246a7b73fc46f98d4f042a8d82fe56e" // Web Scrobbler
];

const enum LastFmError {
    // User has activity set to private
    LoginRequired = 17
}

let unusableUserApiKey: string | null = null;

const logger = new Logger("MusicRichPresence/LastFM");

const url = (path: string) => `https://www.last.fm${path}`;

async function doFetch(apiKey: string) {
    const params = new URLSearchParams({
        method: "user.getrecenttracks",
        api_key: apiKey,
        user: settings.store.username!,
        limit: "1",
        format: "json"
    });

    return await fetch(`https://ws.audioscrobbler.com/2.0/?${params}`);
}

async function isKeyError(res: Response) {
    if (res.status === 429) return true;
    if (res.status === 403) {
        const json = await res.json().catch(() => null);
        if (json?.error !== LastFmError.LoginRequired) return true;
    }
    return false;

}

async function fetchTrackData() {
    if (settings.store.apiKey && settings.store.apiKey !== unusableUserApiKey) {
        const res = await doFetch(settings.store.apiKey);
        if (!await isKeyError(res))
            return res;

        unusableUserApiKey = settings.store.apiKey;
    }

    for (const apiKey of API_KEYS.sort(() => Math.random() - 0.5)) {
        const res = await doFetch(apiKey);
        if (!await isKeyError(res))
            return res;
    }

    return null;
}


export const LastFMScrobbler: ScrobblerBackend = {
    name: "Last.FM",
    id: "lastfm",

    async fetchTrackData(): Promise<TrackData | null> {
        try {
            const res = await fetchTrackData();
            if (!res)
                throw "No usable API key found";
            if (!res.ok)
                throw `${res.status} ${res.statusText}`;

            const json = await res.json();
            if (json.error) {
                logger.error("Error from Last.fm API", `${json.error}: ${json.message}`);
                return null;
            }

            const trackData = json.recenttracks?.track[0];

            if (!trackData?.["@attr"]?.nowplaying)
                return null;

            // why does the json api have xml structure
            return {
                name: trackData.name || "Unknown",
                album: trackData.album["#text"],
                artist: trackData.artist["#text"] || "Unknown",
                trackURL: trackData.url,
                artistURL: trackData.artist["#text"] ? url(`/music/${encodeURIComponent(trackData.artist["#text"])}`) : undefined,
                albumURL: url(`/music/${encodeURIComponent(trackData.artist["#text"])}/${encodeURIComponent(trackData.album["#text"])}`),
                imageURL: trackData.image?.find((x: any) => x.size === "large")?.["#text"]
            } as TrackData;
        } catch (e) {
            logger.error("Failed to query Last.FM API", e);
            // will clear the rich presence if API fails
            return null;
        }
    },

    getUserURL(username: string): string {
        return url(`/user/${username}`);
    }
};
