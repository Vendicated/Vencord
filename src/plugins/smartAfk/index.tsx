/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Devs } from "@utils/constants";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";
import { findByPropsLazy, findStoreLazy } from "@webpack";
import { SelectedChannelStore, showToast } from "@webpack/common";

const MediaEngineStore = findByPropsLazy("isSelfMute", "isSelfDeaf");
const MediaEngineActions = findByPropsLazy("toggleSelfMute", "toggleSelfDeaf");
const ChannelActions = findByPropsLazy("selectVoiceChannel", "disconnect");
const ChannelStore = findStoreLazy("ChannelStore");
const PermissionStore = findStoreLazy("PermissionStore");
const Alerts = findByPropsLazy("show", "close");

const CONNECT_PERMISSION = BigInt(1) << BigInt(20);
const VIEW_CHANNEL_PERMISSION = BigInt(1) << BigInt(10);

const TEST_IDLE_MINUTES = 10 / 60;
const ALLOWED_IDLE_MINUTES = [TEST_IDLE_MINUTES, 5, 10, 15, 20, 25, 30];
const COUNTDOWN_MIN_SECONDS = 15;
const COUNTDOWN_MAX_SECONDS = 30;
const FAST_COUNTDOWN_LAST_SECONDS = 10;

function snapToAllowedMinutes(value: number): number {
    if (!Number.isFinite(value)) return 15;
    let closest = ALLOWED_IDLE_MINUTES[0];
    let minDiff = Math.abs(value - closest);
    for (const m of ALLOWED_IDLE_MINUTES) {
        const diff = Math.abs(value - m);
        if (diff < minDiff) {
            minDiff = diff;
            closest = m;
        }
    }
    return closest;
}

function snapToStep(value: number, min: number, max: number, step: number): number {
    if (!Number.isFinite(value)) return min;
    const snapped = Math.round(value / step) * step;
    return Math.max(min, Math.min(max, snapped));
}

function getVolumePercent(): number {
    const raw = Number(settings.store.soundVolume);
    return Number.isFinite(raw) ? Math.max(0, Math.min(100, Math.round(raw))) : 80;
}

function isSoundEnabled(): boolean {
    return getVolumePercent() > 0;
}

let previewTimers: ReturnType<typeof setTimeout>[] = [];

function clearPreviewTimers() {
    for (const t of previewTimers) {
        clearTimeout(t);
    }
    previewTimers = [];
}

function playCountdownPreviewSequence() {
    clearPreviewTimers();
    if (!isSoundEnabled()) {
        showToast({ text: "SmartAFK: Sound volume is at 0% (Off). Increase volume to 1% or higher to enable sounds." });
        return;
    }

    playNormalCountdownTick();
    previewTimers.push(setTimeout(() => playNormalCountdownTick(), 650));
    previewTimers.push(setTimeout(() => playFastCountdownTick(), 1300));
    previewTimers.push(setTimeout(() => playFastCountdownTick(), 1550));
    previewTimers.push(setTimeout(() => playFastCountdownTick(), 1800));
    previewTimers.push(setTimeout(() => playActionTriggeredSound(), 2150));
}

