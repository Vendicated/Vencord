/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { VENCORD_USER_AGENT } from "@shared/vencordUserAgent";
import { Logger } from "@utils/Logger";
import { TTLMap } from "@utils/TTLMap";

import { ScrobblerBackend, settings, TrackData } from ".";

const logger = new Logger("AudioScrobblerRichPresence/ListenBrainz");

// 15 minutes
const coverArtCache = new TTLMap<string, string>(15 * 60 * 1000);
const metadataCache = new TTLMap<string, Partial<TrackData> | null>(15 * 60 * 1000);

const isCustomInstance = () => settings.store.scrobblerBackend === "listenbrainz-compatible";
const url = (path: string) => `${isCustomInstance() ? settings.store.instanceBaseURL : "https://listenbrainz.org"}${path}`;
const apiUrl = (path: string) => `${isCustomInstance() ? settings.store.instanceAPIBaseUrl : "https://api.listenbrainz.org"}${path}`;

export function invalidateListenBrainzCache() {
    coverArtCache.clear();
    metadataCache.clear();
}

const YoutubeVideoURLRegex = /^((?:https?:)?\/\/)?((?:www|m)\.)?((?:youtube(?:-nocookie)?\.com|youtu.be))(\/(?:[\w-]+\?v=|embed\/|live\/|v\/)?)([\w-]+)(\S+)?$/;

function fallbackToYoutubeThumbnail(originUrl: string | undefined): string | undefined {
    if (!originUrl) return undefined;

    const match = originUrl.match(YoutubeVideoURLRegex);
    return match ? `https://i.ytimg.com/vi/${match[5]}/maxresdefault.jpg` : undefined;
}

async function fetchCoverArtArchive(id: string, path: string) {
    if (coverArtCache.has(id)) {
        return coverArtCache.get(id);
    }

    const url = await fetch(`https://coverartarchive.org${path}`)
        .then(res =>
            res.ok
                ? res.json()
                : Promise.reject(new Error(`${res.status} ${res.statusText}`))
        )
        .then(json => json.images[0].thumbnails.large);

    coverArtCache.set(id, url);
    return url;
}

async function fetchCoverArt(
    { releaseMBID, releaseGroupMBID, originUrl }: { releaseMBID: string; releaseGroupMBID: string; originUrl?: string; },
    preferReleaseGroup: boolean = false,
): Promise<string | undefined> {
    const sources = [
        { mbid: releaseMBID, path: `/release/${releaseMBID}` },
        { mbid: releaseGroupMBID, path: `/release-group/${releaseGroupMBID}` },
    ];
    if (preferReleaseGroup) sources.reverse();

    for (const { mbid, path } of sources) {
        if (!mbid) continue;
        const url = await fetchCoverArtArchive(mbid, path).catch(() => null);
        if (url) return url;
    }

    return fallbackToYoutubeThumbnail(originUrl);
}

async function tryLookup(query: string, dismax: boolean, duration?: number): Promise<Record<string, any> | undefined> {
    const params = new URLSearchParams({
        fmt: "json",
        dismax: `${dismax}`
    });
    const recordings = await fetch("https://musicbrainz.org/ws/2/recording/?" + params + "&query=" + query, {
        headers: { "User-Agent": VENCORD_USER_AGENT }
    })
        .then(res => res.ok ? res.json() : Promise.reject(new Error(`${res.status} ${res.statusText}`)))
        .then(json => json.recordings);

    if (duration != null) {
        return recordings.find(recording => Math.abs(recording.length - duration) <= 1000) ?? recordings[0];
    }

    return recordings[0];
}

