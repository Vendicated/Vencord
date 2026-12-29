/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2026 Vendicated and contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import "./styles.css";

import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { Devs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";
import { Activity, Message } from "@vencord/discord-types";
import { ActivityType } from "@vencord/discord-types/enums";
import { ApplicationStore, MessageStore, PresenceStore, ReactDOM, RestAPI, useEffect, useRef, UserStore, useState, useStateFromStores } from "@webpack/common";
import type { CSSProperties } from "react";

const settings = definePluginSettings({
    showPlaying: { type: OptionType.BOOLEAN, description: "Show games (Playing)", default: true },
    showListening: { type: OptionType.BOOLEAN, description: "Show music (Listening)", default: true },
    showWatching: { type: OptionType.BOOLEAN, description: "Show Watching", default: true },
    showStreaming: { type: OptionType.BOOLEAN, description: "Show Streaming", default: true },
    showCompeting: { type: OptionType.BOOLEAN, description: "Show Competing", default: true },
    onlyFirst: { type: OptionType.BOOLEAN, description: "Only show one activity per person", default: false },
    showActivityType: { type: OptionType.BOOLEAN, description: "Show activity labels like Playing and Listening (Streaming is always shown)", default: false },
    lineStyle: {
        type: OptionType.SELECT,
        description: "Line style",
        options: [
            { label: "Side bar", value: "bar", default: true },
            { label: "Pill", value: "pill" },
            { label: "Plain text", value: "plain" },
            { label: "Outline", value: "outline" },
            { label: "Minimal", value: "minimal" },
            { label: "Badge", value: "badge" }
        ]
    },
    color: { type: OptionType.STRING, description: "Custom color, e.g. #ff4655 (empty = a color per activity type)", default: "" },
    fontSize: { type: OptionType.SLIDER, description: "Text size", markers: [12, 13, 14, 15, 16, 18], default: 14 },
    showIcon: { type: OptionType.BOOLEAN, description: "Show the small icon in the line", default: true },
    spotifyDisplay: {
        type: OptionType.SELECT,
        description: "What to show for Spotify activity",
        options: [
            { label: "Song name", value: "song", default: true },
            { label: "Spotify", value: "spotify" },
            { label: "Artist name", value: "artist" },
            { label: "Song and artist", value: "both" }
        ]
    },
    showElapsed: { type: OptionType.BOOLEAN, description: "Show elapsed time in the line", default: false },
    hoverCard: { type: OptionType.BOOLEAN, description: "Show details on hover", default: true },
    showBots: { type: OptionType.BOOLEAN, description: "Show activities of bots", default: false },
    showSelf: { type: OptionType.BOOLEAN, description: "Show your own activities", default: true },
    hiddenApps: { type: OptionType.STRING, description: "Names to hide, separated by commas", default: "" }
});

const TYPES = {
    [ActivityType.PLAYING]: { verb: "Playing", color: "#23a55a", setting: "showPlaying" },
    [ActivityType.STREAMING]: { verb: "Streaming", color: "#9b59ff", setting: "showStreaming" },
    [ActivityType.LISTENING]: { verb: "Listening to", color: "#1db954", setting: "showListening" },
    [ActivityType.WATCHING]: { verb: "Watching", color: "#ff5c5c", setting: "showWatching" },
    [ActivityType.COMPETING]: { verb: "Competing in", color: "#f0b232", setting: "showCompeting" }
} as const;

type ShownType = keyof typeof TYPES;

// application id -> icon hash, shared so each icon is only requested once
const iconCache = new Map<string, Promise<string | null>>();

function fetchIconHash(appId: string) {
    let request = iconCache.get(appId);
    if (!request) {
        request = RestAPI.get({ url: "/applications/public", query: { application_ids: appId } })
            .then(res => res.body?.[0]?.icon ?? null)
            .catch(() => {
                iconCache.delete(appId);
                return null;
            });
        iconCache.set(appId, request);
    }
    return request;
}

function useAppIcon(appId?: string) {
    const [url, setUrl] = useState<string | null>(null);

    useEffect(() => {
        setUrl(null);
        if (!appId) return;

        let alive = true;
        const cached: string | undefined = (ApplicationStore.getApplication(appId) as any)?.icon;
        (cached ? Promise.resolve(cached) : fetchIconHash(appId)).then(hash => {
            if (alive && hash) setUrl(`https://cdn.discordapp.com/app-icons/${appId}/${hash}.png?size=64`);
        });
        return () => { alive = false; };
    }, [appId]);

    return url;
}

function assetUrl(image: string | undefined, appId?: string) {
    if (!image) return null;
    const [prefix, ...rest] = image.split(":");
    const id = rest.join(":");

    if (!id) return appId ? `https://cdn.discordapp.com/app-assets/${appId}/${image}.png?size=128` : null;
    switch (prefix) {
        case "mp": return `https://media.discordapp.net/${id}`;
        case "spotify": return `https://i.scdn.co/image/${id}`;
        case "youtube": return `https://i.ytimg.com/vi/${id}/hqdefault_live.jpg`;
        case "twitch": return `https://static-cdn.jtvnw.net/previews-ttv/live_user_${id}-440x248.jpg`;
        default: return null;
    }
}

const isWebUrl = (url?: string): url is string => !!url && /^https?:\/\//i.test(url);

function formatTime(ms: number) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor(total / 60) % 60;
    const s = String(total % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

function useNow(active: boolean) {
    const [now, setNow] = useState(Date.now());
    useEffect(() => {
        if (!active) return;
        setNow(Date.now());
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [active]);
    return now;
}

function Card({ activity, position, accent, onEnter, onLeave }: {
    activity: Activity;
    position: CSSProperties;
    accent: string;
    onEnter(): void;
    onLeave(): void;
}) {
    const now = useNow(true);
    const appIcon = useAppIcon(activity.application_id);
    const { assets, timestamps, application_id: appId } = activity;
    const large = assetUrl(assets?.large_image, appId) ?? appIcon;
    const small = assetUrl(assets?.small_image, appId);
    const start = Number(timestamps?.start) || 0;
    const end = Number(timestamps?.end) || 0;
    const party = (activity as any).party?.size as [number, number] | undefined;
    const link = [activity.url, activity.details_url, assets?.large_url].find(isWebUrl);

    return (
        <div
            className="vc-chatrpc-card"
            style={{ ...position, "--chatrpc-accent": accent } as CSSProperties}
            onMouseEnter={onEnter}
            onMouseLeave={onLeave}
            onClick={e => e.stopPropagation()}
        >
            <div className="vc-chatrpc-head">{TYPES[activity.type as ShownType].verb} {activity.name}</div>
            <div className="vc-chatrpc-body">
                {large && (
                    <div className="vc-chatrpc-art">
                        <img className="vc-chatrpc-large" src={large} alt="" title={assets?.large_text} />
                        {small && <img className="vc-chatrpc-small" src={small} alt="" title={assets?.small_text} />}
                    </div>
                )}
                <div className="vc-chatrpc-info">
                    {activity.details && <div><strong>{activity.details}</strong></div>}
                    {activity.state && <div>{activity.state}{party && ` (${party[0]} of ${party[1]})`}</div>}
                    {assets?.large_text && <div className="vc-chatrpc-muted">{assets.large_text}</div>}
                    {start > 0 && !end && <div className="vc-chatrpc-muted">{formatTime(now - start)} elapsed</div>}
                    {end > 0 && !start && <div className="vc-chatrpc-muted">{formatTime(end - now)} left</div>}
                </div>
            </div>
            {start > 0 && end > start && (
                <>
                    <div className="vc-chatrpc-progress">
                        <div style={{ width: `${Math.min(100, Math.max(0, (now - start) / (end - start) * 100))}%` }} />
                    </div>
                    <div className="vc-chatrpc-muted">{formatTime(Math.min(now, end) - start)} / {formatTime(end - start)}</div>
                </>
            )}
            {link && <a className="vc-chatrpc-link" href={link} target="_blank" rel="noreferrer">Open link</a>}
        </div>
    );
}

function Line({ activity }: { activity: Activity; }) {
    const { color, fontSize, lineStyle, showIcon, showActivityType, spotifyDisplay, showElapsed, hoverCard } = settings.use();
    const meta = TYPES[activity.type as ShownType];
    const accent = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color.trim()) ? color.trim() : meta.color;

    const appIcon = useAppIcon(showIcon ? activity.application_id : undefined);
    const icon = appIcon ?? assetUrl(activity.assets?.large_image, activity.application_id);

    const start = Number(activity.timestamps?.start) || 0;
    const now = useNow(showElapsed && start > 0);

    const isSpotify = activity.type === ActivityType.LISTENING && activity.name.toLowerCase() === "spotify";
    const spotifyLabel = spotifyDisplay === "spotify"
        ? activity.name
        : spotifyDisplay === "artist"
            ? activity.state || activity.name
            : spotifyDisplay === "both"
                ? [activity.details, activity.state].filter(Boolean).join(" - ") || activity.name
                : activity.details || activity.name;

    const [position, setPosition] = useState<CSSProperties | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout>>(void 0 as any);
    useEffect(() => () => clearTimeout(timer.current), []);

    const keepOpen = () => clearTimeout(timer.current);
    const closeSoon = () => {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setPosition(null), 200);
    };

    function open(element: HTMLElement) {
        keepOpen();
        if (!hoverCard) return;
        const rect = element.getBoundingClientRect();
        timer.current = setTimeout(() => {
            const left = Math.max(8, Math.min(rect.left, window.innerWidth - 308));
            // open upwards when the line is in the lower half of the window
            setPosition(rect.top > window.innerHeight / 2
                ? { left, bottom: window.innerHeight - rect.top + 6 }
                : { left, top: rect.bottom + 6 });
        }, position ? 0 : 200);
    }

    return (
        <>
            <div
                className={`vc-chatrpc-line vc-chatrpc-${lineStyle}`}
                style={{ "--chatrpc-accent": accent, "--chatrpc-font": `${fontSize}px` } as CSSProperties}
                onMouseEnter={e => open(e.currentTarget)}
                onMouseLeave={closeSoon}
            >
                {(showActivityType || activity.type === ActivityType.STREAMING) && <span>{meta.verb}</span>}
                {showIcon && icon && <img src={icon} alt="" width={fontSize + 3} height={fontSize + 3} />}
                <span><strong>{isSpotify ? spotifyLabel : activity.name}</strong></span>
                {showElapsed && start > 0 && <span>{formatTime(now - start)}</span>}
            </div>
            {position && hoverCard && ReactDOM.createPortal(
                <Card activity={activity} position={position} accent={accent} onEnter={keepOpen} onLeave={closeSoon} />,
                document.body
            )}
        </>
    );
}

function ChatRPC({ userId, isBot }: { userId: string; isBot: boolean; }) {
    const config = settings.use();
    const all = useStateFromStores([PresenceStore], () => PresenceStore.getActivities(userId));

    const hidden = config.hiddenApps.toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
    const allowed = (config.showBots || !isBot) && (config.showSelf || userId !== UserStore.getCurrentUser()?.id);
    let activities = !allowed ? [] : all.filter(a => {
        const meta = TYPES[a.type as ShownType]; // custom and hang statuses have no entry
        return meta && config[meta.setting] && !hidden.includes(a.name.toLowerCase());
    });
    if (config.onlyFirst) activities = activities.slice(0, 1);
    if (!activities.length) return null;

    return (
        <div className="vc-chatrpc-list">
            {activities.map((a, i) => <Line key={`${a.application_id ?? a.name}-${a.type}-${i}`} activity={a} />)}
        </div>
    );
}

function isFirstMessageFromAuthor(message: Message) {
    const messages = MessageStore.getMessages(message.channel_id)._array;
    const index = messages.findIndex(candidate => candidate.id === message.id);
    return index <= 0 || messages[index - 1].author.id !== message.author.id;
}

export default definePlugin({
    name: "ChatRPC",
    description: "Shows what people are playing, listening to and watching under their username in chat",
    authors: [Devs.xAyman],
    settings,

    patches: [{
        find: ".SEND_FAILED,",
        replacement: {
            // Insert as the first child of message content, before the message text. i couldn't use the decorationapi because it requires raw DOM manipulation and it's against plugin rules.
            match: /\]:\i\.isUnsupported.{0,20}?,children:\[/,
            replace: "$&$self.renderChatRPC(arguments[0]),"
        }
    }],

    renderChatRPC: ErrorBoundary.wrap(({ message, compact, isRepliedMessage }: {
        message?: Message;
        compact?: boolean;
        isRepliedMessage?: boolean;
    }) =>
        compact || isRepliedMessage || !message?.author || !isFirstMessageFromAuthor(message)
            ? null
            : <ChatRPC userId={message.author.id} isBot={message.author.bot} />,
        { noop: true })
});
