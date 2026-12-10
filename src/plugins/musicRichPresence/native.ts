/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { IpcMainInvokeEvent } from "electron";

const UserNameRegex = /^[\w-]{2,15}$/;

export async function fetchLastFmRecentTracksHtml(_event: IpcMainInvokeEvent, username: string) {
    if (!UserNameRegex.test(username)) {
        throw new Error("Invalid Last.FM username");
    }

    const url = `https://www.last.fm/user/${encodeURIComponent(username)}/partial/recenttracks`;

    // Last.fm has anti-spam which serves the user a 503 page (with http status code 600 (yes, 600)) about 50% of the time.
    // I got this error page even in real chrome browser when not logged in.
    // So adding the browser headers itself didn't help much.
    // What actually made the difference was the cookie field. Some of these values are only sent in a real browser when logged in.
    // Adding them here, even without a logged-in session cookie, seems to solve it
    const res = await fetch(url, {
        headers: {
            "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/jxl,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
            "accept-language": "en-US,en;q=0.9",
            "cache-control": "no-cache",
            "pragma": "no-cache",
            "priority": "u=0, i",
            "upgrade-insecure-requests": "1",
            "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
            "sec-ch-ua": '"Chromium";v="158", "Not.A/Brand";v="24", "Google Chrome";v="158"',
            "sec-ch-ua-mobile": "?0",
            "sec-ch-ua-platform": '"Windows"',
            "sec-fetch-dest": "document",
            "sec-fetch-mode": "navigate",
            "sec-fetch-site": "none",
            "sec-fetch-user": "?1",
            "cookie": "lfmjs=1; X-UA-Device-Type=desktop; X-UA-Country-Code=US; lpfrmo=0; lfmanon=0; not_first_visit=1"
        }
    });

    if (!res.ok) {
        throw new Error(`Failed to fetch Last.FM recent tracks: ${res.status} ${res.statusText}`);
    }

    return await res.text();
}
