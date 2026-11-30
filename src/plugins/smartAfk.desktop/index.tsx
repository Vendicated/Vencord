/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Devs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import { sleep } from "@utils/misc";
import definePlugin, { type PluginNative } from "@utils/types";
import { ChannelType } from "@vencord/discord-types/enums";
import { findByPropsLazy } from "@webpack";
import { ChannelStore, closeModal, ConfirmModal, MediaEngineStore, openModal, PermissionsBits, PermissionStore, SelectedChannelStore, showToast, UserStore, VoiceStateStore } from "@webpack/common";

import { clearPreviewTimers, getValidatedDurations, isSoundEnabled, playAlert, settings } from "./settings";
import { closeAudio } from "./sounds";

const MediaEngineActions = findByPropsLazy("toggleSelfMute", "toggleSelfDeaf");
const DisconnectActions = findByPropsLazy("selectVoiceChannel", "disconnect");
const ChannelActions = findByPropsLazy("selectVoiceChannel", "selectChannel");
const RETURN_MODAL_KEY = "SmartAFKReturn";
const logger = new Logger("SmartAFK");

const Native = VencordNative.pluginHelpers.SmartAFK as PluginNative<typeof import("./native")>;

const FAST_COUNTDOWN_LAST_SECONDS = 5;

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

export default definePlugin({
    name: "SmartAFK",
    description: "Mutes, deafens or disconnects you from voice after system inactivity, with optional restoration on return.",
    authors: [Devs.tazo, Devs.Dashno],
    tags: ["Voice", "Activity"],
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
            playAlert("returned");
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
                playAlert("returned");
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
                    playAlert("fastTick");
                } else if (remainingWholeSec !== lastNormalCountdownSecond) {
                    lastNormalCountdownSecond = remainingWholeSec;
                    playAlert("tick");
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
        playAlert("action");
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
        closeAudio();

        pendingAction = null;
        closeReturnModal();
        idleUnavailableNotified = false;
        previousIdleMs = null;
        isRestoring = false;
        triggeredForCurrentIdle = false;
        lastNormalCountdownSecond = null;
    }
});
