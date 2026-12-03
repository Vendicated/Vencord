/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { IpcMainInvokeEvent } from "electron";

const UserNameRegex = /^[\w-]{2,15}$/;

export async function fetchLastFmProfileHtml(_event: IpcMainInvokeEvent, username: string) {
    if (!UserNameRegex.test(username)) {
        throw new Error("Invalid Last.FM username");
    }

    const url = `https://www.last.fm/user/${encodeURIComponent(username)}`;
    const res = await fetch(url, {
        headers: {
            "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36"
        }
    });

    if (!res.ok)
        throw new Error(`Failed to fetch Last.FM profile: ${res.status} ${res.statusText}`);

    return await res.text();
}
