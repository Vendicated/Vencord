/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { BrowserWindow, IpcMainInvokeEvent } from "electron";

const MEDIA_HOSTS = /(^|\.)(tenor\.com|giphy\.com|klipy\.com|discordapp\.net|discordapp\.com)$/i;
const MAX_BYTES = 25 * 1024 * 1024;
const pageCache = new Map<string, string>();

async function get(url: string, trusted = false) {
    const u = new URL(url);
    if (u.protocol !== "https:" || (!trusted && !MEDIA_HOSTS.test(u.hostname))) throw new Error("Disallowed host: " + u.hostname);
    return fetch(u, { redirect: "follow", headers: { "user-agent": "Mozilla/5.0" } });
}

function pickMedia(urls: string[]) {
    const clean = urls.map(u => u.replace(/&amp;/g, "&"));
    return clean.find(u => /\.gif(\?|$)/i.test(u)) ?? clean.find(u => /\.(webp|png)(\?|$)/i.test(u)) ?? clean[0];
}

function fromHtml(html: string) {
    const urls: string[] = [];
    for (const tag of html.match(/<meta[^>]+>/gi) ?? []) {
        if (!/(property|name)=["'](og:image|og:video|og:video:url|twitter:image)["']/i.test(tag)) continue;
        const c = tag.match(/content=["']([^"']+)["']/i);
        if (c) urls.push(c[1]);
    }
    return pickMedia(urls);
}

// Cloudflare-protected pages (klipy): load in a hidden real browser window so the JS challenge passes
async function viaBrowser(url: string): Promise<string> {
    const win = new BrowserWindow({ show: false, webPreferences: { partition: "gifattachlink", sandbox: true } });
    try {
        win.loadURL(url).catch(() => { });
        for (let i = 0; i < 25; i++) {
            await new Promise(r => setTimeout(r, 1000));
            const urls: string[] = await win.webContents.executeJavaScript(
                "[...document.querySelectorAll('meta')].filter(m=>/^(og:image|og:video|og:video:url|twitter:image)$/.test(m.getAttribute('property')||m.name)).map(m=>m.content)"
            ).catch(() => []);
            if (urls.length) return pickMedia(urls);
        }
        throw new Error("gif url not found (challenge timeout)");
    } finally {
        win.destroy();
    }
}

async function resolvePage(url: string) {
    const hit = pageCache.get(url);
    if (hit) return hit;

    let media: string | undefined;
    const res = await get(url);
    if (res.ok && (res.headers.get("content-type") ?? "").includes("text/html")) media = fromHtml(await res.text());
    if (!media) media = await viaBrowser(url);
    if (!media) throw new Error("gif url not found");
    pageCache.set(url, media);
    return media;
}

// trusted = media url taken from the GIF picker itself, any https host allowed
export async function fetchGif(_: IpcMainInvokeEvent, url: string, trusted = false) {
    let res = await get(url, trusted);
    let type = res.headers.get("content-type") ?? "";

    if (type.includes("text/html") || res.status === 403) {
        res = await get(await resolvePage(url));
        type = res.headers.get("content-type") ?? "";
    }

    if (!res.ok) throw new Error("HTTP " + res.status);
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > MAX_BYTES) throw new Error("too large");
    return { data: buf, type: type || "image/gif" };
}
