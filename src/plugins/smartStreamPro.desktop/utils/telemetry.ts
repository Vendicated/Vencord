/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { MediaEngineStore } from "@webpack/common";

export type TelemetryStatus = "optimal" | "unstable" | "limited";

export interface TelemetrySnapshot {
    isLive: boolean;
    screenWidth: number;
    screenHeight: number;
    cpuThreads: number;
    encoderName: string | null;
    isHardwareEncoder: boolean;
    availableUplinkMbps: number | null;
    rttMs: number | null;
    packetLossPercent: number | null;
    fps: number | null;
    droppedFrames: number | null;
    encodeTimeMs: number | null;
}

interface NetworkConnectionLike {
    downlink?: number;
    rtt?: number;
    effectiveType?: string;
}

function detectHardwareEncoderLabel(impl?: string | null): { label: string | null; isHw: boolean; } {
    if (!impl) return { label: null, isHw: false };
    const lower = impl.toLowerCase();
    if (lower.includes("nvenc") || lower.includes("nvidia")) return { label: "NVENC", isHw: true };
    if (lower.includes("amf") || lower.includes("amd")) return { label: "AMF", isHw: true };
    if (lower.includes("qsv") || lower.includes("intel")) return { label: "QSV", isHw: true };
    if (lower.includes("mediafoundation") || lower.includes("videotoolbox")) return { label: "Hardware", isHw: true };
    return { label: impl.split(" ")[0], isHw: false };
}

async function collectWebRtcStats(): Promise<{
    isLive: boolean;
    encoderName: string | null;
    isHardwareEncoder: boolean;
    availableUplinkMbps: number | null;
    rttMs: number | null;
    packetLossPercent: number | null;
    fps: number | null;
    droppedFrames: number | null;
    encodeTimeMs: number | null;
}> {
    const empty = {
        isLive: false,
        encoderName: null,
        isHardwareEncoder: false,
        availableUplinkMbps: null,
        rttMs: null,
        packetLossPercent: null,
        fps: null,
        droppedFrames: null,
        encodeTimeMs: null
    };

    try {
        const engine = MediaEngineStore?.getMediaEngine?.();
        if (!engine || typeof engine.eachConnection !== "function") return empty;

        let streamConn: any = null;
        engine.eachConnection(conn => {
            if (!streamConn && (!(conn as any).streamUserId || (conn as any).streamUserId === (conn as any).userId)) {
                streamConn = conn;
            }
        }, "stream");

        if (!streamConn) return empty;

        let encoderName: string | null = null;
        let isHardwareEncoder = false;
        let availableUplinkMbps: number | null = null;
        let rttMs: number | null = null;
        let packetLossPercent: number | null = null;
        let fps: number | null = null;
        let droppedFrames: number | null = null;
        let encodeTimeMs: number | null = null;

        if (typeof streamConn.getStats === "function") {
            const stats: any = await streamConn.getStats().catch(() => null);
            if (stats) {
                const videoOutbound = Array.isArray(stats.rtp?.outbound)
                    ? stats.rtp.outbound.find((s: any) => s.type === "video")
                    : null;

                if (videoOutbound) {
                    const hw = detectHardwareEncoderLabel(videoOutbound.encoderImplementationName ?? videoOutbound.encoderImplementation);
                    encoderName = hw.label;
                    isHardwareEncoder = hw.isHw;
                    if (typeof videoOutbound.framesEncoded === "number" && typeof videoOutbound.frameRateSent === "number") {
                        fps = Math.round(videoOutbound.frameRateSent);
                    }
                    if (typeof videoOutbound.avgEncodeTime === "number") {
                        encodeTimeMs = Math.round(videoOutbound.avgEncodeTime * 10) / 10;
                    }
                    if (typeof videoOutbound.framesDropped === "number") {
                        droppedFrames = videoOutbound.framesDropped;
                    }
                    if (typeof videoOutbound.packetsLost === "number" && typeof videoOutbound.packetsSent === "number" && videoOutbound.packetsSent > 0) {
                        packetLossPercent = Math.round((videoOutbound.packetsLost / (videoOutbound.packetsSent + videoOutbound.packetsLost)) * 1000) / 10;
                    }
                }

                if (typeof stats.transport?.availableOutgoingBitrate === "number") {
                    availableUplinkMbps = Math.round((stats.transport.availableOutgoingBitrate / 1_000_000) * 10) / 10;
                }
                if (typeof stats.transport?.ping === "number") {
                    rttMs = Math.round(stats.transport.ping);
                }
            }
        }

        const pc: RTCPeerConnection | undefined = streamConn.pc ?? streamConn.peerConnection;
        if (pc && typeof pc.getStats === "function") {
            const report = await pc.getStats().catch(() => null);
            if (report) {
                report.forEach((stat: any) => {
                    if (stat.type === "outbound-rtp" && stat.kind === "video") {
                        if (!encoderName && stat.encoderImplementation) {
                            const hw = detectHardwareEncoderLabel(stat.encoderImplementation);
                            encoderName = hw.label;
                            isHardwareEncoder = hw.isHw;
                        }
                        if (fps == null && typeof stat.framesPerSecond === "number") {
                            fps = Math.round(stat.framesPerSecond);
                        }
                        if (encodeTimeMs == null && typeof stat.totalEncodeTime === "number" && typeof stat.framesEncoded === "number" && stat.framesEncoded > 0) {
                            encodeTimeMs = Math.round((stat.totalEncodeTime / stat.framesEncoded) * 1000 * 10) / 10;
                        }
                    } else if (stat.type === "candidate-pair" && stat.state === "succeeded") {
                        if (availableUplinkMbps == null && typeof stat.availableOutgoingBitrate === "number") {
                            availableUplinkMbps = Math.round((stat.availableOutgoingBitrate / 1_000_000) * 10) / 10;
                        }
                        if (rttMs == null && typeof stat.currentRoundTripTime === "number") {
                            rttMs = Math.round(stat.currentRoundTripTime * 1000);
                        }
                    } else if (stat.type === "remote-inbound-rtp" && stat.kind === "video") {
                        if (rttMs == null && typeof stat.roundTripTime === "number") {
                            rttMs = Math.round(stat.roundTripTime * 1000);
                        }
                        if (packetLossPercent == null && typeof stat.fractionLost === "number") {
                            packetLossPercent = Math.round(stat.fractionLost * 1000) / 10;
                        }
                    }
                });
            }
        }

        return {
            isLive: true,
            encoderName,
            isHardwareEncoder,
            availableUplinkMbps,
            rttMs,
            packetLossPercent,
            fps,
            droppedFrames,
            encodeTimeMs
        };
    } catch {
        return empty;
    }
}

