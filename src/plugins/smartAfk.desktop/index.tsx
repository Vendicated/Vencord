/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { Devs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import { sleep } from "@utils/misc";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";
import { ChannelType } from "@vencord/discord-types/enums";
import { findByPropsLazy } from "@webpack";
import { ChannelStore, closeModal, ConfirmModal, MediaEngineStore, openModal, PermissionsBits, PermissionStore, SelectedChannelStore, showToast, UserStore, VoiceStateStore } from "@webpack/common";

const MediaEngineActions = findByPropsLazy("toggleSelfMute", "toggleSelfDeaf");
const DisconnectActions = findByPropsLazy("selectVoiceChannel", "disconnect");
const ChannelActions = findByPropsLazy("selectVoiceChannel", "selectChannel");
const RETURN_MODAL_KEY = "SmartAFKReturn";
const logger = new Logger("SmartAFK");

const Native = VencordNative.pluginHelpers.SmartAFK as PluginNative<typeof import("./native")>;

const ALLOWED_IDLE_MINUTES = [5, 10, 15, 20, 25, 30];
const COUNTDOWN_MIN_SECONDS = 15;
const COUNTDOWN_MAX_SECONDS = 30;
const FAST_COUNTDOWN_LAST_SECONDS = 5;
const AUDIO_RESUME_MAX_DELAY_MS = 250;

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

function getVolumePercent(): number {
    const raw = Number(settings.store.soundVolume);
    return Number.isFinite(raw) ? Math.max(0, Math.min(100, Math.round(raw))) : 80;
}

function isSoundEnabled(): boolean {
    return getVolumePercent() > 0;
}

let previewTimers: ReturnType<typeof setTimeout>[] = [];

function clearPreviewTimers() {
    for (const timer of previewTimers) clearTimeout(timer);
    previewTimers = [];
}

function playCountdownPreviewSequence() {
    clearPreviewTimers();
    if (!isSoundEnabled()) {
        showToast({ text: "SmartAFK: Sound volume is at 0% (Off). Increase volume to 1% or higher to enable sounds." });
        return;
    }

    playNormalCountdownTick();
    previewTimers = [
        setTimeout(playNormalCountdownTick, 650),
        setTimeout(playFastCountdownTick, 1300),
        setTimeout(playFastCountdownTick, 1550),
        setTimeout(playFastCountdownTick, 1800),
        setTimeout(playActionTriggeredSound, 2150)
    ];
}

const settings = definePluginSettings({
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
                waitingNotes = undefined;
            }
        }
    },
    soundPreview: {
        type: OptionType.COMPONENT,
        description: "Preview the balanced countdown and return alert sounds at your selected volume",
        component: () => (
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                <Button onClick={playCountdownPreviewSequence}>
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
    mutedAfterDeafen?: boolean;
};

let pendingAction: PendingAction | null = null;
let triggeredForCurrentIdle = false;
let lastNormalCountdownSecond: number | null = null;
let previousIdleMs: number | null = null;
let sharedAudioContext: AudioContext | null = null;
let masterGain: GainNode | null = null;
let audioSuspendTimer: ReturnType<typeof setTimeout> | undefined;
let resumingAudioContext: AudioContext | undefined;
let waitingNotes: { notes: Note[]; requestedAt: number; } | undefined;
let idleReadPending = false;
let unsubscribeVoiceChanges: (() => void) | undefined;
let observeVoiceTransition: (() => void) | undefined;
let voiceContextVersion = 0;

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
    if (sharedAudioContext && sharedAudioContext.state !== "closed") return sharedAudioContext;
    let context: AudioContext | undefined;
    try {
        context = new AudioContext();
        const gain = context.createGain();
        gain.connect(context.destination);
        masterGain = gain;
        return sharedAudioContext = context;
    } catch {
        context?.close().catch(() => {});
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
    if (!ctx) return;
    if (ctx.state === "running") {
        waitingNotes = undefined;
        resetAudioSuspendTimer(ctx);
        scheduleNotes(ctx, notes);
        return;
    }

    waitingNotes = { notes, requestedAt: performance.now() };
    if (resumingAudioContext === ctx) return;
    resumingAudioContext = ctx;
    void ctx.resume().then(() => {
        if (sharedAudioContext !== ctx || ctx.state !== "running") return;
        resetAudioSuspendTimer(ctx);
        const pending = waitingNotes;
        if (pending && isSoundEnabled() && performance.now() - pending.requestedAt <= AUDIO_RESUME_MAX_DELAY_MS) {
            scheduleNotes(ctx, pending.notes);
        }
    }).catch(() => {}).finally(() => {
        if (resumingAudioContext !== ctx) return;
        resumingAudioContext = undefined;
        waitingNotes = undefined;
    });
}

function resetAudioSuspendTimer(ctx: AudioContext) {
    clearTimeout(audioSuspendTimer);
    audioSuspendTimer = setTimeout(() => {
        if (ctx.state === "running") ctx.suspend().catch(() => {});
    }, 10000);
}

function scheduleNotes(ctx: AudioContext, notes: Note[]) {
    const gain = masterGain;
    if (!gain) return;
    try {
        const now = ctx.currentTime;
        gain.gain.setValueAtTime(getVolumePercent() / 100, now);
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
    playNotes([
        [440, 1.5, 0.24],
        [554.37, 1.5, 0.24, 0.095],
        [659.25, 1.5, 0.24, 0.19],
        [880, 1.5, 0.42, 0.285]
    ]);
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

async function invokeAndVerify(
    token: number,
    action: PendingAction,
    invoke: () => unknown,
    restoring: boolean,
    onVerified: () => void
): Promise<"verified" | "failed" | "cancelled"> {
    if (!isCurrent(token)) return "cancelled";

    let progress: boolean[] = [];
    let cancelled = false;
    const observe = () => {
        if (cancelled) return;
        try {
            const next = readVoiceProgress(action, restoring);
            // Once a store reaches the target, going back invalidates this operation.
            if (!next || progress.some((reached, i) => reached && !next[i])) {
                cancelled = true;
                return;
            }
            progress = next;
        } catch {
            cancelled = true;
        }
    };

    observeVoiceTransition = observe;
    try {
        observe();
        if (cancelled || progress.some(Boolean)) return "cancelled";

        let completed = false;
        let rejected = false;
        Promise.resolve(invoke()).then(() => { completed = true; }, () => { rejected = true; });
        const timeoutMs = action.kind === "disconnect" ? 5000 : 1500;
        const deadline = performance.now() + timeoutMs;
        while (isCurrent(token) && !cancelled && !rejected && performance.now() <= deadline) {
            observe();
            if (!cancelled && completed && progress.every(Boolean)) {
                onVerified();
                return "verified";
            }
            await sleep(50);
        }
    } catch {
        // Never report or restore an unverified action.
    } finally {
        if (observeVoiceTransition === observe) observeVoiceTransition = undefined;
    }
    return cancelled || !isCurrent(token) ? "cancelled" : "failed";
}

function currentVoiceId() {
    return SelectedChannelStore.getVoiceChannelId();
}

function readVoiceProgress(action: PendingAction, restoring: boolean): boolean[] | null {
    if (UserStore.getCurrentUser()?.id !== action.userId) return null;
    const channelId = currentVoiceId();
    if (action.kind === "disconnect") {
        if (channelId && channelId !== action.channelId) return null;
        // Discord may update the selection and voice membership in either order.
        const inVoice = VoiceStateStore.getVoiceStateForChannel(action.channelId, action.userId)?.channelId === action.channelId;
        return [Boolean(channelId) === restoring, inVoice === restoring];
    }
    if (channelId !== action.channelId) return null;

    const muted = MediaEngineStore.isSelfMute?.();
    const deafened = MediaEngineStore.isSelfDeaf?.();
    if (typeof muted !== "boolean" || typeof deafened !== "boolean") return null;
    if (action.kind === "mute") return deafened ? null : [muted !== restoring];
    if (restoring) return deafened && muted !== action.mutedAfterDeafen ? null : [!deafened];
    if (!deafened) return muted === action.wasMuted ? [false] : null;
    action.mutedAfterDeafen ??= muted;
    return muted === action.mutedAfterDeafen ? [true] : null;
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
    return MediaEngineStore.isSelfDeaf?.() === true
        && MediaEngineStore.isSelfMute?.() === action.mutedAfterDeafen;
}

function getRejoinFailure(channelId: string): string | null {
    try {
        const channel = ChannelStore?.getChannel?.(channelId);
        if (!channel) return "The channel no longer exists or cannot be accessed.";
        if (channel.type !== ChannelType.GUILD_VOICE) return "Automatic rejoin is supported only for server voice channels.";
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
    showToast({ text: `SmartAFK: Unable to rejoin ${channelName}. ${reason}`, variant: "critical" });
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
                return typeof DisconnectActions?.disconnect === "function";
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
        thresholdMs: idleSeconds * 1000,
        countdownSec: Math.min(countdownSec, idleSeconds),
        timeLabel: `${idleMinutes} minutes`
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
                const result = await invokeAndVerify(token, action,
                    () => ChannelActions.selectVoiceChannel(action.channelId),
                    true, () => showToast({ text: `SmartAFK: Welcome back! Rejoined ${action.channelName}.` }));
                if (isCurrent(token) && result === "failed") {
                    notifyRejoinUnavailable(action.channelName, "The connection could not be verified.");
                }
                return;
            }

            if (!settings.store.autoRestoreOnReturn) return;
            if (action.kind === "mute") {
                const result = await invokeAndVerify(token, action,
                    () => MediaEngineActions.toggleSelfMute(),
                    true, () => showToast({ text: "SmartAFK: Welcome back! Mute removed." }));
                if (isCurrent(token) && result === "failed") {
                    showToast({ text: "SmartAFK: Unmute could not be verified.", variant: "critical" });
                }
                return;
            }

            // Do not risk briefly opening a microphone that was manually muted.
            if (action.wasMuted) return;
            const result = await invokeAndVerify(token, action,
                () => MediaEngineActions.toggleSelfDeaf(),
                true, () => showToast({ text: "SmartAFK: Welcome back! Deafen removed." }));
            if (isCurrent(token) && result === "failed") {
                showToast({ text: "SmartAFK: Undeafen could not be verified.", variant: "critical" });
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
            ? `rejoin ${action.channelName}`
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
                    {`Activity was detected. Are you sure you want to ${text}?`}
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

        const contextVersion = voiceContextVersion;
        const userBeforeRead = UserStore.getCurrentUser()?.id;
        const channelBeforeRead = currentVoiceId();
        const idleMs = await getSystemIdleMs();
        if (!isCurrent(token)) return 1000;
        if (contextVersion !== voiceContextVersion
            || userBeforeRead !== UserStore.getCurrentUser()?.id
            || channelBeforeRead !== currentVoiceId()) {
            lastNormalCountdownSecond = null;
            return 1000;
        }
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

        const { thresholdMs, countdownSec, timeLabel } = getValidatedDurations();
        const remainingWholeSec = Math.ceil((thresholdMs - idleMs) / 1000);

        if (idleMs < thresholdMs) {
            if (isSoundEnabled() && remainingWholeSec <= countdownSec) {
                if (remainingWholeSec <= FAST_COUNTDOWN_LAST_SECONDS) {
                    lastNormalCountdownSecond = null;
                    playFastCountdownTick();
                } else if (remainingWholeSec !== lastNormalCountdownSecond) {
                    lastNormalCountdownSecond = remainingWholeSec;
                    playNormalCountdownTick();
                }
            } else {
                lastNormalCountdownSecond = null;
            }
            return remainingWholeSec <= FAST_COUNTDOWN_LAST_SECONDS ? 250 : remainingWholeSec <= countdownSec ? 500 : 1000;
        }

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
        const result = await invokeAndVerify(token, target, () => {
            triggeredForCurrentIdle = true;
            if (action === "mute") return MediaEngineActions.toggleSelfMute();
            if (action === "deafen") return MediaEngineActions.toggleSelfDeaf();
            return DisconnectActions.disconnect();
        }, false, () => { pendingAction = target; });

        if (!isCurrent(token)) return 1000;
        if (result === "failed") {
            showToast({ text: "SmartAFK: AFK action could not be verified.", variant: "critical" });
        }
        if (pendingAction !== target) return 1000;
        const verb = action === "mute" ? "Muted" : action === "deafen" ? "Deafened" : "Disconnected";
        showToast({ text: `SmartAFK: ${verb} after ${timeLabel} of inactivity.` });
        if (isSoundEnabled()) playActionTriggeredSound();
        return 500;
    },

    start() {
        if (running) return;
        const stores = [SelectedChannelStore, MediaEngineStore, VoiceStateStore, UserStore];
        if (stores.some(store => !store)) throw new Error("Discord voice stores are unavailable.");
        let lastUserId = UserStore.getCurrentUser()?.id;
        let lastChannelId = currentVoiceId();
        idleUnavailableNotified = false;
        const token = ++generation;
        previousIdleMs = null;
        pendingAction = null;
        triggeredForCurrentIdle = false;
        lastNormalCountdownSecond = null;
        isConfirmationModalOpen = false;
        isRestoring = false;
        const onVoiceChange = () => {
            if (!isCurrent(token)) return;
            observeVoiceTransition?.();
            try {
                const userId = UserStore.getCurrentUser()?.id;
                const channelId = currentVoiceId();
                if (userId !== lastUserId || channelId !== lastChannelId) {
                    voiceContextVersion++;
                    lastUserId = userId;
                    lastChannelId = channelId;
                }
            } catch {
                voiceContextVersion++;
            }
            this.syncManualOverrides();
            if (isConfirmationModalOpen && !pendingAction) closeReturnModal();
        };

        const subscribed: typeof stores = [];
        unsubscribeVoiceChanges = () => {
            for (const store of subscribed) store.removeChangeListener(onVoiceChange);
        };
        try {
            for (const store of stores) {
                store.addChangeListener(onVoiceChange);
                subscribed.push(store);
            }
            window.addEventListener("focus", stopTaskbarFlash);
        } catch (error) {
            unsubscribeVoiceChanges();
            unsubscribeVoiceChanges = undefined;
            throw error;
        }
        running = true;

        let pollFailed = false;
        const tick = async () => {
            if (!isCurrent(token)) return;
            let delay = 1000;
            try {
                delay = await this.checkIdleStatus(token);
                pollFailed = false;
            } catch (error) {
                if (isCurrent(token) && !pollFailed) logger.warn("Could not check the voice state.", error);
                pollFailed = true;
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
        observeVoiceTransition = undefined;
        clearTimeout(audioSuspendTimer);
        audioSuspendTimer = undefined;
        waitingNotes = undefined;
        resumingAudioContext = undefined;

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
