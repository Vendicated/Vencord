/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import {
    clampBitrateMbps,
    detectNitroStatus,
    getTargetBitrateMbps,
    setTargetBitrateMbps,
    subscribeBitrateChange
} from "@plugins/smartStreamPro.desktop/utils/bitratePatcher";
import { startTelemetryObserver, TelemetrySnapshot } from "@plugins/smartStreamPro.desktop/utils/telemetry";
import { React, Tooltip, useEffect, useState } from "@webpack/common";

const PRESET_MBPS = [8, 15, 25, 40, 50] as const;

export interface BitrateControlPanelProps {
    context?: "modal" | "popout";
}

export function BitrateControlPanel({ context = "modal" }: BitrateControlPanelProps) {
    const [mbps, setMbps] = useState<number>(() => getTargetBitrateMbps());
    const [inputText, setInputText] = useState<string>(() => String(getTargetBitrateMbps()));
    const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);

    const nitro = detectNitroStatus();

    useEffect(() => {
        const unsub = subscribeBitrateChange(next => {
            setMbps(next);
            setInputText(String(next));
        });
        return unsub;
    }, []);

    useEffect(() => {
        const stopObserver = startTelemetryObserver(snapshot => {
            setTelemetry(snapshot);
        }, 1800);

        return stopObserver;
    }, []);

    const commitBitrate = (rawValue: number) => {
        const clamped = clampBitrateMbps(rawValue);
        setTargetBitrateMbps(clamped, true);
        const pluginStore = (Vencord.Settings.plugins as any).SmartStreamPro;
        if (pluginStore) {
            pluginStore.targetBitrateMbps = clamped;
        }
    };

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = e.target.value;
        setInputText(val);
        const parsed = parseFloat(val);
        if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 100) {
            commitBitrate(parsed);
        }
    };

    const handleInputBlur = () => {
        const parsed = parseFloat(inputText);
        if (!Number.isFinite(parsed)) {
            setInputText(String(mbps));
            return;
        }
        const clamped = clampBitrateMbps(parsed);
        setInputText(String(clamped));
        commitBitrate(clamped);
    };

    const nitroBadgeClass =
        nitro.mode === "nitro"
            ? "ssp-badge ssp-badge-nitro"
            : nitro.mode === "fakenitro"
                ? "ssp-badge ssp-badge-fakenitro"
                : "ssp-badge ssp-badge-standard";

    return (
        <div
            className={`ssp-panel ${context === "popout" ? "ssp-panel-compact" : ""}`}
            onClick={e => e.stopPropagation()}
        >
            <div className="ssp-header">
                <span className="ssp-title">Manual Bitrate Control</span>
                <div className="ssp-badges">
                    <Tooltip text={nitro.tooltip}>
                        {props => (
                            <span {...props} className={nitroBadgeClass}>
                                {nitro.badgeLabel}
                            </span>
                        )}
                    </Tooltip>
                    {telemetry?.encoderName && (
                        <Tooltip text="Active WebRTC video encoder">
                            {props => (
                                <span {...props} className="ssp-badge ssp-badge-hw">
                                    {telemetry.encoderName}
                                </span>
                            )}
                        </Tooltip>
                    )}
                </div>
            </div>

            <div className="ssp-input-row">
                <div className="ssp-input-wrap">
                    <input
                        type="number"
                        min={1}
                        max={100}
                        step={1}
                        value={inputText}
                        onChange={handleInputChange}
                        onBlur={handleInputBlur}
                        aria-label="Target Bitrate (Mbps)"
                        className="ssp-number-input"
                    />
                    <span className="ssp-unit">Mbps ({Math.round(mbps * 1000)} kbps)</span>
                </div>
            </div>

            <div className="ssp-presets">
                {PRESET_MBPS.map(preset => (
                    <button
                        key={preset}
                        type="button"
                        className={`ssp-preset-btn ${mbps === preset ? "ssp-preset-btn-active" : ""}`}
                        onClick={() => commitBitrate(preset)}
                    >
                        {preset} Mbps
                    </button>
                ))}
            </div>

            {telemetry && (
                <div className="ssp-telemetry-strip">
                    <span>Display: {telemetry.screenWidth}x{telemetry.screenHeight}</span>
                    <span>• CPU: {telemetry.cpuThreads} Threads</span>
                    {telemetry.availableUplinkMbps !== null && (
                        <span>• Uplink: {telemetry.availableUplinkMbps} Mbps</span>
                    )}
                    {telemetry.rttMs !== null && (
                        <span>• Ping: {telemetry.rttMs} ms</span>
                    )}
                    {telemetry.packetLossPercent !== null && (
                        <span>• Loss: {telemetry.packetLossPercent}%</span>
                    )}
                    {telemetry.fps !== null && (
                        <span>• Live: {telemetry.fps} FPS</span>
                    )}
                </div>
            )}
        </div>
    );
}
