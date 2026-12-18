/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Devs } from "@utils/constants";
import definePlugin, { OptionType, PluginNative } from "@utils/types";
import { CloudUpload as TCloudUpload } from "@vencord/discord-types";
import { CloudUploadPlatform } from "@vencord/discord-types/enums";
import { findByPropsLazy, findLazy } from "@webpack";
import { ChannelStore, GuildChannelStore, GuildStore, RestAPI, showToast, useState } from "@webpack/common";

const CloudUpload: typeof TCloudUpload = findLazy(m => m.prototype?.trackUploadFinished);
const MessageActions = findByPropsLazy("sendMessage", "editMessage");
const Native = VencordNative.pluginHelpers.GifAttachLink as PluginNative<typeof import("./native")>;

const GIF_URL = /^https:\/\/(tenor\.com\/view\/\S+|([\w-]+\.)?giphy\.com\/\S+|([\w-]+\.)?tenor\.com\/\S+|klipy\.com\/\S+|\S+\.gif(\?\S*)?)$/i;

function GuildIcon({ id, icon, name }: { id: string; icon?: string | null; name: string; }) {
    const base = { width: 32, height: 32, borderRadius: 10, flexShrink: 0 } as const;
    if (icon) {
        const ext = icon.startsWith("a_") ? "gif" : "png";
        return <img src={`https://cdn.discordapp.com/icons/${id}/${icon}.${ext}?size=64`} alt="" style={{ ...base, objectFit: "cover" }} />;
    }
    const acronym = name.split(/\s+/).map(w => w[0]).join("").slice(0, 3);
    return (
        <div style={{ ...base, display: "grid", placeItems: "center", background: "var(--background-mod-strong)", color: "var(--text-default)", fontSize: 11, fontWeight: 600 }}>
            {acronym}
        </div>
    );
}

const pill = (active = false) => ({
    padding: "4px 10px",
    borderRadius: 6,
    border: "none",
    cursor: "pointer",
    fontSize: 12,
    fontWeight: 600,
    background: active ? "var(--brand-500)" : "var(--background-mod-strong)",
    color: active ? "#fff" : "var(--text-default)",
} as const);