const settings = definePluginSettings({
    idleDuration: {
        type: OptionType.SLIDER,
        description: "Inactivity duration before triggering the AFK action (10 seconds for testing, or 5–30 minutes)",
        markers: ALLOWED_IDLE_MINUTES,
        stickToMarkers: true,
        default: 15,
        componentProps: {
            onValueRender: (v: number) => {
                const minutes = snapToAllowedMinutes(v);
                return minutes === TEST_IDLE_MINUTES ? "10 sec (Test)" : minutes + " mins";
            }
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
        description: "How many seconds before going AFK the countdown reminder starts (minimum 15s, up to 30s; final 10s speed up automatically)",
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
        description: "Master volume for countdown and return alert sounds (0% disables all sounds; 1% to 100% enables them)",
        markers: [0, 25, 50, 75, 100],
        stickToMarkers: false,
        default: 80,
        componentProps: {
            onValueRender: (v: number) => {
                const vol = Math.max(0, Math.min(100, Math.round(v)));
                return vol === 0 ? "0% (Off)" : vol + "%";
            }
        },
        onChange(newValue: number) {
            const clamped = Math.max(0, Math.min(100, Math.round(newValue)));
            if (settings.store.soundVolume !== clamped) {
                settings.store.soundVolume = clamped;
            }
            if (clamped === 0) {
                clearPreviewTimers();
            }
        }
    },
    soundPreview: {
        type: OptionType.COMPONENT,
        description: "Preview the balanced countdown and return alert sounds at your selected volume",
        component: () => (
            <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
                <button
                    type="button"
                    onClick={() => playCountdownPreviewSequence()}
                    style={{
                        backgroundColor: "var(--button-filled-brand-background, #5865f2)",
                        color: "var(--button-filled-brand-text, #ffffff)",
                        border: "none",
                        borderRadius: "4px",
                        padding: "8px 14px",
                        fontSize: "13px",
                        fontWeight: 500,
                        cursor: "pointer"
                    }}
                >
                    Preview Countdown Sound
                </button>
                <button
                    type="button"
                    onClick={() => {
                        clearPreviewTimers();
                        if (!isSoundEnabled()) {
                            showToast({ text: "SmartAFK: Sound volume is at 0% (Off). Increase volume to 1% or higher to enable sounds." });
                            return;
                        }
                        playReturnAlertChime();
                    }}
                    style={{
                        backgroundColor: "var(--button-secondary-background, #4e5058)",
                        color: "var(--button-secondary-text, #ffffff)",
                        border: "none",
                        borderRadius: "4px",
                        padding: "8px 14px",
                        fontSize: "13px",
                        fontWeight: 500,
                        cursor: "pointer"
                    }}
                >
                    Preview Return Alert
                </button>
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
        description: "Automatically unmute or undeafen when you become active again",
        default: true,
    },
    autoRejoinOnReturn: {
        type: OptionType.BOOLEAN,
        description: "Automatically rejoin the last voice channel you were disconnected from upon returning (shows a local notice if you lack permissions)",
        default: true,
    }
});

let lastWindowActivity = Date.now();
let checkInterval: ReturnType<typeof setInterval> | null = null;
let isChecking = false;

let wasMutedByPlugin = false;
let wasDeafenedByPlugin = false;
let wasDisconnectedByPlugin = false;
let triggeredForCurrentIdle = false;
let lastNormalCountdownSecond: number | null = null;

let isConfirmationModalOpen = false;
let sharedAudioContext: AudioContext | null = null;

let lastDisconnectedChannelId: string | null = null;
let lastDisconnectedChannelName = "Unknown Channel";
let lastDisconnectedChannelType = "Voice Channel";

function getAudioContext(): AudioContext | null {
    try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx) return null;
        if (!sharedAudioContext || sharedAudioContext.state === "closed") {
            sharedAudioContext = new AudioCtx();
        }
        if (sharedAudioContext.state === "suspended") {
            sharedAudioContext.resume().catch(() => {});
        }
        return sharedAudioContext;
    } catch {
        return null;
    }
}

function playWarmHarmonicNote(
    ctx: AudioContext,
    startTime: number,
    baseFreq: number,
    harmonicRatio: number,
    durationSec: number,
    volumeMultiplier: number
) {
    const peakGain = Math.max(0.002, 0.22 * volumeMultiplier);

    const mainOsc = ctx.createOscillator();
    const mainGain = ctx.createGain();
    mainOsc.type = "sine";
    mainOsc.frequency.setValueAtTime(baseFreq * 0.992, startTime);
    mainOsc.frequency.exponentialRampToValueAtTime(baseFreq, startTime + 0.025);

    mainGain.gain.setValueAtTime(0.0001, startTime);
    mainGain.gain.exponentialRampToValueAtTime(peakGain, startTime + 0.014);
    mainGain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    mainOsc.connect(mainGain);
    mainGain.connect(ctx.destination);
    mainOsc.start(startTime);
    mainOsc.stop(startTime + durationSec + 0.01);

    const overtoneOsc = ctx.createOscillator();
    const overtoneGain = ctx.createGain();
    overtoneOsc.type = "sine";
    overtoneOsc.frequency.setValueAtTime(baseFreq * harmonicRatio, startTime);

    overtoneGain.gain.setValueAtTime(0.0001, startTime);
    overtoneGain.gain.exponentialRampToValueAtTime(Math.max(0.001, peakGain * 0.18), startTime + 0.01);
    overtoneGain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec * 0.65);

    overtoneOsc.connect(overtoneGain);
    overtoneGain.connect(ctx.destination);
    overtoneOsc.start(startTime);
    overtoneOsc.stop(startTime + durationSec * 0.65 + 0.01);
}

