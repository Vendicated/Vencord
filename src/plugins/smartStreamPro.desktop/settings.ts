/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

import { KeybindRecorder, MonitorSelector } from "./components/SettingsComponents";
import { clampBitrateMbps, setLockBitrateEnabled, setTargetBitrateMbps } from "./utils/bitratePatcher";

export const settings = definePluginSettings({
    hotkeyRecorder: {
        type: OptionType.COMPONENT,
        component: KeybindRecorder
    },
    monitorSelector: {
        type: OptionType.COMPONENT,
        component: MonitorSelector
    },
    hotkey: {
        type: OptionType.STRING,
        description: "Global fullscreen stream hotkey",
        default: "F8",
        hidden: true
    },
    selectedMonitorId: {
        type: OptionType.STRING,
        description: "Selected monitor ID",
        default: "",
        hidden: true
    },
    targetBitrateMbps: {
        type: OptionType.NUMBER,
        description: "Default target bitrate in Mbps (1–100)",
        default: 20,
        onChange: value => {
            const clamped = clampBitrateMbps(Number(value));
            settings.store.targetBitrateMbps = clamped;
            setTargetBitrateMbps(clamped, true);
        }
    },
    includeSystemAudio: {
        type: OptionType.BOOLEAN,
        description: "Include system audio when starting a quick fullscreen stream",
        default: true
    },
    lockBitrate: {
        type: OptionType.BOOLEAN,
        description: "Lock bitrate (sets minBitrate = maxBitrate to prevent blurring during fast motion)",
        default: true,
        onChange: value => {
            setLockBitrateEnabled(Boolean(value));
            setTargetBitrateMbps(settings.store.targetBitrateMbps, true);
        }
    },
    unlock1080p60: {
        type: OptionType.BOOLEAN,
        description: "Locally unlock 1080p 60fps when neither Nitro nor FakeNitro is active",
        default: true,
        restartNeeded: true
    }
});