function ChannelPicker({ guildId }: { guildId: string; }) {
    const [, force] = useState(0);
    const [q, setQ] = useState("");
    const groups = GuildChannelStore.getChannels(guildId);
    const channels = [...(groups.SELECTABLE ?? []), ...(groups.VOCAL ?? [])]
        .map((x: any) => x.channel)
        .filter((c: any) => c && c.name?.toLowerCase().includes(q.trim().toLowerCase()));
    const picked = new Set(settings.store.channels[guildId] ?? []);

    const save = () => {
        settings.store.channels = { ...settings.store.channels, [guildId]: [...picked] };
        force(n => n + 1);
    };
    const toggle = (id: string) => { picked.has(id) ? picked.delete(id) : picked.add(id); save(); };

    return (
        <div style={{ padding: "4px 10px 10px 54px", display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input
                    value={q}
                    onChange={e => setQ(e.currentTarget.value)}
                    placeholder="Search channels..."
                    style={{ flex: 1, padding: "5px 10px", borderRadius: 6, border: "1px solid var(--border-subtle)", background: "var(--background-mod-subtle)", color: "var(--text-default)", outline: "none" }}
                />
                <button type="button" style={pill()} onClick={() => { picked.clear(); save(); }}>All channels</button>
            </div>
            <span style={{ color: "var(--text-muted)", fontSize: 12 }}>
                {picked.size ? "Only the checked channels." : "Nothing checked, works in every channel."}
            </span>
            <div style={{ maxHeight: 180, overflowY: "auto", display: "flex", flexDirection: "column", gap: 1 }}>
                {channels.map((c: any) => (
                    <label key={c.id} style={{ display: "flex", gap: 8, alignItems: "center", cursor: "pointer", padding: "2px 4px", color: "var(--text-default)" }}>
                        <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} />
                        <span style={{ color: "var(--text-muted)" }}>{c.type === 2 || c.type === 13 ? "🔊" : "#"}</span> {c.name}
                    </label>
                ))}
                {!channels.length && <span style={{ color: "var(--text-muted)" }}>No channels found.</span>}
            </div>
        </div>
    );
}

function GuildPicker() {
    const [query, setQuery] = useState("");
    const [onlySelected, setOnlySelected] = useState(false);
    const [open, setOpen] = useState<string | null>(null);
    const [, force] = useState(0);
    const selected = new Set(settings.store.guilds);
    const all = Object.values(GuildStore.getGuilds()).sort((a, b) => a.name.localeCompare(b.name));
    const q = query.trim().toLowerCase();
    const shown = all.filter(g => (!q || g.name.toLowerCase().includes(q)) && (!onlySelected || selected.has(g.id)));

    const commit = () => { settings.store.guilds = [...selected]; force(n => n + 1); };
    const toggle = (id: string) => { selected.has(id) ? selected.delete(id) : selected.add(id); commit(); };
    const setMany = (on: boolean) => { shown.forEach(g => on ? selected.add(g.id) : selected.delete(g.id)); commit(); };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <input
                value={query}
                onChange={e => setQuery(e.currentTarget.value)}
                placeholder="Search servers..."
                style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border-subtle)", background: "var(--background-mod-subtle)", color: "var(--text-default)", outline: "none" }}
            />
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span style={{ color: "var(--text-muted)", fontSize: 12, marginRight: "auto" }}>
                    {selected.size} of {all.length} selected
                </span>
                <button type="button" style={pill(onlySelected)} onClick={() => setOnlySelected(v => !v)}>Selected only</button>
                <button type="button" style={pill()} onClick={() => setMany(true)}>Select shown</button>
                <button type="button" style={pill()} onClick={() => setMany(false)}>Clear shown</button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 2, maxHeight: 340, overflowY: "auto", paddingRight: 4 }}>
                {shown.map(g => {
                    const on = selected.has(g.id);
                    const picked = settings.store.channels[g.id] ?? [];
                    const expanded = open === g.id && on;
                    return (
                        <div key={g.id} style={{ borderRadius: 8, background: on ? "var(--background-mod-subtle)" : "transparent", border: on ? "1px solid var(--brand-500)" : "1px solid transparent" }}>
                            <div onClick={() => toggle(g.id)} style={{ display: "flex", alignItems: "center", gap: 12, padding: "6px 10px", cursor: "pointer" }}>
                                <GuildIcon id={g.id} icon={g.icon} name={g.name} />
                                <span style={{ flex: 1, color: "var(--text-default)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g.name}</span>
                                {on && (
                                    <button
                                        type="button"
                                        style={pill(expanded)}
                                        onClick={e => { e.stopPropagation(); setOpen(expanded ? null : g.id); }}
                                    >
                                        {picked.length ? `${picked.length} channel${picked.length > 1 ? "s" : ""}` : "All channels"} {expanded ? "▴" : "▾"}
                                    </button>
                                )}
                                <input type="checkbox" checked={on} readOnly style={{ pointerEvents: "none" }} />
                            </div>
                            {expanded && <ChannelPicker guildId={g.id} />}
                        </div>
                    );
                })}
                {!shown.length && <div style={{ color: "var(--text-muted)", padding: 12 }}>No servers found.</div>}
            </div>
        </div>
    );
}

const settings = definePluginSettings({
    guilds: {
        type: OptionType.CUSTOM,
        default: [] as string[],
    },
    channels: {
        type: OptionType.CUSTOM,
        default: {} as Record<string, string[]>,
    },
    guildList: {
        type: OptionType.COMPONENT,
        description: "Servers where GIFs are also attached as files. Open a server's channel list to limit it to specific channels (none picked = all channels).",
        component: GuildPicker,
    },
    dms: {
        type: OptionType.BOOLEAN,
        description: "Also work in DMs and group chats",
        default: false,
    },
});

const log = (...a: any[]) => console.log("[GifAttachLink]", ...a);
let skipContent: string | null = null;
let originalSend: any = null;

