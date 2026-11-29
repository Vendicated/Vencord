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
const coverArtCache = new TTLMap<string, string | null>(15 * 60 * 1000);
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

async function fetchCoverArtArchive(id: string, path: string): Promise<string | null> {
    if (coverArtCache.has(id)) {
        return coverArtCache.get(id) ?? null;
    }

    const res = await fetch(`https://coverartarchive.org${path}`);
    if (res.status === 404) {
        coverArtCache.set(id, null);
        return null;
    }
    if (!res.ok) {
        throw new Error(`${res.status} ${res.statusText}`);
    }

    const json = await res.json();
    const image = json.images?.find((img: { front?: boolean; }) => img.front) ?? json.images?.[0];
    const imageUrl: string | null = image?.thumbnails?.large ?? image?.thumbnails?.["500"] ?? image?.thumbnails?.small ?? image?.image ?? null;

    coverArtCache.set(id, imageUrl);
    return imageUrl;
}

async function fetchCoverArt(
    caaReleaseMBID?: string,
    releaseMBID?: string,
    releaseGroupMBID?: string,
    originUrl?: string
): Promise<string | undefined> {
    return (
        (caaReleaseMBID && await fetchCoverArtArchive(caaReleaseMBID, `/release/${caaReleaseMBID}`).catch(() => null)) ||
        (releaseMBID && releaseMBID !== caaReleaseMBID && await fetchCoverArtArchive(releaseMBID, `/release/${releaseMBID}`).catch(() => null)) ||
        (releaseGroupMBID && await fetchCoverArtArchive(releaseGroupMBID, `/release-group/${releaseGroupMBID}`).catch(() => null)) ||
        fallbackToYoutubeThumbnail(originUrl)
    );
}

async function tryLookup(query: string): Promise<Record<string, any> | undefined> {
    const params = new URLSearchParams({
        fmt: "json",
        limit: "1"
    });
    return await fetch("https://musicbrainz.org/ws/2/recording/?" + params + "&query=" + query, {
        headers: { "User-Agent": VENCORD_USER_AGENT }
    })
        .then(res => res.ok ? res.json() : Promise.reject(new Error(`${res.status} ${res.statusText}`)))
        .then(json => json.recordings?.[0]);
}

async function getUrls(
    additionalInfo: Record<string, any> | undefined,
    mbidMapping: Record<string, any> | undefined,
    trackName: string,
    artistName: string,
    releaseName: string
): Promise<Partial<TrackData>> {
    const recordingMBID: string | undefined = additionalInfo?.recording_mbid || mbidMapping?.recording_mbid;
    const caaReleaseMBID: string | undefined = mbidMapping?.caa_release_mbid || additionalInfo?.caa_release_mbid;
    const releaseMBID: string | undefined = additionalInfo?.release_mbid || mbidMapping?.release_mbid;
    const releaseGroupMBID: string | undefined = additionalInfo?.release_group_mbid || mbidMapping?.release_group_mbid;
    const artistMBIDs: unknown = additionalInfo?.artist_mbids?.length ? additionalInfo.artist_mbids : mbidMapping?.artist_mbids;
    const originUrl: string | undefined = additionalInfo?.origin_url;

    // Well tagged music will have MBIDs which we can use directly. These are optional but highly recommended in ListenBrainz scrobbles.
    // If your music doesn't have these, it's highly recommended to use https://picard.musicbrainz.org/ to automatically add them
    if (recordingMBID) {
        return {
            imageURL: await fetchCoverArt(caaReleaseMBID, releaseMBID, releaseGroupMBID, originUrl),
            trackURL: url(`/track/${recordingMBID}`),
            albumURL: releaseMBID
                ? url(`/release/${releaseMBID}`)
                : releaseGroupMBID
                    ? url(`/release-group/${releaseGroupMBID}`)
                    : undefined,
            artistURL: Array.isArray(artistMBIDs) && artistMBIDs.length ? url(`/artist/${artistMBIDs[0]}`) : undefined,
        };
    }

    // If no MBIDs are present, try searching MusicBrainz: first by ISRC (if present), then by name.
    const nameQuery = encodeURIComponent(
        `artist:"${artistName}" AND recording:"${trackName}"${releaseName ? ` AND release:"${releaseName}"` : ""}`
    ).replace(/[!()*\-~]/g, "\\$&");

    const queries = additionalInfo?.isrc
        ? [encodeURIComponent(`isrc:${additionalInfo.isrc}`), nameQuery]
        : [nameQuery];

    let hadLookupError = false;
    for (const query of queries) {
        if (metadataCache.has(query)) {
            return metadataCache.get(query) ?? {};
        }

        const metadata = await tryLookup(query).catch(e => {
            logger.warn("MusicBrainz lookup failed", e);
            hadLookupError = true;
            return undefined;
        });
        if (!metadata) continue;

        const artist = metadata["artist-credit"]?.[0]?.artist;
        const release = metadata.releases?.find((release: { title: string; }) => release.title === releaseName) || metadata.releases?.[0];

        const data: Partial<TrackData> = {
            imageURL: await fetchCoverArt(
                caaReleaseMBID,
                release?.id || releaseMBID,
                release?.["release-group"]?.id || releaseGroupMBID,
                originUrl
            ),
            trackURL: url(`/track/${metadata.id}/`),
            albumURL: release?.id
                ? url(`/release/${release.id}/`)
                : release?.["release-group"]?.id
                    ? url(`/release-group/${release["release-group"].id}/`)
                    : undefined,
            artistURL: artist?.id ? url(`/artist/${artist.id}/`) : undefined,
            album: releaseName || release?.title || "Unknown",
        };
        metadataCache.set(query, data);
        return data;
    }

    const imageURL = await fetchCoverArt(caaReleaseMBID, releaseMBID, releaseGroupMBID, originUrl);
    const fallback: Partial<TrackData> = imageURL ? { imageURL } : {};
    if (!hadLookupError) {
        metadataCache.set(queries.at(-1)!, fallback);
    }

    return fallback;
}

export const ListenBrainzScrobbler: ScrobblerBackend = {
    name: "ListenBrainz",
    id: "listenbrainz",

    async fetchTrackData(): Promise<TrackData | null> {
        try {
            const res = await fetch(apiUrl(`/1/user/${settings.store.username}/playing-now`));
            if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);

            const data = await res.json().then(json => json.payload?.listens?.[0]);
            if (!data?.playing_now || !data?.track_metadata)
                return null;

            const { track_name, artist_name, release_name, additional_info, mbid_mapping } = data.track_metadata;

            const trackData = {
                name: track_name || "Unknown",
                artist: artist_name,
                album: release_name || "Unknown",
                serviceName: additional_info?.music_service_name || additional_info?.submission_client,
                ...await getUrls(additional_info, mbid_mapping, track_name, artist_name, release_name)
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