function playNormalCountdownTick() {
    const volPercent = getVolumePercent();
    if (volPercent <= 0) return;

    const ctx = getAudioContext();
    if (!ctx) return;

    try {
        playWarmHarmonicNote(ctx, ctx.currentTime, 587.33, 2.0, 0.17, volPercent / 100);
    } catch {
        // Ignore audio playback errors
    }
}

function playFastCountdownTick() {
    const volPercent = getVolumePercent();
    if (volPercent <= 0) return;

    const ctx = getAudioContext();
    if (!ctx) return;

    try {
        playWarmHarmonicNote(ctx, ctx.currentTime, 659.25, 1.5, 0.13, volPercent / 100);
    } catch {
        // Ignore audio playback errors
    }
}

function playActionTriggeredSound() {
    const volPercent = getVolumePercent();
    if (volPercent <= 0) return;

    const ctx = getAudioContext();
    if (!ctx) return;

    try {
        const now = ctx.currentTime;
        const vol = volPercent / 100;
        playWarmHarmonicNote(ctx, now, 659.25, 1.5, 0.22, vol);
        playWarmHarmonicNote(ctx, now + 0.13, 440.0, 2.0, 0.32, vol);
    } catch {
        // Ignore audio playback errors
    }
}

function playReturnAlertChime() {
    const volPercent = getVolumePercent();
    if (volPercent <= 0) return;

    const ctx = getAudioContext();
    if (!ctx) return;

    try {
        const now = ctx.currentTime;
        const vol = volPercent / 100;
        const notes = [440.0, 554.37, 659.25, 880.0];

        notes.forEach((freq, idx) => {
            const isLast = idx === notes.length - 1;
            playWarmHarmonicNote(
                ctx,
                now + idx * 0.095,
                freq,
                1.5,
                isLast ? 0.42 : 0.24,
                vol
            );
        });
    } catch {
        // Ignore audio playback errors
    }
}

function getNativeHelper(): PluginNative<typeof import("./native")> | undefined {
    try {
        return (window as any).VencordNative?.pluginHelpers?.SmartAFK;
    } catch {
        return undefined;
    }
}

function triggerTaskbarFlash(flag: boolean) {
    try {
        const native = getNativeHelper();
        if (native && typeof native.flashTaskbar === "function") {
            native.flashTaskbar(flag);
        }
    } catch {
        // Ignore if unavailable
    }

    try {
        (window as any).DiscordNative?.window?.flashFrame?.(flag);
    } catch {
        // Ignore if unavailable
    }
}

function getNativeIdleSecondsWithTimeout(timeoutMs = 200): Promise<number> {
    const native = getNativeHelper();
    if (!native || typeof native.getSystemIdleSeconds !== "function") {
        return Promise.resolve(-1);
    }

    return new Promise(resolve => {
        let settled = false;
        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                resolve(-1);
            }
        }, timeoutMs);

        native.getSystemIdleSeconds()
            .then(sec => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    resolve(typeof sec === "number" ? sec : -1);
                }
            })
            .catch(() => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    resolve(-1);
                }
            });
    });
}

async function getSystemIdleMs(): Promise<number> {
    const nativeSec = await getNativeIdleSecondsWithTimeout(200);
    if (nativeSec >= 0) {
        return nativeSec * 1000;
    }

    try {
        const remoteIdleMs = await (window as any).DiscordNative?.remotePowerMonitor?.getSystemIdleTimeMs?.();
        if (typeof remoteIdleMs === "number" && remoteIdleMs >= 0) {
            return remoteIdleMs;
        }
    } catch {
        // Ignore if unavailable
    }

    return Date.now() - lastWindowActivity;
}

function getRejoinFailure(channelId: string): string | null {
    try {
        const channel = ChannelStore?.getChannel?.(channelId);
        if (!channel) return "The channel no longer exists or cannot be accessed.";
        if (typeof PermissionStore?.can !== "function") return "Channel permissions could not be verified.";
        if (PermissionStore.can(VIEW_CHANNEL_PERMISSION, channel) !== true
            || PermissionStore.can(CONNECT_PERMISSION, channel) !== true) {
            return "You no longer have permission to view or connect to this channel.";
        }
        return null;
    } catch {
        return "Channel permissions could not be verified.";
    }
}