async function getUrls(
    additionalInfo: Record<string, string> | undefined,
    trackName: string,
    artistName: string,
    releaseName: string
): Promise<Partial<TrackData>> {
    // Well tagged music will have MBIDs which we can use directly. These are optional but highly recommended in ListenBrainz scrobbles.
    // If your music doesn't have these, it's highly recommended to use https://picard.musicbrainz.org/ to automatically add them
    if (additionalInfo?.recording_mbid) {
        const { release_group_mbid, release_mbid, recording_mbid, artist_mbids, origin_url } = additionalInfo;

        return {
            imageURL: await fetchCoverArt({
                releaseMBID: release_mbid,
                releaseGroupMBID: release_group_mbid,
                originUrl: origin_url,
            }),
            trackURL: url(`/track/${recording_mbid}`),
            albumURL: release_mbid
                ? url(`/release/${release_mbid}`)
                : release_group_mbid
                    ? url(`/release-group/${release_group_mbid}`)
                    : undefined,
            artistURL: artist_mbids?.length ? url(`/artist/${artist_mbids[0]}`) : undefined,
        };
    }

    // If no MBIDs are present, try searching MusicBrainz: first by ISRC (if present), then by name.
    const nameQuery = encodeURIComponent(`${trackName} ${artistName} ${releaseName || ""}`.toLowerCase());

    const duration = additionalInfo?.duration_ms != null
        ? parseInt(additionalInfo.duration_ms)
        : additionalInfo?.duration != null
            ? parseInt(additionalInfo.duration) * 1000
            : undefined;

    const queries: { query: string; dismax: boolean; duration?: number; }[] = [
        ...(additionalInfo?.isrc
            ? [{ query: encodeURIComponent(`isrc:${additionalInfo.isrc}`), dismax: false }]
            : []),
        { query: nameQuery, dismax: true, duration: duration },
    ];

    const getCacheKey = ({ query, dismax, duration }: { query: string; dismax: boolean; duration?: number; }) =>
        `${dismax ? "dismax:" : ""}${query}` + (duration != null ? ` (${duration})` : "");

    for (const q of queries) {
        const cacheKey = getCacheKey(q);

        if (metadataCache.has(cacheKey)) {
            return metadataCache.get(cacheKey) ?? {};
        }

        const metadata = await tryLookup(q.query, q.dismax, q.duration);
        if (!metadata) continue;

        const artist = metadata["artist-credit"]?.[0]?.artist;
        const release = metadata.releases?.find((release: { title: string; }) => release.title === releaseName) || metadata.releases?.[0];

        const data: Partial<TrackData> = {
            imageURL: await fetchCoverArt({
                releaseMBID: release?.id,
                releaseGroupMBID: release?.["release-group"]?.id,
                originUrl: additionalInfo?.origin_url,
            }, true),
            trackURL: url(`/track/${metadata.id}/`),
            albumURL: release?.id
                ? url(`/release/${release.id}/`)
                : release?.["release-group"]?.id
                    ? url(`/release-group/${release["release-group"].id}/`)
                    : undefined,
            artistURL: artist?.id ? url(`/artist/${artist.id}/`) : undefined,
            album: additionalInfo?.release_name ?? release?.title ?? "Unknown",
        };
        metadataCache.set(cacheKey, data);
        return data;
    }

    const fallback: Partial<TrackData> = additionalInfo?.origin_url
        ? { imageURL: fallbackToYoutubeThumbnail(additionalInfo.origin_url) }
        : {};
    metadataCache.set(getCacheKey(queries.at(-1)!), fallback);

    return fallback;
}

export const ListenBrainzScrobbler: ScrobblerBackend = {
    name: "ListenBrainz",
    id: "listenbrainz",

    async fetchTrackData(): Promise<TrackData | null> {
        try {
            const res = await fetch(apiUrl(`/1/user/${settings.store.username}/playing-now`));
            if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);

            const data = await res.json().then(json => json.payload?.listens[0]);
            if (!data?.playing_now || !data?.track_metadata)
                return null;

            const { track_name, artist_name, release_name, additional_info } = data.track_metadata;

            const trackData = {
                name: track_name || "Unknown",
                artist: artist_name,
                album: release_name || "Unknown",
                serviceName: additional_info?.music_service_name || additional_info?.submission_client,
                ...await getUrls(additional_info, track_name, artist_name, release_name)
            } as TrackData;

            return trackData;
        } catch (e) {
            logger.error("Failed to query ListenBrainz API", e);
            // will clear the rich presence if API fails
            return null;
        }
    },

    getUserURL(username: string): string {
        return url(`/user/${username}`);
    }
};
