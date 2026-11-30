/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { OptionType } from "@utils/types";
import { showToast } from "@webpack/common";

import { playSound, type Sound, updateVolume } from "./sounds";

const ALLOWED_IDLE_MINUTES = [5, 10, 15, 20, 25, 30];
const COUNTDOWN_MIN_SECONDS = 15;
const COUNTDOWN_MAX_SECONDS = 30;

function snapToAllowedMinutes(value: number): number {
    if (!Number.isFinite(value)) return 15;
    let closest = ALLOWED_IDLE_MINUTES[0];
    for (const minutes of ALLOWED_IDLE_MINUTES) {
        if (Math.abs(value - minutes) < Math.abs(value - closest)) {
            closest = minutes;
        }
    }
    return closest;
}

function snapToStep(value: number, min: number, max: number, step: number): number {
    if (!Number.isFinite(value)) return min;
    const snapped = Math.round(value / step) * step;
    return Math.max(min, Math.min(max, snapped));
}

function clampVolume(value: number): number {
    return Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 80;
}

function getVolumePercent(): number {
    return clampVolume(Number(settings.store.soundVolume));
}

export function playAlert(sound: Sound) {
    playSound(sound, getVolumePercent);
}

export function isSoundEnabled(): boolean {
    return getVolumePercent() > 0;
}

let previewTimers: ReturnType<typeof setTimeout>[] = [];

export function clearPreviewTimers() {
    for (const timer of previewTimers) clearTimeout(timer);
    previewTimers = [];
}

function canPreviewSound() {
    clearPreviewTimers();
    if (isSoundEnabled()) return true;
    showToast({ text: "Turn up the SmartAFK volume to preview sounds." });
    return false;
}

function playCountdownPreviewSequence() {
    if (!canPreviewSound()) return;
    playAlert("tick");
    previewTimers = [
        setTimeout(() => playAlert("tick"), 650),
        setTimeout(() => playAlert("fastTick"), 1300),
        setTimeout(() => playAlert("fastTick"), 1550),
        setTimeout(() => playAlert("fastTick"), 1800),
        setTimeout(() => playAlert("action"), 2150)
    ];
}

export const settings = definePluginSettings({
    idleDuration: {
        type: OptionType.SLIDER,
        description: "Inactivity duration before triggering the AFK action (5–30 minutes)",
        markers: ALLOWED_IDLE_MINUTES,
        stickToMarkers: true,
        default: 15,
        componentProps: {
            onValueRender: (v: number) => `${snapToAllowedMinutes(v)} mins`
        },
        onChange(newValue: number) {
            const snapped = snapToAllowedMinutes(newValue);
            if (settings.store.idleDuration !== snapped) {
                settings.store.idleDuration = snapped;
            }
        }
    },
    countdownSoundSeconds: {
        type: OptionType.SLIDER,
        description: "Countdown length in seconds. Ticks speed up in the last 5 seconds.",
        markers: [15, 20, 25, 30],
        stickToMarkers: true,
        default: 15,
        componentProps: {
            onValueRender: (v: number) => snapToStep(v, COUNTDOWN_MIN_SECONDS, COUNTDOWN_MAX_SECONDS, 5) + "s"
        },
        onChange(newValue: number) {
            const snappedCountdown = snapToStep(newValue, COUNTDOWN_MIN_SECONDS, COUNTDOWN_MAX_SECONDS, 5);
            if (settings.store.countdownSoundSeconds !== snappedCountdown) {
                settings.store.countdownSoundSeconds = snappedCountdown;
            }
        }
    },
    soundVolume: {
        type: OptionType.SLIDER,
        description: "Alert volume. Set to 0% to turn off sounds.",
        markers: [0, 25, 50, 75, 100],
        stickToMarkers: false,
        default: 80,
        componentProps: {
            onValueRender: (v: number) => {
                const vol = clampVolume(v);
                return vol === 0 ? "0% (Off)" : vol + "%";
            }
        },
        onChange(newValue: number) {
            const clamped = clampVolume(newValue);
            if (settings.store.soundVolume !== clamped) {
                settings.store.soundVolume = clamped;
            }
            updateVolume(clamped);
            if (clamped === 0) clearPreviewTimers();
        }
    },
    soundPreview: {
        type: OptionType.COMPONENT,
        description: "Preview the countdown and return sounds",
        component: () => (
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                <Button onClick={playCountdownPreviewSequence}>
                    Preview Countdown Sound
                </Button>
                <Button
                    variant="secondary"
                    onClick={() => {
                        if (canPreviewSound()) playAlert("returned");
                    }}
                >
                    Preview Return Alert
                </Button>
            </div>
        )
    },
    afkAction: {
        type: OptionType.SELECT,
        description: "Action to perform when inactive",
        options: [
            { label: "Mute Microphone", value: "mute", default: true },
            { label: "Deafen (Mute Audio & Mic)", value: "deafen" },
            { label: "Disconnect from Voice Channel", value: "disconnect" }
        ]
    },
    confirmOnReturn: {
        type: OptionType.BOOLEAN,
        description: "Show an 'Are you sure?' confirmation dialog upon returning before unmuting, undeafening, or rejoining",
        default: true,
    },
    autoRestoreOnReturn: {
        type: OptionType.BOOLEAN,
        description: "Restore audio when you become active again; a previous manual mute requires manual undeafen.",
        default: true,
    },
    autoRejoinOnReturn: {
        type: OptionType.BOOLEAN,
        description: "Rejoin the last server voice channel on return, if permissions allow.",
        default: true,
    }
});

export function getValidatedDurations() {
    const idleMinutes = snapToAllowedMinutes(Number(settings.store.idleDuration) || 15);
    const countdownSec = snapToStep(
        Number(settings.store.countdownSoundSeconds) || COUNTDOWN_MIN_SECONDS,
        COUNTDOWN_MIN_SECONDS,
        COUNTDOWN_MAX_SECONDS,
        5
    );

    return {
        thresholdMs: idleMinutes * 60_000,
        countdownSec,
        timeLabel: `${idleMinutes} minutes`
    };
}
