/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "@utils/Logger";
import { PluginNative } from "@utils/types";
import { findByCode, findByProps, findStoreLazy } from "@webpack";
import {
    ApplicationStreamingStore,
    ChannelStore,
    FluxDispatcher,
    MediaEngineStore,
    SelectedChannelStore,
    showToast
} from "@webpack/common";

import { applyLiveBitrate, applyStreamQualityPreset, detectNitroStatus } from "./bitratePatcher";

const logger = new Logger("SmartStreamPro:StreamController");

function getNativeHelper(): PluginNative<typeof import("../native")> | null {
    return (VencordNative?.pluginHelpers as any)?.SmartStreamPro ?? null;
}

const ApplicationStreamingSettingsStore = findStoreLazy("ApplicationStreamingSettingsStore");

let cachedStartStreamFn: ((guildId: string | null, channelId: string, options: Record<string, any>) => any) | null | undefined;
let cachedStopStreamFn: ((streamKey: string) => any) | null | undefined;

function getStartStreamFn(): ((guildId: string | null, channelId: string, options: Record<string, any>) => any) | null {
    if (cachedStartStreamFn !== undefined) return cachedStartStreamFn;
    try {
        const mod = findByProps("startStream") ?? findByCode('type:"STREAM_START"');
        if (typeof mod === "function") cachedStartStreamFn = mod;
        else if (typeof mod?.startStream === "function") cachedStartStreamFn = mod.startStream.bind(mod);
        else cachedStartStreamFn = null;
    } catch {
        cachedStartStreamFn = null;
    }
    return cachedStartStreamFn ?? null;
}

function getStopStreamFn(): ((streamKey: string) => any) | null {
    if (cachedStopStreamFn !== undefined) return cachedStopStreamFn;
    try {
        const mod = findByProps("stopStream") ?? findByCode('type:"STREAM_STOP"');
        if (typeof mod === "function") cachedStopStreamFn = mod;
        else if (typeof mod?.stopStream === "function") cachedStopStreamFn = mod.stopStream.bind(mod);
        else cachedStopStreamFn = null;
    } catch {
        cachedStopStreamFn = null;
    }
    return cachedStopStreamFn ?? null;
}

export interface MonitorSource {
    id: string;
    name: string;
    index: number;
    resolution: string;
    thumbnailDataUrl: string | null;
}

export interface HotkeyConfig {
    shortcut: string;
    monitorId: string;
    includeSystemAudio: boolean;
}

const HOTKEY_BIND_ID = 94821;
const HOTKEY_BIND_ID_ALT = 94822;
let lastTriggerTime = 0;
let currentGetConfig: (() => HotkeyConfig) | null = null;

// Windows Virtual-Key codes used by Discord's native discord_utils.inputEventRegister
// Note: Windows WH_KEYBOARD_LL emits left/right specific modifier VKs (0xA0..0xA5).
const KEY_NAME_TO_VK: Record<string, number> = {
    CTRL: 0xA2,
    CONTROL: 0xA2,
    RCTRL: 0xA3,
    ALT: 0xA4,
    RALT: 0xA5,
    SHIFT: 0xA0,
    RSHIFT: 0xA1,
    META: 0x5B,
    SUPER: 0x5B,
    SPACE: 0x20,
    ENTER: 0x0D,
    RETURN: 0x0D,
    TAB: 0x09,
    ESCAPE: 0x1B,
    ESC: 0x1B,
    BACKSPACE: 0x08,
    DELETE: 0x2E,
    INSERT: 0x2D,
    HOME: 0x24,
    END: 0x23,
    PAGEUP: 0x21,
    PAGEDOWN: 0x22,
    UP: 0x26,
    DOWN: 0x28,
    LEFT: 0x25,
    RIGHT: 0x27,
    CAPSLOCK: 0x14,
    PRINTSCREEN: 0x2C,
    PAUSE: 0x13,
    NUMPAD0: 0x60,
    NUMPAD1: 0x61,
    NUMPAD2: 0x62,
    NUMPAD3: 0x63,
    NUMPAD4: 0x64,
    NUMPAD5: 0x65,
    NUMPAD6: 0x66,
    NUMPAD7: 0x67,
    NUMPAD8: 0x68,
    NUMPAD9: 0x69,
    MULTIPLY: 0x6A,
    ADD: 0x6B,
    SUBTRACT: 0x6D,
    DECIMAL: 0x6E,
    DIVIDE: 0x6F,
    "`": 0xC0,
    "-": 0xBD,
    "=": 0xBB,
    "[": 0xDB,
    "]": 0xDD,
    "\\": 0xDC,
    ";": 0xBA,
    "'": 0xDE,
    ",": 0xBC,
    ".": 0xBE,
    "/": 0xBF
};

