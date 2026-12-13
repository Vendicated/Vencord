/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Settings } from "@api/Settings";
import { Button, Heading, Paragraph } from "@components/index";
import { getAvailableMonitors, MonitorSource, registerGlobalHotkey } from "@plugins/smartStreamPro.desktop/utils/streamController";
import { React, useEffect, useState } from "@webpack/common";

import { BitrateControlPanel } from "./BitrateControlPanel";

function getPluginStore(): Record<string, any> {
    return (Settings.plugins as any).SmartStreamPro ?? {};
}

function formatKeyEvent(e: KeyboardEvent): string | null {
    const ignored = new Set(["Control", "Shift", "Alt", "Meta"]);
    if (ignored.has(e.key)) return null;

    const parts: string[] = [];
    if (e.ctrlKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");

    let mainKey = e.key.toUpperCase();
    if (e.code?.startsWith("Key")) mainKey = e.code.slice(3);
    else if (e.code?.startsWith("Digit")) mainKey = e.code.slice(5);
    else if (mainKey === " ") mainKey = "Space";
    else if (mainKey === "ESCAPE") mainKey = "Escape";
    else if (mainKey.startsWith("ARROW")) mainKey = mainKey.replace("ARROW", "");

    parts.push(mainKey);
    return parts.join("+");
}

export function KeybindRecorder() {
    const store = getPluginStore();
    const [hotkey, setHotkey] = useState<string>(() => store.hotkey ?? "F8");
    const [recording, setRecording] = useState(false);

    useEffect(() => {
        if (!recording) return;

        const onKeyDown = (e: KeyboardEvent) => {
            e.preventDefault();
            e.stopPropagation();

            if (e.key === "Escape") {
                setRecording(false);
                return;
            }

            const formatted = formatKeyEvent(e);
            if (!formatted) return;

            store.hotkey = formatted;
            setHotkey(formatted);
            setRecording(false);
            void registerGlobalHotkey(formatted, () => ({
                shortcut: store.hotkey ?? "F8",
                monitorId: store.selectedMonitorId ?? "",
                includeSystemAudio: store.includeSystemAudio ?? true,
                unlock1080p60: store.unlock1080p60 ?? true
            }));
        };

        window.addEventListener("keydown", onKeyDown, true);
        return () => window.removeEventListener("keydown", onKeyDown, true);
    }, [recording]);

    return (
        <div className="ssp-setting-card">
            <div className="ssp-setting-row">
                <div>
                    <Heading tag="h5">Quick Fullscreen Stream Hotkey (Global)</Heading>
                    <Paragraph size="sm">
                        Starts or stops your pre-selected monitor stream with a single keybind even when Discord is unfocused or behind a fullscreen game.
                    </Paragraph>
                </div>
                <div className="ssp-hotkey-actions">
                    <Button
                        size="small"
                        variant={recording ? "dangerPrimary" : "primary"}
                        onClick={() => setRecording(r => !r)}
                    >
                        {recording ? "Press Key... (ESC to Cancel)" : `Hotkey: ${hotkey || "Unassigned"}`}
                    </Button>
                </div>
            </div>
        </div>
    );
}

export function MonitorSelector() {
    const store = getPluginStore();
    const [selectedMonitorId, setSelectedMonitorId] = useState<string>(() => store.selectedMonitorId ?? "");
    const [monitors, setMonitors] = useState<MonitorSource[]>([]);
    const [loading, setLoading] = useState(true);

    const loadMonitors = async () => {
        setLoading(true);
        const list = await getAvailableMonitors();
        setMonitors(list);
        if (!store.selectedMonitorId && list.length > 0) {
            store.selectedMonitorId = list[0].id;
            setSelectedMonitorId(list[0].id);
        }
        setLoading(false);
    };

    useEffect(() => {
        void loadMonitors();
    }, []);

    return (
        <div className="ssp-setting-card">
            <div className="ssp-setting-row" style={{ marginBottom: 10 }}>
                <div>
                    <Heading tag="h5">Pre-Selected Monitor</Heading>
                    <Paragraph size="sm">
                        Choose which display to share immediately when pressing the global hotkey.
                    </Paragraph>
                </div>
                <Button size="small" variant="secondary" onClick={() => void loadMonitors()}>
                    Refresh Displays
                </Button>
            </div>

            {loading ? (
                <Paragraph size="sm">Scanning monitors...</Paragraph>
            ) : monitors.length === 0 ? (
                <Paragraph size="sm">No capturable monitors found (Desktop client only).</Paragraph>
            ) : (
                <div className="ssp-monitor-grid">
                    {monitors.map(m => {
                        const isSelected = selectedMonitorId === m.id || (!selectedMonitorId && m.index === 1);
                        return (
                            <button
                                key={m.id}
                                type="button"
                                className={`ssp-monitor-card ${isSelected ? "ssp-monitor-selected" : ""}`}
                                onClick={() => {
                                    store.selectedMonitorId = m.id;
                                    setSelectedMonitorId(m.id);
                                }}
                            >
                                {m.thumbnailDataUrl ? (
                                    <img src={m.thumbnailDataUrl} alt={m.name} className="ssp-monitor-thumb" />
                                ) : (
                                    <div className="ssp-monitor-thumb ssp-monitor-placeholder">Display {m.index}</div>
                                )}
                                <div className="ssp-monitor-meta">
                                    <span className="ssp-monitor-name">{m.index}. {m.name}</span>
                                    <span className="ssp-monitor-res">{m.resolution}</span>
                                </div>
                            </button>
                        );
                    })}
                </div>
            )}

            <BitrateControlPanel context="modal" />
        </div>
    );
}
