/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export interface Gif {
    url: string;
    src: string;
    video: boolean;
    name: string;
    tags: string[];
    folders: string[];
    pinned: boolean;
    added: number;
    used: number;
    lastUsed: number;
}
export interface Folder {
    id: string;
    name: string;
}
export interface Library {
    version: 1;
    folders: Folder[];
    gifs: Gif[];
}
export const empty = (): Library => ({ version: 1, folders: [], gifs: [] });
export const ALL = "*";
export const UNSORTED = "?";
export const PINNED = "!";
export function safeUrl(value: unknown): string {
    if (typeof value !== "string" || value.length > 8192)
        return "";
    try {
        const u = new URL(value.trim());
        return u.protocol === "https:" && !u.username && !u.password ? u.href : "";
    }
    catch {
        return "";
    }
}
function title(url: string) {
    try {
        return decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() || "GIF").replace(/\.(gif|webm|mp4|webp)$/i, "").replace(/[-_]+/g, " ").slice(0, 100) || "GIF";
    }
    catch {
        return "GIF";
    }
}
export function newGif(url: unknown, src?: unknown, video = false): Gif | null {
    const u = safeUrl(url);
    if (!u)
        return null;
    const s = safeUrl(src) || u;
    return { url: u, src: s, video: video || /\.(mp4|webm)(?:[?#]|$)/i.test(s), name: title(u), tags: [], folders: [], pinned: false, added: Date.now(), used: 0, lastUsed: 0 };
}
const strings = (v: unknown): string[] => Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string").map(x => x.trim().slice(0, 100)).filter(Boolean))] : [];
const num = (v: unknown, fallback = 0) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback;
export function merge(db: Library, items: Gif[]): Library {
    const map = new Map(db.gifs.map(g => [g.url, g]));
    for (const g of items)
        if (!map.has(g.url))
            map.set(g.url, g);
    return { ...db, gifs: [...map.values()] };
}
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function normalize(raw: unknown): Library {
    if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.folders) || !Array.isArray(raw.gifs))
        throw new Error("Invalid backup format");
    const folders: Folder[] = [];
    const ids = new Set([ALL, UNSORTED, PINNED]);
    for (const f of raw.folders) {
        if (!isRecord(f) || typeof f.id !== "string" || !f.id || ids.has(f.id) || typeof f.name !== "string" || !f.name.trim())
            continue;
        ids.add(f.id);
        folders.push({ id: f.id, name: f.name.trim().slice(0, 80) });
    }
    const valid = new Set(folders.map(f => f.id));
    const gifs: Gif[] = [];
    for (const g of raw.gifs) {
        if (!isRecord(g))
            continue;
        const base = newGif(g.url, g.src, g.video === true);
        if (!base)
            continue;
        gifs.push({ ...base, name: typeof g.name === "string" ? g.name.trim().slice(0, 150) || base.name : base.name,
            tags: strings(g.tags), folders: strings(g.folders).filter(id => valid.has(id)), pinned: g.pinned === true,
            added: num(g.added, 0), used: num(g.used), lastUsed: num(g.lastUsed) });
    }
    return merge({ version: 1, folders, gifs: [] }, gifs);
}
export function assign(db: Library, urls: Set<string>, folder: string, move = false): Library {
    if (folder !== UNSORTED && !db.folders.some(f => f.id === folder))
        return db;
    return { ...db, gifs: db.gifs.map(g => !urls.has(g.url) ? g : { ...g, folders: folder === UNSORTED ? [] : move ? [folder] : [...new Set([...g.folders, folder])] }) };
}
export function removeFolder(db: Library, id: string): Library {
    return { ...db, folders: db.folders.filter(f => f.id !== id), gifs: db.gifs.map(g => ({ ...g, folders: g.folders.filter(f => f !== id) })) };
}
export function filterGifs(db: Library, folder: string, query: string, sort: string): Gif[] {
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const names = new Map(db.folders.map(f => [f.id, f.name]));
    return db.gifs.filter(g => (folder === ALL || (folder === UNSORTED ? !g.folders.length : folder === PINNED ? g.pinned : g.folders.includes(folder))) &&
        terms.every(t => [g.name, g.url, ...g.tags, ...g.folders.map(f => names.get(f) || "")].join(" ").toLowerCase().includes(t)))
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || (sort === "name" ? a.name.localeCompare(b.name) : sort === "used" ? b.used - a.used : sort === "recent" ? b.lastUsed - a.lastUsed : b.added - a.added));
}
