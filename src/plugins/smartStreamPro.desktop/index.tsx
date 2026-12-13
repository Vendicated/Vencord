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
    setLockBitrateEnabled,
    setTargetBitrateMbps
} from "./utils/bitratePatcher";
import { registerGlobalHotkey, unregisterGlobalHotkey } from "./utils/streamController";

const logger = new Logger("SmartStreamPro");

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
        setLockBitrateEnabled(settings.store.lockBitrate);
        setTargetBitrateMbps(settings.store.targetBitrateMbps, false);

        void registerGlobalHotkey(settings.store.hotkey, () => ({
            shortcut: settings.store.hotkey,
            monitorId: settings.store.selectedMonitorId,
            includeSystemAudio: settings.store.includeSystemAudio,
            unlock1080p60: settings.store.unlock1080p60
        }));

        logger.info("SmartStreamPro started.");
    },

    stop() {
        void unregisterGlobalHotkey();
        logger.info("SmartStreamPro stopped and cleaned up.");
    },

    flux: {
        STREAM_CREATE() {
            window.setTimeout(() => applyLiveBitrate(), 250);
        },
        STREAM_START() {
            window.setTimeout(() => applyLiveBitrate(), 250);
        }
    },

    contextMenus: {
        "manage-streams": streamMenuPatch,
        "stream-context": streamMenuPatch
    },

    patches: [
        // 1. Unlock guild/nitro tier locks locally if requested
        {
            find: "#{intl::STREAM_FPS_OPTION}",
            predicate: () => settings.store.unlock1080p60,
            replacement: {
                match: /guildPremiumTier:\i\.\i\.TIER_\d,?/g,
                replace: ""
            }
        },
        // 2. Go Live / Screen Share Settings Modal: inject BitrateControlPanel
        {
            find: "#{intl::STREAM_QUALITY}",
            replacement: {
                match: /(#\{intl::STREAM_QUALITY\}.+?children:\[.+?\])(?=\}\))/,
                replace: "$1,$self.renderModalPanel()"
            }
        },
        // 3. WebRTC Bitrate Locking & Low-Latency Optimization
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
        },
        // 4. Local 1080p 60fps unlock when neither Nitro nor FakeNitro is active
        {
            find: "canUseAnimatedEmojis:",
            predicate: () => settings.store.unlock1080p60 && !(globalThis as any).Vencord?.Plugins?.isPluginEnabled?.("FakeNitro"),
            replacement: {
                match: /canStreamQuality:/,
                replace: "$&()=>true,_$&"
            }
        }
    ],

    renderModalPanel() {
        return (
            <ErrorBoundary noop>
                <BitrateControlPanel context="modal" />
            </ErrorBoundary>
        );
    },

    renderPopoutMenuItem() {
        return (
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
