/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

const AUDIO_RESUME_MAX_DELAY_MS = 250;

type Note = [frequency: number, harmonic: number, duration: number, offset?: number];

const sounds = {
    tick: [[587.33, 2, 0.17]],
    fastTick: [[659.25, 1.5, 0.13]],
    action: [[659.25, 1.5, 0.22], [440, 2, 0.32, 0.13]],
    returned: [[440, 1.5, 0.24], [554.37, 1.5, 0.24, 0.095], [659.25, 1.5, 0.24, 0.19], [880, 1.5, 0.42, 0.285]]
} satisfies Record<string, Note[]>;

export type Sound = keyof typeof sounds;

let sharedAudioContext: AudioContext | null = null;
let masterGain: GainNode | null = null;
let audioSuspendTimer: ReturnType<typeof setTimeout> | undefined;
let resumingAudioContext: AudioContext | undefined;
let waitingNotes: { notes: Note[]; requestedAt: number; } | undefined;

function getAudioContext(): AudioContext | null {
    if (sharedAudioContext && sharedAudioContext.state !== "closed") return sharedAudioContext;
    let context: AudioContext | undefined;
    try {
        context = new AudioContext();
        const gain = context.createGain();
        gain.connect(context.destination);
        masterGain = gain;
        sharedAudioContext = context;
        return context;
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

export function playSound(sound: Sound, getVolumePercent: () => number) {
    const volume = getVolumePercent();
    if (volume === 0) return;
    const notes = sounds[sound];

    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === "running") {
        waitingNotes = undefined;
        resetAudioSuspendTimer(ctx);
        scheduleNotes(ctx, notes, volume);
        return;
    }

    waitingNotes = { notes, requestedAt: performance.now() };
    if (resumingAudioContext === ctx) return;
    resumingAudioContext = ctx;
    void ctx.resume().then(() => {
        if (sharedAudioContext !== ctx || ctx.state !== "running") return;
        resetAudioSuspendTimer(ctx);
        const pending = waitingNotes;
        const currentVolume = getVolumePercent();
        if (pending && currentVolume > 0 && performance.now() - pending.requestedAt <= AUDIO_RESUME_MAX_DELAY_MS) {
            scheduleNotes(ctx, pending.notes, currentVolume);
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

function scheduleNotes(ctx: AudioContext, notes: Note[], volume: number) {
    const gain = masterGain;
    if (!gain) return;
    try {
        const now = ctx.currentTime;
        gain.gain.setValueAtTime(volume / 100, now);
        for (const [frequency, harmonic, duration, offset = 0] of notes) {
            playWarmHarmonicNote(ctx, now + offset, frequency, harmonic, duration, gain);
        }
    } catch {
        // Audio failure must not interrupt voice actions.
    }
}

export function updateVolume(volume: number) {
    if (masterGain && sharedAudioContext) {
        masterGain.gain.setValueAtTime(volume / 100, sharedAudioContext.currentTime);
    }
    if (volume === 0) waitingNotes = undefined;
}

export function closeAudio() {
    clearTimeout(audioSuspendTimer);
    audioSuspendTimer = undefined;
    waitingNotes = undefined;
    resumingAudioContext = undefined;

    if (sharedAudioContext && sharedAudioContext.state !== "closed") {
        sharedAudioContext.close().catch(() => {});
    }
    sharedAudioContext = null;
    masterGain = null;
}
