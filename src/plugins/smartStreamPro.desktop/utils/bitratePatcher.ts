/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Settings } from "@api/Settings";
import { Logger } from "@utils/Logger";
import { MediaEngineConnection } from "@vencord/discord-types";
import { FluxDispatcher, MediaEngineStore, UserStore } from "@webpack/common";

const logger = new Logger("SmartStreamPro:Bitrate");

export type NitroMode = "nitro" | "fakenitro" | "standard";

export interface NitroStatus {
    hasRealNitro: boolean;
    isFakeNitroEnabled: boolean;
    mode: NitroMode;
    badgeLabel: string;
    tooltip: string;
}

type BitrateListener = (mbps: number) => void;
const listeners = new Set<BitrateListener>();
const originalGetGoliveQualityMap = new Map<any, (...args: any[]) => any>();

let activeBitrateMbps = 20;
let lockBitrateEnabled = true;
let isEnforcing = false;
let pluginActive = false;

export function setBitratePatcherActive(active: boolean): void {
    pluginActive = active;
    if (!active) {
        restoreAllQualityManagers();
    }
}

export function restoreAllQualityManagers(): void {
    for (const [vqm, origFn] of originalGetGoliveQualityMap.entries()) {
        try {
            if (vqm) {
                vqm.getGoliveQuality = origFn;
            }
        } catch {
            // Ignore stale objects
        }
    }
    originalGetGoliveQualityMap.clear();
}