export async function sampleTelemetry(): Promise<TelemetrySnapshot> {
    const scale = window.devicePixelRatio || 1;
    const rawW = window.screen?.width ?? 1920;
    const rawH = window.screen?.height ?? 1080;
    const screenWidth = Math.round(rawW * (rawW < 1920 && scale > 1 ? scale : 1));
    const screenHeight = Math.round(rawH * (rawH < 1080 && scale > 1 ? scale : 1));
    const cpuThreads = navigator.hardwareConcurrency ?? 8;

    const rtc = await collectWebRtcStats();
    const net = (navigator as Navigator & { connection?: NetworkConnectionLike; }).connection;

    const uplinkMbps = rtc.availableUplinkMbps ?? (typeof net?.downlink === "number" && net.downlink > 0 ? net.downlink : null);
    const rttMs = rtc.rttMs ?? (typeof net?.rtt === "number" && net.rtt > 0 ? net.rtt : null);

    return {
        isLive: rtc.isLive,
        screenWidth,
        screenHeight,
        cpuThreads,
        encoderName: rtc.encoderName,
        isHardwareEncoder: rtc.isHardwareEncoder,
        availableUplinkMbps: uplinkMbps,
        rttMs,
        packetLossPercent: rtc.packetLossPercent,
        fps: rtc.fps,
        droppedFrames: rtc.droppedFrames,
        encodeTimeMs: rtc.encodeTimeMs
    };
}

/**
 * Starts a lightweight 1.8s interval telemetry observer. Returns a cleanup function.
 */
export function startTelemetryObserver(onUpdate: (snapshot: TelemetrySnapshot) => void, intervalMs = 1800): () => void {
    let active = true;

    const tick = async () => {
        if (!active) return;
        const data = await sampleTelemetry();
        if (active) onUpdate(data);
    };

    void tick();
    const timer = window.setInterval(tick, intervalMs);

    return () => {
        active = false;
        window.clearInterval(timer);
    };
}