function notifyRejoinUnavailable(channelName: string, reason: string) {
    showToast({ text: "SmartAFK: Unable to rejoin " + channelName + ". " + reason, variant: "critical" });
}

function needsAfkAction(action: string, channelId: string | undefined | null): boolean {
    if (!channelId) return false;

    try {
        switch (action) {
            case "mute":
                return MediaEngineStore.isSelfMute?.() === false
                    && MediaEngineStore.isSelfDeaf?.() === false
                    && typeof MediaEngineActions.toggleSelfMute === "function";
            case "deafen":
                return MediaEngineStore.isSelfDeaf?.() === false
                    && typeof MediaEngineActions.toggleSelfDeaf === "function";
            case "disconnect":
                return typeof ChannelActions?.disconnect === "function"
                    || typeof ChannelActions?.selectVoiceChannel === "function";
            default:
                return false;
        }
    } catch {
        return false;
    }
}

function getValidatedDurations() {
    const idleMinutes = snapToAllowedMinutes(Number(settings.store.idleDuration) || 15);
    const countdownSec = snapToStep(
        Number(settings.store.countdownSoundSeconds) || COUNTDOWN_MIN_SECONDS,
        COUNTDOWN_MIN_SECONDS,
        COUNTDOWN_MAX_SECONDS,
        5
    );

    const idleSeconds = Math.round(idleMinutes * 60);
    return {
        idleMinutes,
        thresholdMs: idleSeconds * 1000,
        countdownSec: Math.min(countdownSec, idleSeconds),
        lastSecondsAlert: FAST_COUNTDOWN_LAST_SECONDS,
        timeLabel: idleMinutes === TEST_IDLE_MINUTES ? "10 seconds" : idleMinutes + " minutes"
    };
}