export function subscribeBitrateChange(listener: BitrateListener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function getTargetBitrateMbps(): number {
    return activeBitrateMbps;
}

export function getTargetBitrateBps(): number {
    return Math.round(clampBitrateMbps(activeBitrateMbps) * 1_000_000);
}

export function setLockBitrateEnabled(enabled: boolean): void {
    lockBitrateEnabled = enabled;
}

export function isLockBitrateEnabled(): boolean {
    return lockBitrateEnabled;
}

export function clampBitrateMbps(value: number): number {
    if (!Number.isFinite(value)) return 20;
    return Math.min(100, Math.max(1, Math.round(value * 10) / 10));
}

/**
 * Detects real Discord Nitro subscription status and Vencord FakeNitro plugin state.
 */
export function detectNitroStatus(): NitroStatus {
    const user = UserStore.getCurrentUser();
    const hasRealNitro = (user?.premiumType ?? 0) > 0;
    const isFakeNitroPluginOn = Boolean((globalThis as any).Vencord?.Plugins?.isPluginEnabled?.("FakeNitro"));
    const fakeNitroStreamBypass = Settings.plugins?.FakeNitro?.enableStreamQualityBypass ?? true;
    const isFakeNitroEnabled = isFakeNitroPluginOn && fakeNitroStreamBypass;

    if (hasRealNitro && !isFakeNitroEnabled) {
        return {
            hasRealNitro,
            isFakeNitroEnabled,
            mode: "nitro",
            badgeLabel: "Nitro Active",
            tooltip: "Active Discord Nitro subscription detected. 1080p 60fps and Source quality are supported."
        };
    }

    if (isFakeNitroEnabled) {
        return {
            hasRealNitro,
            isFakeNitroEnabled,
            mode: "fakenitro",
            badgeLabel: "FakeNitro Compatible",
            tooltip: "Cooperating with FakeNitro stream quality bypass without resetting your custom bitrate."
        };
    }

    return {
        hasRealNitro: false,
        isFakeNitroEnabled: false,
        mode: "standard",
        badgeLabel: "Standard Mode",
        tooltip: "Neither Nitro nor FakeNitro is active. Custom bitrate locking still applies."
    };
}

/**
 * Applies locked min/max bitrate and low-latency degradation preference to a WebRTC connection.
 */
export function applyBitrateToConnection(
    conn: MediaEngineConnection | any,
    bitrateBps = getTargetBitrateBps(),
    lock = lockBitrateEnabled,
    triggerUpdate = true
): void {
    if (!conn || isEnforcing || !pluginActive) return;

    isEnforcing = true;
    try {
        const vqm = conn.videoQualityManager;
        if (vqm) {
            if (!originalGetGoliveQualityMap.has(vqm) && typeof vqm.getGoliveQuality === "function") {
                const origGetGoliveQuality = vqm.getGoliveQuality.bind(vqm);
                originalGetGoliveQualityMap.set(vqm, origGetGoliveQuality);
                vqm.getGoliveQuality = (...args: any[]) => {
                    const res = origGetGoliveQuality(...args);
                    if (!pluginActive) return res;
                    const targetBps = getTargetBitrateBps();
                    if (res && typeof res === "object") {
                        res.bitrateMax = targetBps;
                        res.bitrateTarget = targetBps;
                        // Keep bitrateMin low so WebRTC/SFU REMB never overflows the bitrate limiter or causes NACK spikes
                        res.bitrateMin = Math.min(res.bitrateMin ?? 1_500_000, 2_500_000);
                    }
                    return res;
                };
            }

            if (typeof vqm.setGoliveQuality === "function") {
                const currentQuality = vqm.goliveMaxQuality ?? {};
                vqm.setGoliveQuality({
                    ...currentQuality,
                    bitrateMin: Math.min(bitrateBps, 2_500_000),
                    bitrateMax: bitrateBps,
                    bitrateTarget: bitrateBps
                });
            }
        }

        if (Array.isArray(conn.videoStreamParameters)) {
            for (const param of conn.videoStreamParameters) {
                if (!param) continue;
                param.maxBitrate = bitrateBps;
                param.minBitrate = Math.min(bitrateBps, 2_500_000);
            }
        }

        if (triggerUpdate) {
            const transportOpts = {
                encodingVideoMinBitrate: Math.min(bitrateBps, 2_500_000),
                encodingVideoMaxBitrate: bitrateBps,
                encodingVideoBitrate: bitrateBps,
                callBitrateMin: Math.min(bitrateBps, 2_500_000),
                callBitrateMax: bitrateBps
            };
            conn.setTransportOptions?.(transportOpts);
            conn.conn?.setTransportOptions?.(transportOpts);
        }

        if (triggerUpdate && typeof conn.updateVideoQuality === "function") {
            conn.updateVideoQuality();
        }

        // Direct RTCRtpSender encoding parameter lock for WebRTC connections
        const pc: RTCPeerConnection | undefined = conn.pc ?? conn.peerConnection;
        if (pc && typeof pc.getSenders === "function") {
            for (const sender of pc.getSenders()) {
                if (sender.track?.kind !== "video") continue;
                const params = sender.getParameters();
                if (!params.encodings?.length) continue;

                params.degradationPreference = "maintain-framerate";
                for (const encoding of params.encodings) {
                    encoding.maxBitrate = bitrateBps;
                    (encoding as any).minBitrate = Math.min(bitrateBps, 2_500_000);
                    encoding.maxFramerate = Math.max(encoding.maxFramerate ?? 60, 60);
                    encoding.networkPriority = "high";
                }

                sender.setParameters(params).catch(err => {
                    logger.debug("RTCRtpSender.setParameters skipped:", err);
                });
            }
        }
    } catch (err) {
        logger.warn("Error updating connection bitrate:", err);
    } finally {
        isEnforcing = false;
    }
}

/**
 * Updates target bitrate (in Mbps), notifies UI subscribers, and pushes live changes
 * to any active Discord stream WebRTC connection without restarting the stream.
 */
export function setTargetBitrateMbps(mbps: number, applyImmediately = true): number {
    const clamped = clampBitrateMbps(mbps);
    activeBitrateMbps = clamped;

    for (const listener of listeners) {
        try {
            listener(clamped);
        } catch {
            // Ignore listener errors
        }
    }

    if (applyImmediately) {
        applyLiveBitrate(clamped);
    }

    return clamped;
}

/**
 * Pushes the configured bitrate to all active stream MediaEngine connections.
 */
export function applyLiveBitrate(mbps = activeBitrateMbps): void {
    const bitrateBps = Math.round(clampBitrateMbps(mbps) * 1_000_000);
    const engine = MediaEngineStore?.getMediaEngine?.();
    if (!engine || typeof engine.eachConnection !== "function") return;

    engine.eachConnection(conn => {
        if ((conn as any).streamUserId && (conn as any).streamUserId !== (conn as any).userId) return;
        applyBitrateToConnection(conn, bitrateBps, lockBitrateEnabled);
    }, "stream");
}

/**
 * Applies resolution and FPS into Discord's streaming settings store.
 */
export function applyStreamQualityPreset(resolution: number, frameRate: number, soundshareEnabled?: boolean): void {
    FluxDispatcher.dispatch({
        type: "STREAM_UPDATE_SETTINGS",
        preset: 3, // PRESET_CUSTOM
        resolution,
        frameRate,
        ...(typeof soundshareEnabled === "boolean" ? { soundshareEnabled } : {})
    });
}
