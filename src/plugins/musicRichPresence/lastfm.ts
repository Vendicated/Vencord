/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "@utils/Logger";
import { PluginNative } from "@utils/types";

import { ScrobblerBackend, settings, TrackData } from ".";

// Last.FM is insane and made their API paid. Yet, Last.FM api keys are literally public information, all OAuth apps have to expose their key to clients.
// We can't expect people to subscribe to Last.FM Pro just to use this plugin.
// As a solution, we first try to scrape the HTML. If that fails, we try a variety of API keys from other apps.
// It sucks to have to abuse these API keys, but we have no choice.
// And Last.FM gives these apps special treatment anyway, so it shouldn't hurt them.

const Native = VencordNative.pluginHelpers.MusicRichPresence as PluginNative<typeof import("./native")>;

// Keys of OpenScrobbler, Web Scrobbler, fmbot, Chuu, universal scrobbler, scrubbler, MusicBee, Swinsian
const API_KEYS = [
    "0aa2e9944f3e38f7a64358dde668ff63",
    "d9bb1870d3269646f740544d9def2c95",
    "2f011c00b92acc431cd13dd5aebf06a3",
    "0246a7b73fc46f98d4f042a8d82fe56e",
    "5b83a1d98569f470c8b9eba5350872b0",
    "69fbfa5fdc2cc1a158ec3bffab4be7a7",
    "cba04ed41dff8bfb9c10835ee747ba94",
    "8d52b8f2983cdad45be7c7de09cad9eb"
];

const enum LastFmError {
    // User has activity set to private
    LoginRequired = 17
}

let unusableUserApiKey: string | null = null;

const logger = new Logger("MusicRichPresence/LastFM");

const url = (path: string) => `https://www.last.fm${path}`;

async function scrapeTrackData() {
    const html = await Native.fetchLastFmProfileHtml(settings.store.username!);

    const template = document.createElement("template");
    template.innerHTML = html;
    const dom = template.content;

    const chartlist = dom.querySelector(".chartlist");
    if (!chartlist)
        throw "Didn't find chartlist element";

    const current = chartlist.querySelector(".chartlist-row--now-scrobbling");
    if (!current)
        return null;

    const cover = current.querySelector(".cover-art") as HTMLAnchorElement;
    const coverImg = cover.querySelector("img") as HTMLImageElement;
    let imageURL = coverImg.src;

    try {
        const parsed = new URL(imageURL);
        const filename = parsed.pathname.split("/").at(-1);
        if (filename) {
            parsed.pathname = `/i/u/${filename}`;
            imageURL = parsed.toString();
        }
    } catch { }

    const artist = current.querySelector(".chartlist-artist a") as HTMLAnchorElement;
    const name = current.querySelector(".chartlist-name a") as HTMLAnchorElement;

    return {
        name: name.title,
        album: coverImg.alt,
        artist: artist.title,
        trackURL: new URL(name.href, "https://www.last.fm").toString(),
        albumURL: new URL(cover.href, "https://www.last.fm").toString(),
        artistURL: new URL(artist.href, "https://www.last.fm").toString(),
        imageURL
    } as TrackData;
}

async function getRecentTracks(apiKey: string) {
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

async function responseToTrackData(res: Response) {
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
}

export const LastFMScrobbler: ScrobblerBackend = {
    name: "Last.FM",
    id: "lastfm",

    async fetchTrackData(): Promise<TrackData | null> {
        logger.debug("Fetching recent tracks from Last.FM");
        try {
            if (settings.store.apiKey && settings.store.apiKey !== unusableUserApiKey) {
                const res = await getRecentTracks(settings.store.apiKey);
                if (!await isKeyError(res))
                    return responseToTrackData(res);

                unusableUserApiKey = settings.store.apiKey;
                logger.debug("User API key is unusable");
            }

            if (!IS_WEB)
                try {
                    const res = await scrapeTrackData();
                    return res;
                } catch (e) {
                    logger.debug("Failed to scrape Last.FM. Trying fallback API keys", e);
                }

            for (const apiKey of API_KEYS.sort(() => Math.random() - 0.5)) {
                const res = await getRecentTracks(apiKey);
                if (!await isKeyError(res))
                    return responseToTrackData(res);
            }

            logger.debug("All fallback API keys failed");

            return null;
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