export default definePlugin({
    name: "SmartAFK",
    description: "Automatically mutes, deafens, or disconnects you from voice channels after a set period of system-wide inactivity, and restores your state when you return.",
    authors: [Devs.tazo, Devs.Dashno],
    settings,
    activityHandler: null as (() => void) | null,

    onWindowActivity() {
        lastWindowActivity = Date.now();
    },

    clearPendingStates() {
        wasMutedByPlugin = false;
        wasDeafenedByPlugin = false;
        wasDisconnectedByPlugin = false;
        lastDisconnectedChannelId = null;
    },

    syncManualOverrides(currentVoiceChannelId: string | undefined) {
        if (!currentVoiceChannelId) {
            wasMutedByPlugin = false;
            wasDeafenedByPlugin = false;
        }
        if (wasMutedByPlugin && !MediaEngineStore.isSelfMute?.()) {
            wasMutedByPlugin = false;
            triggeredForCurrentIdle = false;
        }
        if (wasDeafenedByPlugin && !MediaEngineStore.isSelfDeaf?.()) {
            wasDeafenedByPlugin = false;
            triggeredForCurrentIdle = false;
        }
        if (wasDisconnectedByPlugin && currentVoiceChannelId) {
            wasDisconnectedByPlugin = false;
            lastDisconnectedChannelId = null;
            triggeredForCurrentIdle = false;
        }
    },

    executeReturnActions() {
        const currentVoiceChannelId = SelectedChannelStore.getVoiceChannelId();

        if (wasDisconnectedByPlugin && settings.store.autoRejoinOnReturn && lastDisconnectedChannelId) {
            const targetId = lastDisconnectedChannelId;
            const targetName = lastDisconnectedChannelName;

            wasDisconnectedByPlugin = false;
            lastDisconnectedChannelId = null;

            if (!currentVoiceChannelId) {
                const failure = getRejoinFailure(targetId);
                if (failure) {
                    notifyRejoinUnavailable(targetName, failure);
                } else {
                    ChannelActions?.selectVoiceChannel?.(targetId);
                    showToast({ text: "SmartAFK: Welcome back! Rejoined " + targetName + "." });
                }
            }
        } else {
            wasDisconnectedByPlugin = false;
            lastDisconnectedChannelId = null;
        }

        if (settings.store.autoRestoreOnReturn && (wasMutedByPlugin || wasDeafenedByPlugin)) {
            if (!currentVoiceChannelId) {
                wasMutedByPlugin = false;
                wasDeafenedByPlugin = false;
                return;
            }

            if (wasDeafenedByPlugin) {
                if (MediaEngineStore.isSelfDeaf?.()) {
                    MediaEngineActions.toggleSelfDeaf?.();
                }
                wasDeafenedByPlugin = false;
                wasMutedByPlugin = false;
                showToast({ text: "SmartAFK: Welcome back! Deafen removed." });
            } else if (wasMutedByPlugin) {
                if (MediaEngineStore.isSelfMute?.()) {
                    MediaEngineActions.toggleSelfMute?.();
                }
                wasMutedByPlugin = false;
                showToast({ text: "SmartAFK: Welcome back! Mute removed." });
            }
        } else {
            wasMutedByPlugin = false;
            wasDeafenedByPlugin = false;
        }
    },

    handleUserReturn() {
        if (isConfirmationModalOpen) return;

        if (wasDisconnectedByPlugin && settings.store.autoRejoinOnReturn && lastDisconnectedChannelId) {
            const failure = getRejoinFailure(lastDisconnectedChannelId);
            if (failure) {
                wasDisconnectedByPlugin = false;
                lastDisconnectedChannelId = null;
                notifyRejoinUnavailable(lastDisconnectedChannelName, failure);
            }
        }

        const hasPendingRejoin = wasDisconnectedByPlugin && settings.store.autoRejoinOnReturn && Boolean(lastDisconnectedChannelId);
        const hasPendingAudioRestore = (wasMutedByPlugin || wasDeafenedByPlugin) && settings.store.autoRestoreOnReturn;

        if (!hasPendingRejoin && !hasPendingAudioRestore) {
            this.clearPendingStates();
            return;
        }

        if (settings.store.confirmOnReturn) {
            triggerTaskbarFlash(true);
            if (isSoundEnabled()) {
                playReturnAlertChime();
            }

            const actionsList: string[] = [];
            if (hasPendingRejoin) {
                actionsList.push("rejoin " + lastDisconnectedChannelName + " (" + lastDisconnectedChannelType + ")");
            }
            if (wasDeafenedByPlugin && settings.store.autoRestoreOnReturn) {
                actionsList.push("undeafen your audio");
            } else if (wasMutedByPlugin && settings.store.autoRestoreOnReturn) {
                actionsList.push("unmute your microphone");
            }

            isConfirmationModalOpen = true;

            try {
                Alerts.show({
                    title: "SmartAFK: Welcome Back!",
                    body: "Activity was detected. Are you sure you want to " + actionsList.join(" and ") + "?",
                    confirmText: "Yes, I'm Back",
                    cancelText: "No, Stay AFK",
                    onConfirm: () => {
                        isConfirmationModalOpen = false;
                        triggerTaskbarFlash(false);
                        this.executeReturnActions();
                    },
                    onCancel: () => {
                        isConfirmationModalOpen = false;
                        triggerTaskbarFlash(false);
                        this.clearPendingStates();
                    },
                    onCloseCallback: () => {
                        isConfirmationModalOpen = false;
                        triggerTaskbarFlash(false);
                    }
                });
            } catch {
                isConfirmationModalOpen = false;
                triggerTaskbarFlash(false);
                this.executeReturnActions();
            }
        } else {
            triggerTaskbarFlash(true);
            if (isSoundEnabled()) {
                playReturnAlertChime();
            }
            this.executeReturnActions();
        }
    },

    async checkIdleStatus() {
        if (isChecking) return;
        isChecking = true;

        try {
            const idleMs = await getSystemIdleMs();
            const currentVoiceChannelId = SelectedChannelStore.getVoiceChannelId();
            this.syncManualOverrides(currentVoiceChannelId);

            if (idleMs < 1500) {
                triggeredForCurrentIdle = false;
                lastNormalCountdownSecond = null;

                if (wasMutedByPlugin || wasDeafenedByPlugin || wasDisconnectedByPlugin) {
                    this.handleUserReturn();
                }
                return;
            }

            if (!currentVoiceChannelId || triggeredForCurrentIdle) {
                lastNormalCountdownSecond = null;
                return;
            }

            const action = settings.store.afkAction;
            if (!needsAfkAction(action, currentVoiceChannelId)) {
                lastNormalCountdownSecond = null;
                return;
            }

            const { thresholdMs, countdownSec, lastSecondsAlert, timeLabel } = getValidatedDurations();

            if (isSoundEnabled() && idleMs < thresholdMs) {
                const remainingMs = thresholdMs - idleMs;
                const remainingWholeSec = Math.ceil(remainingMs / 1000);

                if (remainingWholeSec >= 1 && remainingWholeSec <= countdownSec) {
                    if (remainingWholeSec <= lastSecondsAlert) {
                        lastNormalCountdownSecond = null;
                        playFastCountdownTick();
                    } else if (remainingWholeSec !== lastNormalCountdownSecond) {
                        lastNormalCountdownSecond = remainingWholeSec;
                        playNormalCountdownTick();
                    }
                } else {
                    lastNormalCountdownSecond = null;
                }
            }

            if (idleMs >= thresholdMs) {
                triggeredForCurrentIdle = true;
                lastNormalCountdownSecond = null;
                if (!needsAfkAction(action, SelectedChannelStore.getVoiceChannelId())) return;
                let actionExecuted = false;

                if (action === "mute") {
                    if (!MediaEngineStore.isSelfMute?.()) {
                        MediaEngineActions.toggleSelfMute?.();
                        wasMutedByPlugin = true;
                        actionExecuted = true;
                        showToast({ text: "SmartAFK: Muted due to " + timeLabel + " of inactivity." });
                    }
                } else if (action === "deafen") {
                    if (!MediaEngineStore.isSelfDeaf?.()) {
                        MediaEngineActions.toggleSelfDeaf?.();
                        wasDeafenedByPlugin = true;
                        actionExecuted = true;
                        showToast({ text: "SmartAFK: Deafened due to " + timeLabel + " of inactivity." });
                    }
                } else if (action === "disconnect") {
                    const channel = ChannelStore?.getChannel?.(currentVoiceChannelId);
                    lastDisconnectedChannelId = currentVoiceChannelId;
                    lastDisconnectedChannelName = channel?.name || "Unknown Channel";
                    lastDisconnectedChannelType = channel?.type === 13 ? "Stage Channel" : "Voice Channel";

                    if (typeof ChannelActions?.disconnect === "function") {
                        ChannelActions.disconnect();
                    } else if (typeof ChannelActions?.selectVoiceChannel === "function") {
                        ChannelActions.selectVoiceChannel(null);
                    }

                    wasDisconnectedByPlugin = true;
                    actionExecuted = true;
                    showToast({ text: "SmartAFK: Disconnected after " + timeLabel + " of inactivity." });
                }

                if (actionExecuted && isSoundEnabled()) {
                    playActionTriggeredSound();
                }
            }
        } finally {
            isChecking = false;
        }
    },

    start() {
        lastWindowActivity = Date.now();
        isConfirmationModalOpen = false;
        triggeredForCurrentIdle = false;
        lastNormalCountdownSecond = null;
        this.clearPendingStates();

        this.activityHandler = this.onWindowActivity.bind(this);
        window.addEventListener("mousemove", this.activityHandler, { passive: true });
        window.addEventListener("keydown", this.activityHandler, { passive: true });
        window.addEventListener("mousedown", this.activityHandler, { passive: true });
        window.addEventListener("wheel", this.activityHandler, { passive: true });
        window.addEventListener("scroll", this.activityHandler, { passive: true });
        window.addEventListener("input", this.activityHandler, { passive: true });

        checkInterval = setInterval(() => {
            this.checkIdleStatus();
        }, 250);
    },

    stop() {
        clearPreviewTimers();

        if (this.activityHandler) {
            window.removeEventListener("mousemove", this.activityHandler);
            window.removeEventListener("keydown", this.activityHandler);
            window.removeEventListener("mousedown", this.activityHandler);
            window.removeEventListener("wheel", this.activityHandler);
            window.removeEventListener("scroll", this.activityHandler);
            window.removeEventListener("input", this.activityHandler);
            this.activityHandler = null;
        }

        if (checkInterval) {
            clearInterval(checkInterval);
            checkInterval = null;
        }

        if (sharedAudioContext && sharedAudioContext.state !== "closed") {
            sharedAudioContext.close().catch(() => {});
            sharedAudioContext = null;
        }

        triggerTaskbarFlash(false);
        isConfirmationModalOpen = false;
        triggeredForCurrentIdle = false;
        lastNormalCountdownSecond = null;
        this.clearPendingStates();
    }
});
