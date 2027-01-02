/*
 * Vencord, a Discord client mod
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// hodogcat
import { definePluginSettings } from "@api/Settings";

export const panelNames = {
    chat: "채팅",
    forum: "포럼 배경",
    forumCard: "포럼 게시글 카드",
    header: "상단 바",
    friends: "친구 화면",
    friendCard: "친구 목록 항목",
    dmList: "DM 목록",
    profile: "오른쪽 프로필",
    notes: "프로필 메모",
    sidebar: "채널 목록",
    members: "멤버 목록",
    servers: "서버 목록",
    input: "메시지 입력창",
    settings: "설정창",
    cards: "플러그인 카드",
    popup: "팝업·메뉴"
} as const;

export const textNames = {
    message: "메시지 본문",
    heading: "제목·강조 글자",
    secondary: "보조 글자",
    timestamp: "시간 표시",
    channel: "읽은 채널",
    unread: "안 읽은 채널",
    muted: "음소거 채널",
    username: "사용자 이름",
    link: "링크",
    mention: "멘션",
    input: "입력 글자",
    placeholder: "입력 안내 글자",
    code: "코드 글자",
    friendName: "친구 이름",
    dmName: "DM 목록 이름",
    profileName: "프로필 이름"
} as const;

export type TextPart = keyof typeof textNames;
export const defaultText: Record<TextPart, string> = {
    message: "#e5edf7", heading: "#f4f8ff", secondary: "#aebed0",
    timestamp: "#9baec4", channel: "#b9c8d9", unread: "#f4f8ff",
    muted: "#8291a3", username: "#dceaff", link: "#8fc6ff",
    mention: "#b8bdff", input: "#e5edf7", placeholder: "#92a6bd", code: "#c5dcff",
    friendName: "#dceaff", dmName: "#dceaff", profileName: "#f4f8ff"
};

export type Panel = keyof typeof panelNames;
export type Tint = { color: string; opacity: number; };
export interface VideoConfig {
    source: "default" | "file" | "url";
    url: string;
    fileVersion: number;
    dim: number;
    blur: number;
    panels: Record<Panel, Tint>;
    text: Record<TextPart, string>;
    keepRoleColors: boolean;
    lowPower: boolean;
    pauseUnfocused: boolean;
    customCss: string;
}

export const defaults: VideoConfig = {
    source: "default",
    url: "",
    fileVersion: 0,
    dim: 17,
    blur: 0,
    lowPower: true,
    pauseUnfocused: true,
    keepRoleColors: true,
    text: defaultText,
    panels: {
        chat: { color: "#081220", opacity: 30 },
        forum: { color: "#081220", opacity: 24 },
        forumCard: { color: "#132234", opacity: 42 },
        header: { color: "#0a172b", opacity: 35 },
        friends: { color: "#081220", opacity: 28 },
        friendCard: { color: "#132234", opacity: 24 },
        dmList: { color: "#0a172b", opacity: 32 },
        profile: { color: "#0a172b", opacity: 40 },
        notes: { color: "#0f1f36", opacity: 42 },
        sidebar: { color: "#0a172b", opacity: 38 },
        members: { color: "#0a172b", opacity: 38 },
        servers: { color: "#0f1f36", opacity: 48 },
        input: { color: "#0f1f36", opacity: 48 },
        settings: { color: "#081220", opacity: 34 },
        cards: { color: "#132234", opacity: 72 },
        popup: { color: "#0e1c2e", opacity: 92 }
    },
    customCss: ""
};

export const settings = definePluginSettings({}).withPrivateSettings<{ config: VideoConfig; }>();

export function getConfig(): VideoConfig {
    return normalizeConfig(settings.store.config);
}

export function normalizeConfig(saved?: Partial<VideoConfig>): VideoConfig {
    return {
        ...defaults, ...saved,
        panels: { ...defaults.panels, ...saved?.panels },
        text: { ...defaultText, ...saved?.text }
    };
}

function rgba(tint: Tint): string {
    const color = /^#[\da-f]{6}$/i.test(tint.color) ? tint.color.slice(1) : "101c30";
    const rgb = [0, 2, 4].map(i => parseInt(color.slice(i, i + 2), 16));
    return `rgba(${rgb.join(", ")}, ${Math.max(0, Math.min(100, tint.opacity)) / 100})`;
}

export function cssVariables(config: VideoConfig): string {
    const panels = (Object.keys(panelNames) as Panel[])
        .map(key => `--aokumo-${key}: ${rgba(config.panels[key])};`).join("\n");
    const text = (Object.keys(textNames) as TextPart[])
        .map(key => `--aokumo-text-${key}: ${/^#[\da-f]{6}$/i.test(config.text[key]) ? config.text[key] : defaultText[key]};`).join("\n");
    return `html body {
        ${panels}
        ${text}
        --aokumo-dim: ${Math.max(0, Math.min(90, config.dim)) / 100};
        --aokumo-blur: ${Math.max(0, Math.min(16, config.blur))}px;
        --aokumo-filter: ${config.lowPower || !config.blur ? "none" : `blur(${Math.max(0, Math.min(16, config.blur))}px)`};
    }
    ${config.keepRoleColors ? "" : 'html body #app-mount [class*="username_"], html body #app-mount [class*="memberName_"] { color: var(--aokumo-text-username) !important; }'}
    ${config.customCss || ""}`;
}