for (let i = 1; i <= 24; i++) {
    KEY_NAME_TO_VK[`F${i}`] = 0x70 + (i - 1);
}
for (let c = 65; c <= 90; c++) {
    KEY_NAME_TO_VK[String.fromCharCode(c)] = c;
}
for (let d = 0; d <= 9; d++) {
    KEY_NAME_TO_VK[String(d)] = 0x30 + d;
}

function parseShortcutToDiscordCombos(shortcut: string): [number, number][][] {
    const parts = shortcut.split("+").map(p => p.trim().toUpperCase()).filter(Boolean);
    if (!parts.length) return [];

    const primary: [number, number][] = [];
    const rightModVariant: [number, number][] = [];
    let hasModifier = false;

    for (const part of parts) {
        const vk = KEY_NAME_TO_VK[part];
        if (!vk) return [];
        primary.push([0, vk]);

        if (part === "CTRL" || part === "CONTROL") {
            rightModVariant.push([0, 0xA3]);
            hasModifier = true;
        } else if (part === "ALT") {
            rightModVariant.push([0, 0xA5]);
            hasModifier = true;
        } else if (part === "SHIFT") {
            rightModVariant.push([0, 0xA1]);
            hasModifier = true;
        } else {
            rightModVariant.push([0, vk]);
        }
    }

    return hasModifier ? [primary, rightModVariant] : [primary];
}

function toElectronAccelerator(shortcut: string): string {
    return shortcut
        .split("+")
        .map(p => p.trim())
        .filter(Boolean)
        .map(p => (p.toUpperCase() === "CTRL" ? "CommandOrControl" : p))
        .join("+");
}

function notifyToast(text: string, variant: "success" | "critical" | "default" = "success"): void {
    showToast({ text, variant });
}

/**
 * Enumerates all connected monitors via DiscordNative desktopCapture.
 */
export async function getAvailableMonitors(): Promise<MonitorSource[]> {
    const desktopCapture = (globalThis as any).DiscordNative?.desktopCapture;
    if (!desktopCapture?.getDesktopCaptureSources) {
        return [];
    }

    try {
        const sources: any[] = await desktopCapture.getDesktopCaptureSources({
            types: ["screen"],
            thumbnailSize: { width: 320, height: 180 }
        });

        const fallbackRes = `${window.screen?.width ?? 1920}x${window.screen?.height ?? 1080}`;

        return sources.map((src, idx) => {
            const thumbUrl = typeof src.thumbnail?.toDataURL === "function"
                ? src.thumbnail.toDataURL()
                : (typeof src.thumbnail === "string" ? src.thumbnail : null);

            const resMatch = typeof src.name === "string" ? src.name.match(/(\d{3,4})\s*[x×]\s*(\d{3,4})/i) : null;
            const resolution = resMatch
                ? `${resMatch[1]}x${resMatch[2]}`
                : (idx === 0 ? fallbackRes : "Fullscreen");

            return {
                id: src.id,
                name: src.name || `Display ${idx + 1}`,
                index: idx + 1,
                resolution,
                thumbnailDataUrl: thumbUrl
            };
        });
    } catch (err) {
        logger.error("Failed to enumerate monitors:", err);
        return [];
    }
}

/**
 * Instantly starts or stops a fullscreen monitor stream without opening the Go Live picker.
 */
