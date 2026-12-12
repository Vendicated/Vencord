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

type MusicBrainzMetadata = Record<string, any>;

// 15 minutes
const coverArtCache = new TTLMap<string, string | null>(15 * 60 * 1000);
const metadataCache = new TTLMap<string, MusicBrainzMetadata | null>(15 * 60 * 1000);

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

async function fetchCoverArt(releaseMBID?: string, releaseGroupMBID?: string, originUrl?: string): Promise<string | undefined> {
    return (
        (releaseMBID && await fetchCoverArtArchive(releaseMBID, `/release/${releaseMBID}`).catch(() => null)) ||
        (releaseGroupMBID && await fetchCoverArtArchive(releaseGroupMBID, `/release-group/${releaseGroupMBID}`).catch(() => null)) ||
        fallbackToYoutubeThumbnail(originUrl)
    );
}

async function tryLookup(query: string): Promise<Record<string, any> | undefined> {
    const params = new URLSearchParams({
        fmt: "json",
        limit: "1"
    });
    return await fetch("https://musicbrainz.org/ws/2/recording/?" + params + "&query=" + encodeURIComponent(query), {
        headers: { "User-Agent": VENCORD_USER_AGENT }
    })
        .then(res => res.ok ? res.json() : Promise.reject(new Error(`${res.status} ${res.statusText}`)))
        .then(json => json.recordings?.[0]);
}

async function buildTrackData(
    recording: MusicBrainzMetadata,
    releaseName: string,
    originUrl?: string
): Promise<Partial<TrackData>> {
    const artist = recording["artist-credit"]?.[0]?.artist;
    const release = recording.releases?.find((release: { title: string; }) => release.title === releaseName) || recording.releases?.[0];
    const releaseMBID: string | undefined = release?.id;
    const releaseGroupMBID: string | undefined = release?.["release-group"]?.id;

    return {
        imageURL: await fetchCoverArt(releaseMBID, releaseGroupMBID, originUrl),
        trackURL: url(`/track/${recording.id}/`),
        albumURL: releaseMBID
            ? url(`/release/${releaseMBID}/`)
            : releaseGroupMBID
                ? url(`/release-group/${releaseGroupMBID}/`)
                : undefined,
        artistURL: artist?.id ? url(`/artist/${artist.id}/`) : undefined,
        album: releaseName || release?.title || "Unknown",
    };
}

async function getUrls(
    additionalInfo: Record<string, string> | undefined,
    trackName: string,
    artistName: string,
    releaseName: string
): Promise<Partial<TrackData>> {
    /**
     * When a playing-now listen is submitted to ListenBrainz, the listen is mandated only to contain
     * - track_metadata.artist_name
     * - track_metadata.track_name
     * and it may also _optionally_ contain track_metadata.release_name.
     * 
     * track_metadata.additional_info may also contain many optional fields, some of which have validation. Of interest to us
     * are track_mbid, release_mbid, release_group_mbid, spotify_id, recording_mbid, isrc, and origin_url.
     * 
     * Barring potentially recording_msid, some checks on known fields, and _flattening of the JSON structure_, additional_info
     * is essentially raw client-supplied data.
     * 
     * For the cover art, we are interested in the MBID of the Track's Release.
     * A track is different from a recording in that a recording may be part of several releases, e.g. if it was released first as a single
     * and later as an album. The cover art for a Recording released as part of an album may be different from what it was when it was
     * released as a single, so the Releases of a Recording do not necessarily have the right cover art.
     * 
     * Both Releases and Release Groups may have cover art, where the Release is more specific (e.g. the cover art for a deluxe edition of an album),
     * and the Release Group has the "canonical" cover art for the album group as a whole. We use releases where possible.
     * 
     * The ideal resolution order for cover art is then:
     * 1. The track_mbid supplied by the scrobbling client
     * 2. The release_mbid supplied by the scrobbling client
     * 3. The release_group_mbid supplied by the scrobbling client
     * 4. If none of those are supplied, then:
     *    5. Identify the track by its name, artist, and release (if supplied)
     *    6. Repeat steps 1-3 with the MBIDs of the identified track
     * 7. If none of the above succeeded, and the origin_url is a YouTube video, use the YouTube thumbnail as a fallback.
     * 
     * The MusicBrainz and Cover Art Archive APIs do not allow us to search for tracks directly. Thus, we omit step 1, identify the
     * Recording in step 5, and _guess_ the Release from the releases of the Recording. For recordings, we can use the scrobbler-supplied
     * recording_mbid, ISRC, and release name if present to help identify the correct recording.
     * 
     * It would be possible to identify the track by enumerating the tracklist of each release of the recording, but this is a lot of work.
     * 
     * For the rich presence, we also want to collect other track data, such as MusicBrainz links to the artist, release, and track.
     * Again, since tracks are not searchable, we link to the Recording instead (and hope nobody notices).
     * 
     * We end up with a best-effort approach: if the scrobbling client supplies a recording_mbid, we assume that the listen is
     * well-tagged and trust the scrobbler to provide a good release_mbid, release_group_mbid, and artist_mbids. If the scrobbler
     * does not provide a recording_mbid, we first try to identify a recording by its ISRC (if present), and otherwise by the listen's
     * track_metadata. If all else fails, we use the YouTube thumbnail fallback described above.
     * 
     * The Spotify ID is ignored for simplicity.
     * */
    if (additionalInfo?.recording_mbid) {
        const { release_group_mbid, release_mbid, recording_mbid, artist_mbids, origin_url } = additionalInfo;

        return {
            imageURL: await fetchCoverArt(release_mbid, release_group_mbid, origin_url),
            trackURL: url(`/track/${recording_mbid}`),
            albumURL: release_mbid
                ? url(`/release/${release_mbid}`)
                : release_group_mbid
                    ? url(`/release-group/${release_group_mbid}`)
                    : undefined,
            artistURL: artist_mbids?.length ? url(`/artist/${artist_mbids[0]}`) : undefined,
        };
    }

    // If no recording MBID is present, try searching MusicBrainz: first by ISRC (if present), then by name.
    const quote = (s: string) => `"${s.replace(/["\\]/g, "\\$&")}"`;
    const releaseFilter = releaseName ? ` AND release:${quote(releaseName)}` : "";
    const nameQuery = `artist:${quote(artistName)} AND recording:${quote(trackName)}${releaseFilter}`;

    const normalizedIsrc = String(additionalInfo?.isrc ?? "").replace(/[\s-]/g, "").toUpperCase();
    const isrc = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(normalizedIsrc) ? normalizedIsrc : undefined;

    const queries = isrc
        ? [`isrc:${isrc}${releaseFilter}`, nameQuery].concat(releaseName ? [`isrc:${isrc}`] : [])
        : [nameQuery];

    for (const query of queries) {
        let recording: MusicBrainzMetadata | null | undefined;

        if (metadataCache.has(query)) {
            recording = metadataCache.get(query);
        } else {
            try {
                recording = (await tryLookup(query)) ?? null;
                metadataCache.set(query, recording);
            } catch (e) {
                logger.warn("MusicBrainz lookup failed", e);
                continue;
            }
        }

        if (recording) {
            return buildTrackData(recording, releaseName, additionalInfo?.origin_url);
        }
    }

    return { imageURL: fallbackToYoutubeThumbnail(additionalInfo?.origin_url) };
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

            const { track_name, artist_name, release_name, additional_info } = data.track_metadata;

            const trackData = {
                name: track_name,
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
