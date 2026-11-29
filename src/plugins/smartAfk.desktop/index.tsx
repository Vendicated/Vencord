/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { Devs } from "@utils/constants";
import { sleep } from "@utils/misc";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";
import { findByPropsLazy } from "@webpack";
import { ChannelStore, closeModal, ConfirmModal, MediaEngineStore, openModal, PermissionsBits, PermissionStore, SelectedChannelStore, showToast, UserStore, VoiceStateStore } from "@webpack/common";

const MediaEngineActions = findByPropsLazy("toggleSelfMute", "toggleSelfDeaf");
const ChannelActions = findByPropsLazy("selectVoiceChannel", "disconnect");
const RETURN_MODAL_KEY = "SmartAFKReturn";

const Native = VencordNative.pluginHelpers.SmartAFK as PluginNative<typeof import("./native")>;

const ALLOWED_IDLE_MINUTES = [5, 10, 15, 20, 25, 30];
const COUNTDOWN_MIN_SECONDS = 15;
const COUNTDOWN_MAX_SECONDS = 30;
const FAST_COUNTDOWN_LAST_SECONDS = 5;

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
        description: "Inactivity duration before triggering the AFK action (5–30 minutes)",
        markers: ALLOWED_IDLE_MINUTES,
        stickToMarkers: true,
        default: 15,
        componentProps: {
            onValueRender: (v: number) => {
                const minutes = snapToAllowedMinutes(v);
                return minutes + " mins";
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
        description: "How many seconds before going AFK the countdown reminder starts (minimum 15s, up to 30s; final 5s speed up automatically)",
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
            const clamped = Number.isFinite(newValue) ? Math.max(0, Math.min(100, Math.round(newValue))) : 80;
            if (settings.store.soundVolume !== clamped) {
                settings.store.soundVolume = clamped;
            }
            if (masterGain && sharedAudioContext) {
                masterGain.gain.setValueAtTime(clamped / 100, sharedAudioContext.currentTime);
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
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                <Button
                    onClick={playCountdownPreviewSequence}
                >
                    Preview Countdown Sound
                </Button>
                <Button
                    variant="secondary"
                    onClick={() => {
                        clearPreviewTimers();
                        if (!isSoundEnabled()) {
                            showToast({ text: "SmartAFK: Sound volume is at 0% (Off). Increase volume to 1% or higher to enable sounds." });
                            return;
                        }
                        playReturnAlertChime();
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

type PendingAction = {
    kind: "mute" | "deafen" | "disconnect";
    userId: string;
    channelId: string;
    channelName: string;
    wasMuted: boolean;
};

let pendingAction: PendingAction | null = null;
let triggeredForCurrentIdle = false;
let lastNormalCountdownSecond: number | null = null;
let previousIdleMs: number | null = null;
let sharedAudioContext: AudioContext | null = null;
let masterGain: GainNode | null = null;
let audioSuspendTimer: ReturnType<typeof setTimeout> | undefined;
let idleReadPending = false;
let unsubscribeVoiceChanges: (() => void) | undefined;

let running = false;
let generation = 0;
let checkTimer: ReturnType<typeof setTimeout> | null = null;
let flashTimer: ReturnType<typeof setTimeout> | null = null;
let flashActive = false;
let isRestoring = false;
let confirmationToken = 0;
let isConfirmationModalOpen = false;
let idleUnavailableNotified = false;

function isCurrent(token: number) {
    return running && generation === token;
}

function getAudioContext(): AudioContext | null {
    try {
        if (!sharedAudioContext || sharedAudioContext.state === "closed") {
            sharedAudioContext = new AudioContext();
            masterGain = sharedAudioContext.createGain();
            masterGain.connect(sharedAudioContext.destination);
        }
        if (sharedAudioContext.state === "suspended") {
            sharedAudioContext.resume().catch(() => {});
        }
        masterGain?.gain.setValueAtTime(getVolumePercent() / 100, sharedAudioContext.currentTime);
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
    destination: GainNode
) {
    const peakGain = 0.22;

    const mainOsc = ctx.createOscillator();
    const mainGain = ctx.createGain();
    mainOsc.type = "sine";
    mainOsc.frequency.setValueAtTime(baseFreq * 0.992, startTime);
    mainOsc.frequency.exponentialRampToValueAtTime(baseFreq, startTime + 0.025);

    mainGain.gain.setValueAtTime(0.0001, startTime);
    mainGain.gain.exponentialRampToValueAtTime(peakGain, startTime + 0.014);
    mainGain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    mainOsc.connect(mainGain);
    mainGain.connect(destination);
    mainOsc.onended = () => {
        mainOsc.disconnect();
        mainGain.disconnect();
    };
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
    overtoneGain.connect(destination);
    overtoneOsc.onended = () => {
        overtoneOsc.disconnect();
        overtoneGain.disconnect();
    };
    overtoneOsc.start(startTime);
    overtoneOsc.stop(startTime + durationSec * 0.65 + 0.01);
}

type Note = [frequency: number, harmonic: number, duration: number, offset?: number];

function playNotes(notes: Note[]) {
    if (!isSoundEnabled()) return;

    const ctx = getAudioContext();
    const gain = masterGain;
    if (!ctx || !gain) return;
    clearTimeout(audioSuspendTimer);
    audioSuspendTimer = setTimeout(() => {
        if (ctx.state === "running") ctx.suspend().catch(() => {});
    }, 10000);

    try {
        const now = ctx.currentTime;
        for (const [frequency, harmonic, duration, offset = 0] of notes) {
            playWarmHarmonicNote(ctx, now + offset, frequency, harmonic, duration, gain);
        }
    } catch {
        // Audio failure must not interrupt voice actions.
    }
}

function playNormalCountdownTick() {
    playNotes([[587.33, 2, 0.17]]);
}

function playFastCountdownTick() {
    playNotes([[659.25, 1.5, 0.13]]);
}

function playActionTriggeredSound() {
    playNotes([[659.25, 1.5, 0.22], [440, 2, 0.32, 0.13]]);
}

function playReturnAlertChime() {
    playNotes([[440, 1.5, 0.24], [554.37, 1.5, 0.24, 0.095], [659.25, 1.5, 0.24, 0.19], [880, 1.5, 0.42, 0.285]]);
}

function setTaskbarFlash(flag: boolean) {
    void Promise.resolve().then(() => Native.flashTaskbar(flag)).catch(() => {});
}

function stopTaskbarFlash() {
    if (flashTimer !== null) clearTimeout(flashTimer);
    flashTimer = null;
    if (flashActive) setTaskbarFlash(false);
    flashActive = false;
}

function startTaskbarFlash() {
    stopTaskbarFlash();
    if (document.hasFocus()) return;
    flashActive = true;
    setTaskbarFlash(true);
    flashTimer = setTimeout(stopTaskbarFlash, 10000);
}

function readIdleWithTimeout(read: () => unknown, timeoutMs = 200): Promise<number | null> {
    return new Promise(resolve => {
        const timer = setTimeout(() => resolve(null), timeoutMs);
        Promise.resolve().then(read).then(value => {
            clearTimeout(timer);
            resolve(typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);
        }, () => {
            clearTimeout(timer);
            resolve(null);
        });
    });
}

async function getSystemIdleMs(): Promise<number | null> {
    if (idleReadPending) return null;
    idleReadPending = true;
    const seconds = await readIdleWithTimeout(() => Promise.resolve()
        .then(() => Native.getSystemIdleSeconds())
        .finally(() => { idleReadPending = false; }));
    return seconds === null ? null : seconds * 1000;
}

async function invokeAndVerify(token: number, invoke: () => unknown, check: () => boolean, timeoutMs = 1500): Promise<boolean> {
    if (!isCurrent(token)) return false;
    try {
        let completed = false;
        let rejected = false;
        Promise.resolve(invoke()).then(() => { completed = true; }, () => { rejected = true; });
        const deadline = performance.now() + timeoutMs;
        while (isCurrent(token) && !rejected && performance.now() <= deadline) {
            if (completed && check()) return true;
            await sleep(50);
        }
    } catch {
        // Never report or restore an unverified action.
    }
    return false;
}

function currentVoiceId() {
    return SelectedChannelStore.getVoiceChannelId();
}

function hasRejoined(channelId: string): boolean {
    const userId = UserStore?.getCurrentUser()?.id;
    return Boolean(userId
        && currentVoiceId() === channelId
        && VoiceStateStore?.getVoiceStateForChannel(channelId, userId)?.channelId === channelId);
}

function closeReturnModal() {
    if (!isConfirmationModalOpen) return;
    isConfirmationModalOpen = false;
    confirmationToken++;
    stopTaskbarFlash();
    try {
        closeModal(RETURN_MODAL_KEY);
    } catch {
        // Callbacks have already been invalidated.
    }
}

function matchesVoiceState(action: PendingAction): boolean {
    if (UserStore?.getCurrentUser()?.id !== action.userId) return false;
    if (action.kind === "disconnect") {
        return !currentVoiceId() && Boolean(VoiceStateStore)
            && !VoiceStateStore.getVoiceStateForChannel(action.channelId, action.userId)?.channelId;
    }
    if (currentVoiceId() !== action.channelId) return false;
    if (action.kind === "mute") {
        return MediaEngineStore.isSelfMute?.() === true && MediaEngineStore.isSelfDeaf?.() === false;
    }
    return MediaEngineStore.isSelfDeaf?.() === true;
}

function getRejoinFailure(channelId: string): string | null {
    try {
        const channel = ChannelStore?.getChannel?.(channelId);
        if (!channel) return "The channel no longer exists or cannot be accessed.";
        if (channel.type !== 2) return "Automatic rejoin is supported only for server voice channels.";
        if (typeof ChannelActions?.selectVoiceChannel !== "function") return "Rejoin is unavailable on this client.";
        if (typeof PermissionStore?.can !== "function") return "Channel permissions could not be verified.";
        if (PermissionStore.can(PermissionsBits.VIEW_CHANNEL, channel) !== true
            || PermissionStore.can(PermissionsBits.CONNECT, channel) !== true) {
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
                    && typeof MediaEngineStore.isSelfMute?.() === "boolean"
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

function hasActivityResumed(idleMs: number, previous: number | null): boolean {
    return idleMs < 1500 || (previous !== null && idleMs < previous);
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
        timeLabel: idleMinutes + " minutes"
    };
}

export default definePlugin({
    name: "SmartAFK",
    description: "Mutes, deafens or disconnects you from voice after system inactivity, with optional restoration on return.",
    authors: [Devs.tazo, Devs.Dashno],
    settings,

    syncManualOverrides() {
        if (!pendingAction) return;
        try {
            if (!matchesVoiceState(pendingAction)) pendingAction = null;
        } catch {
            pendingAction = null;
        }
    },

    async executeReturnActions(token: number) {
        if (!isCurrent(token) || isRestoring) return;
        const action = pendingAction;
        pendingAction = null;
        if (!action) return;
        isRestoring = true;

        try {
            if (!matchesVoiceState(action)) return;
            if (action.kind === "disconnect") {
                if (!settings.store.autoRejoinOnReturn) return;
                const failure = getRejoinFailure(action.channelId);
                if (failure) {
                    notifyRejoinUnavailable(action.channelName, failure);
                    return;
                }
                const ok = await invokeAndVerify(token,
                    () => ChannelActions.selectVoiceChannel(action.channelId),
                    () => UserStore?.getCurrentUser()?.id === action.userId && hasRejoined(action.channelId), 5000);
                if (!isCurrent(token)) return;
                if (ok) showToast({ text: "SmartAFK: Welcome back! Rejoined " + action.channelName + "." });
                else notifyRejoinUnavailable(action.channelName, "The connection could not be verified.");
                return;
            }

            if (!settings.store.autoRestoreOnReturn) return;
            if (action.kind === "mute") {
                const ok = await invokeAndVerify(token,
                    () => MediaEngineActions.toggleSelfMute(),
                    () => UserStore?.getCurrentUser()?.id === action.userId && currentVoiceId() === action.channelId && MediaEngineStore.isSelfMute?.() === false);
                if (isCurrent(token)) {
                    showToast(ok ? { text: "SmartAFK: Welcome back! Mute removed." } : { text: "SmartAFK: Unmute could not be verified.", variant: "critical" });
                }
                return;
            }

            // Do not risk briefly opening a microphone that was manually muted.
            if (action.wasMuted) return;
            const ok = await invokeAndVerify(token,
                () => MediaEngineActions.toggleSelfDeaf(),
                () => UserStore?.getCurrentUser()?.id === action.userId && currentVoiceId() === action.channelId && MediaEngineStore.isSelfDeaf?.() === false);
            if (isCurrent(token)) {
                showToast(ok ? { text: "SmartAFK: Welcome back! Deafen removed." } : { text: "SmartAFK: Undeafen could not be verified.", variant: "critical" });
            }
        } catch {
            if (isCurrent(token)) showToast({ text: "SmartAFK: Return action could not be verified.", variant: "critical" });
        } finally {
            if (isCurrent(token)) isRestoring = false;
        }
    },

    handleUserReturn(token: number) {
        if (!isCurrent(token) || isConfirmationModalOpen || isRestoring) return;
        this.syncManualOverrides();
        const action = pendingAction;
        if (!action) return;

        if (action.kind === "disconnect") {
            if (!settings.store.autoRejoinOnReturn) {
                pendingAction = null;
                return;
            }
            const failure = getRejoinFailure(action.channelId);
            if (failure) {
                pendingAction = null;
                notifyRejoinUnavailable(action.channelName, failure);
                return;
            }
        } else if (!settings.store.autoRestoreOnReturn) {
            pendingAction = null;
            return;
        }

        if (action.kind === "deafen" && action.wasMuted) {
            pendingAction = null;
            showToast({ text: "SmartAFK: Undeafen manually to preserve your previous mute state." });
            return;
        }

        if (!settings.store.confirmOnReturn) {
            startTaskbarFlash();
            if (isSoundEnabled()) playReturnAlertChime();
            void this.executeReturnActions(token);
            return;
        }

        const text = action.kind === "disconnect"
            ? "rejoin " + action.channelName
            : action.kind === "mute" ? "unmute your microphone" : "undeafen your audio";
        const modalToken = ++confirmationToken;
        isConfirmationModalOpen = true;

        const finish = (confirmed: boolean) => {
            if (!isCurrent(token) || modalToken !== confirmationToken || !isConfirmationModalOpen) return;
            isConfirmationModalOpen = false;
            confirmationToken++;
            stopTaskbarFlash();
            if (confirmed) void this.executeReturnActions(token);
            else pendingAction = null;
        };

        try {
            openModal(modalProps => (
                <ConfirmModal
                    {...modalProps}
                    title="SmartAFK: Welcome Back!"
                    confirmText="Yes, I'm Back"
                    cancelText="No, Stay AFK"
                    variant="primary"
                    onConfirm={() => finish(true)}
                    onCancel={() => finish(false)}
                >
                    {"Activity was detected. Are you sure you want to " + text + "?"}
                </ConfirmModal>
            ), {
                modalKey: RETURN_MODAL_KEY,
                onCloseCallback: () => finish(false)
            });
            if (isConfirmationModalOpen) {
                startTaskbarFlash();
                if (isSoundEnabled()) playReturnAlertChime();
            }
        } catch {
            finish(false);
        }
    },

    async checkIdleStatus(token: number): Promise<number> {
        this.syncManualOverrides();
        if (isConfirmationModalOpen && !pendingAction) closeReturnModal();
        if (!pendingAction && !isRestoring && !currentVoiceId()) {
            previousIdleMs = null;
            triggeredForCurrentIdle = false;
            lastNormalCountdownSecond = null;
            return 1000;
        }

        const idleMs = await getSystemIdleMs();
        if (!isCurrent(token)) return 1000;
        this.syncManualOverrides();
        if (isConfirmationModalOpen && !pendingAction) closeReturnModal();

        if (idleMs === null) {
            lastNormalCountdownSecond = null;
            if (!idleUnavailableNotified && currentVoiceId()) {
                idleUnavailableNotified = true;
                showToast({ text: "SmartAFK: System idle detection is unavailable. AFK automation is paused.", variant: "critical" });
            }
            return 5000;
        }
        idleUnavailableNotified = false;
        const resumed = hasActivityResumed(idleMs, previousIdleMs);
        previousIdleMs = idleMs;
        if (isConfirmationModalOpen || isRestoring) return 500;

        if (resumed) {
            triggeredForCurrentIdle = false;
            lastNormalCountdownSecond = null;
            if (pendingAction) this.handleUserReturn(token);
            return pendingAction ? 500 : 1000;
        }

        const channelId = currentVoiceId();
        const action = settings.store.afkAction;
        if (!channelId || triggeredForCurrentIdle || !needsAfkAction(action, channelId)) {
            lastNormalCountdownSecond = null;
            return pendingAction ? 500 : 1000;
        }

        const { thresholdMs, countdownSec, lastSecondsAlert, timeLabel } = getValidatedDurations();
        const remainingWholeSec = Math.ceil((thresholdMs - idleMs) / 1000);

        if (idleMs < thresholdMs) {
            if (isSoundEnabled() && remainingWholeSec <= countdownSec) {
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
            return remainingWholeSec <= lastSecondsAlert ? 250 : remainingWholeSec <= countdownSec ? 500 : 1000;
        }

        triggeredForCurrentIdle = true;
        lastNormalCountdownSecond = null;
        if (!isCurrent(token) || currentVoiceId() !== channelId || !needsAfkAction(action, channelId)) return 1000;
        if (action !== "mute" && action !== "deafen" && action !== "disconnect") return 1000;

        const userId = UserStore?.getCurrentUser()?.id;
        if (!userId) return 1000;
        const target: PendingAction = {
            kind: action,
            userId,
            channelId,
            channelName: action === "disconnect" ? ChannelStore?.getChannel?.(channelId)?.name || "Unknown Channel" : "",
            wasMuted: action === "deafen" && MediaEngineStore.isSelfMute?.() === true
        };
        const ok = await invokeAndVerify(token, () => {
            if (action === "mute") return MediaEngineActions.toggleSelfMute();
            if (action === "deafen") return MediaEngineActions.toggleSelfDeaf();
            if (typeof ChannelActions?.disconnect === "function") return ChannelActions.disconnect();
            return ChannelActions.selectVoiceChannel(null);
        }, () => matchesVoiceState(target), action === "disconnect" ? 5000 : 1500);

        if (!isCurrent(token)) return 1000;
        if (!ok) {
            showToast({ text: "SmartAFK: AFK action could not be verified.", variant: "critical" });
            return 1000;
        }
        if (!matchesVoiceState(target)) return 1000;
        pendingAction = target;
        const verb = action === "mute" ? "Muted" : action === "deafen" ? "Deafened" : "Disconnected";
        showToast({ text: "SmartAFK: " + verb + " after " + timeLabel + " of inactivity." });
        if (isSoundEnabled()) playActionTriggeredSound();
        return 500;
    },

    start() {
        if (running) return;
        running = true;
        idleUnavailableNotified = false;
        const token = ++generation;
        previousIdleMs = null;
        pendingAction = null;
        triggeredForCurrentIdle = false;
        lastNormalCountdownSecond = null;
        isConfirmationModalOpen = false;
        isRestoring = false;
        window.addEventListener("focus", stopTaskbarFlash);

        const stores = [SelectedChannelStore, MediaEngineStore, VoiceStateStore, UserStore].filter(Boolean);
        const onVoiceChange = () => {
            if (!isCurrent(token) || !pendingAction) return;
            this.syncManualOverrides();
            if (!pendingAction) closeReturnModal();
        };
        for (const store of stores) store.addChangeListener(onVoiceChange);
        unsubscribeVoiceChanges = () => {
            for (const store of stores) store.removeChangeListener(onVoiceChange);
        };

        const tick = async () => {
            if (!isCurrent(token)) return;
            let delay = 1000;
            try {
                delay = await this.checkIdleStatus(token);
            } catch {
                // A missing Discord store must not trigger an AFK action.
                delay = 5000;
            }
            if (isCurrent(token)) checkTimer = setTimeout(tick, delay);
        };
        checkTimer = setTimeout(tick, 1000);
    },

    stop() {
        running = false;
        generation++;
        confirmationToken++;
        if (checkTimer !== null) clearTimeout(checkTimer);
        checkTimer = null;
        window.removeEventListener("focus", stopTaskbarFlash);
        stopTaskbarFlash();
        clearPreviewTimers();
        unsubscribeVoiceChanges?.();
        unsubscribeVoiceChanges = undefined;
        clearTimeout(audioSuspendTimer);
        audioSuspendTimer = undefined;

        if (sharedAudioContext && sharedAudioContext.state !== "closed") {
            sharedAudioContext.close().catch(() => {});
        }
        sharedAudioContext = null;
        masterGain = null;

        pendingAction = null;
        closeReturnModal();
        idleUnavailableNotified = false;
        previousIdleMs = null;
        isRestoring = false;
        triggeredForCurrentIdle = false;
        lastNormalCountdownSecond = null;
    }
});