export async function toggleFullscreenStream(config: HotkeyConfig): Promise<void> {
    const now = Date.now();
    if (now - lastTriggerTime < 350) return;
    lastTriggerTime = now;

    const activeStream = ApplicationStreamingStore?.getCurrentUserActiveStream?.();
    if (activeStream) {
        const streamKey = (activeStream as any).streamKey
            ?? `${activeStream.streamType}:${activeStream.guildId ? `${activeStream.guildId}:` : ""}${activeStream.channelId}:${activeStream.ownerId}`;
        try {
            const stopFn = getStopStreamFn();
            if (stopFn) {
                stopFn(streamKey);
            } else {
                FluxDispatcher.dispatch({
                    type: "STREAM_STOP",
                    streamKey
                });
            }
            notifyToast("Fullscreen stream stopped.", "default");
        } catch (err: any) {
            logger.error("Failed to stop stream:", err);
            notifyToast(`Failed to stop stream: ${err?.message ?? "Unknown error"}`, "critical");
        }
        return;
    }

    const voiceChannelId = SelectedChannelStore?.getVoiceChannelId?.();
    if (!voiceChannelId) {
        notifyToast("Join a voice channel before starting a stream.", "critical");
        return;
    }

    const channel = ChannelStore?.getChannel?.(voiceChannelId);
    const guildId = channel?.guild_id ?? null;

    const monitors = await getAvailableMonitors();
    if (!monitors.length) {
        notifyToast("No capturable monitors found.", "critical");
        return;
    }

    const selectedMonitor = monitors.find(m => m.id === config.monitorId) ?? monitors[0];
    const nitro = detectNitroStatus();
    const currentSettings = ApplicationStreamingSettingsStore?.getState?.();

    let targetRes = currentSettings?.resolution ?? 1080;
    let targetFps = currentSettings?.fps ?? 60;

    if (nitro.hasRealNitro || nitro.isFakeNitroEnabled) {
        if (targetRes < 1080 && targetRes !== 0) targetRes = 1080;
        if (targetFps < 60) targetFps = 60;
    }

    applyStreamQualityPreset(targetRes, targetFps, config.includeSystemAudio);

    try {
        const startFn = getStartStreamFn();
        if (startFn) {
            startFn(guildId, voiceChannelId, {
                pid: null,
                sourceId: selectedMonitor.id,
                sourceName: selectedMonitor.name,
                previewDisabled: false,
                sound: config.includeSystemAudio,
                analyticsLocations: []
            });
        } else {
            FluxDispatcher.dispatch({
                type: "STREAM_START",
                guildId,
                channelId: voiceChannelId,
                pid: null,
                sourceId: selectedMonitor.id,
                sourceName: selectedMonitor.name,
                sound: config.includeSystemAudio,
                analyticsLocations: []
            });

            const engine = MediaEngineStore?.getMediaEngine?.();
            engine?.setGoLiveSource?.({
                desktopDescription: {
                    id: selectedMonitor.id,
                    soundshareId: config.includeSystemAudio ? 1 : null,
                    useVideoHook: true,
                    useGraphicsCapture: true
                },
                quality: {
                    resolution: targetRes,
                    frameRate: targetFps
                }
            } as any);
        }

        window.setTimeout(() => applyLiveBitrate(), 250);
        window.setTimeout(() => applyLiveBitrate(), 1000);

        notifyToast(`Fullscreen stream started: ${selectedMonitor.name}`, "success");
    } catch (err: any) {
        logger.error("Failed to start fullscreen stream:", err);
        notifyToast(`Failed to start stream: ${err?.message ?? "Please check your voice connection."}`, "critical");
    }
}

/**
 * Registers the global hotkey using Discord's native `discord_utils.inputEventRegister`
 * with Electron `globalShortcut` fallback.
 */
export async function registerGlobalHotkey(shortcut: string, getConfig: () => HotkeyConfig): Promise<void> {
    await unregisterGlobalHotkey();
    if (!shortcut) return;

    currentGetConfig = getConfig;
    const trigger = () => {
        if (currentGetConfig) {
            void toggleFullscreenStream(currentGetConfig());
        }
    };

    (window as any).__smartStreamProToggle = trigger;

    let nativeRegistered = false;
    try {
        const discordUtils = (globalThis as any).DiscordNative?.nativeModules?.requireModule?.("discord_utils");
        const combos = parseShortcutToDiscordCombos(shortcut);
        if (discordUtils?.inputEventRegister && combos.length > 0) {
            discordUtils.inputEventRegister(
                HOTKEY_BIND_ID,
                combos[0],
                trigger,
                {
                    focused: true,
                    blurred: true,
                    keydown: true,
                    keyup: false
                }
            );
            if (combos[1]) {
                discordUtils.inputEventRegister(
                    HOTKEY_BIND_ID_ALT,
                    combos[1],
                    trigger,
                    {
                        focused: true,
                        blurred: true,
                        keydown: true,
                        keyup: false
                    }
                );
            }
            nativeRegistered = true;
            logger.info(`Registered global hotkey via discord_utils: ${shortcut}`);
        }
    } catch (err) {
        logger.warn("discord_utils hotkey registration failed, falling back to Electron:", err);
    }

    if (!nativeRegistered) {
        const native = getNativeHelper();
        if (native?.registerFallbackShortcut) {
            const ok = await native.registerFallbackShortcut(toElectronAccelerator(shortcut)).catch(() => false);
            if (ok) {
                logger.info(`Registered global hotkey via Electron globalShortcut: ${shortcut}`);
            } else {
                logger.warn(`Failed to register global hotkey: ${shortcut}`);
            }
        }
    }
}

/**
 * Unregisters all global keybind hooks and window callbacks.
 */
export async function unregisterGlobalHotkey(): Promise<void> {
    currentGetConfig = null;
    delete (window as any).__smartStreamProToggle;

    try {
        const discordUtils = (globalThis as any).DiscordNative?.nativeModules?.requireModule?.("discord_utils");
        discordUtils?.inputEventUnregister?.(HOTKEY_BIND_ID);
        discordUtils?.inputEventUnregister?.(HOTKEY_BIND_ID_ALT);
    } catch {
        // Ignore if not registered
    }

    try {
        const native = getNativeHelper();
        await native?.unregisterFallbackShortcut?.();
    } catch {
        // Ignore
    }
}