function allowed(channelId: string) {
    const ch = ChannelStore.getChannel(channelId);
    const guildId = ch?.guild_id;
    if (!guildId) return settings.store.dms;
    if (!settings.store.guilds.includes(guildId)) return false;
    // no channel picked for this server = every channel
    const picked = settings.store.channels[guildId];
    if (!picked?.length) return true;
    return picked.includes(channelId) || (!!ch.parent_id && picked.includes(ch.parent_id));
}

// picker link -> real media url (klipy pages are behind cloudflare, so we need the picker's own src)
const mediaByLink = new Map<string, string>();

async function makeUpload(url: string, channelId: string) {
    const media = mediaByLink.get(url);
    log("resolve", url, "->", media ?? "(page)");
    const target = (media ?? url).replace(/&+$/, "");
    let res;
    try {
        res = await Native.fetchGif(target, !!media);
    } catch (e) {
        // Discord CDN links are signed and expire (404/403), ask Discord for a fresh signature
        if (!/discordapp\.(com|net)\/attachments\//.test(target) || !/HTTP 40[34]/.test(String(e))) throw e;
        const r = await RestAPI.post({ url: "/attachments/refresh-urls", body: { attachment_urls: [target] } });
        const fresh = r.body?.refreshed_urls?.[0]?.refreshed;
        log("refreshed expired cdn url", !!fresh);
        if (!fresh) throw e;
        res = await Native.fetchGif(fresh, false);
    }
    const { data, type } = res;
    const ext = type.includes("png") ? "png" : type.includes("webp") ? "webp" : type.includes("mp4") ? "mp4" : "gif";
    const file = new File([data], "gif." + ext, { type });
    log("downloaded", type, data.byteLength);
    return new CloudUpload({ file, isThumbnail: false, platform: CloudUploadPlatform.WEB }, channelId);
}

export default definePlugin({
    name: "GifAttachLink",
    description: "Sends GIFs as an attachment and keeps the link in the same message (selected servers only).",
    authors: [Devs.sheduxdev],
    settings,

    patches: [{
        find: ".insertGIF(",
        replacement: {
            match: /insertGIF\((\i)\)\{/,
            replace: "$&$self.rememberGif($1);"
        }
    }],

    rememberGif(gif: any) {
        const media = gif?.gif_src || gif?.src;
        if (gif?.url && typeof media === "string") mediaByLink.set(gif.url, media);
    },

    // typed / pasted links (chat input)
    async onBeforeMessageSend(channelId, msg, options) {
        const content = msg.content.trim();
        if (!GIF_URL.test(content) || !allowed(channelId)) return;
        try {
            (options.attachmentsToUpload ??= []).push(await makeUpload(content, channelId));
            skipContent = msg.content;
            log("attached (input)", content);
        } catch (e) {
            console.error("[GifAttachLink]", e);
            showToast({ text: "GifAttachLink: " + String((e as any)?.message ?? e).replace(/^.*?']: (Error: )?/, ""), variant: "danger" } as any);
        }
    },

    // GIF picker calls sendMessage directly and skips the hook above
    start() {
        originalSend = MessageActions.sendMessage;
        MessageActions.sendMessage = async function (this: any, channelId: string, msg: any, wait: any, extra: any, ...rest: any[]) {
            try {
                const content = String(msg?.content ?? "").trim();
                if (skipContent !== null && msg?.content === skipContent) {
                    skipContent = null;
                } else if (GIF_URL.test(content) && allowed(channelId) && !extra?.attachmentsToUpload?.length) {
                    log("picker send", content);
                    const upload = await makeUpload(content, channelId);
                    extra = { ...extra, attachmentsToUpload: [upload] };
                    log("attached (picker)");
                }
            } catch (e) {
                console.error("[GifAttachLink]", e);
            showToast({ text: "GifAttachLink: " + String((e as any)?.message ?? e).replace(/^.*?']: (Error: )?/, ""), variant: "danger" } as any);
            }
            return originalSend.call(this, channelId, msg, wait, extra, ...rest);
        };
    },

    stop() {
        if (originalSend) MessageActions.sendMessage = originalSend;
        originalSend = null;
    },
});
