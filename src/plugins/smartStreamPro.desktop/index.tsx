/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import ErrorBoundary from "@components/ErrorBoundary";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { Menu } from "@webpack/common";

import { BitrateControlPanel } from "./components/BitrateControlPanel";
import { settings } from "./settings";
import managedStyle from "./styles.css?managed";
import {
    applyBitrateToConnection,
    applyLiveBitrate,
    setBitratePatcherActive,
    setLockBitrateEnabled,
    setTargetBitrateMbps
} from "./utils/bitratePatcher";
import { registerGlobalHotkey, unregisterGlobalHotkey } from "./utils/streamController";

const logger = new Logger("SmartStreamPro");
const pendingTimers = new Set<number>();

function clearPendingTimers(): void {
    for (const id of pendingTimers) {
        window.clearTimeout(id);
    }
    pendingTimers.clear();
}

function scheduleApplyBitrate(delayMs: number): void {
    const id = window.setTimeout(() => {
        pendingTimers.delete(id);
        applyLiveBitrate();
    }, delayMs);
    pendingTimers.add(id);
}

const streamMenuPatch: NavContextMenuPatchCallback = children => {
    children.push(
        <Menu.MenuSeparator key="ssp-sep" />,
        <Menu.MenuControlItem
            id="smart-stream-pro-bitrate"
            key="smart-stream-pro-bitrate"
            control={() => (
                <ErrorBoundary noop>
                    <BitrateControlPanel context="popout" />
                </ErrorBoundary>
            )}
        />
    );
};

export default definePlugin({
    name: "SmartStreamPro",
    description: "Global hotkey for instant fullscreen streaming, live WebRTC bitrate locking, Nitro/FakeNitro compatibility, and real-time telemetry.",
    authors: [{ name: "T", id: 848552637392879636n }],
    tags: ["Voice", "Utility"],
    settings,
    managedStyle,

    start() {
        setBitratePatcherActive(true);
        setLockBitrateEnabled(settings.store.lockBitrate);
        setTargetBitrateMbps(settings.store.targetBitrateMbps, false);

        void registerGlobalHotkey(settings.store.hotkey, () => ({
            shortcut: settings.store.hotkey,
            monitorId: settings.store.selectedMonitorId,
            includeSystemAudio: settings.store.includeSystemAudio
        }));

        logger.info("SmartStreamPro started.");
    },

    stop() {
        clearPendingTimers();
        setBitratePatcherActive(false);
        void unregisterGlobalHotkey();
        logger.info("SmartStreamPro stopped and cleaned up.");
    },

    flux: {
        STREAM_CREATE() {
            scheduleApplyBitrate(250);
        },
        STREAM_START() {
            scheduleApplyBitrate(250);
        },
        STREAM_DELETE() {
            clearPendingTimers();
        },
        STREAM_STOP() {
            clearPendingTimers();
        }
    },

    contextMenus: {
        "manage-streams": streamMenuPatch,
        "stream-context": streamMenuPatch
    },

    patches: [
        // 1. Go Live / Screen Share Settings Modal: inject BitrateControlPanel
        {
            find: "#{intl::STREAM_QUALITY}",
            replacement: {
                match: /(#\{intl::STREAM_QUALITY\}.+?children:\[.+?\])(?=\}\))/,
                replace: "$1,$self.renderModalPanel()"
            }
        },
        // 2. WebRTC Bitrate Locking & Low-Latency Optimization
        {
            find: "BaseWebRTCConnection.updateVideoQuality",
            replacement: [
                {
                    match: /setGoLiveSource\((\i),\i\)\{/,
                    replace: "$&queueMicrotask(()=>$self.onGoLiveSource(this));"
                },
                {
                    match: /updateVideoQuality\((\i)\)\{/,
                    replace: "$&queueMicrotask(()=>$self.enforceConnectionBitrate(this));"
                }
            ]
        }
    ],

    renderModalPanel() {
        return (
            <ErrorBoundary noop>
                <BitrateControlPanel context="modal" />
            </ErrorBoundary>
        );
    },

    onGoLiveSource(engine: any) {
        if (!engine?.eachConnection) return;
        engine.eachConnection((conn: any) => {
            if (conn.streamUserId && conn.streamUserId !== conn.userId) return;
            applyBitrateToConnection(conn);
        }, "stream");
    },

    enforceConnectionBitrate(conn: any) {
        if (!conn || conn.context !== "stream") return;
        if (conn.streamUserId && conn.streamUserId !== conn.userId) return;
        applyBitrateToConnection(conn, undefined, undefined, false);
    }
});
