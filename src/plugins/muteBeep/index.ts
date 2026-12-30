/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Devs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin, { makeRange, OptionType } from "@utils/types";
import { MediaEngineStore, SelectedChannelStore, showToast } from "@webpack/common";

const logger = new Logger("MuteBeep");

const slider = (description: string, defaultValue: number, markers: number[]) =>
    ({ type: OptionType.SLIDER as const, description, default: defaultValue, markers, stickToMarkers: false });

const settings = definePluginSettings({
    threshold: slider("Detection threshold in dB (lower = more sensitive)", -40, makeRange(-70, -10, 10)),
    minDuration: slider("Sound needed before beeping, in ms (filters out keyboard clicks)", 150, makeRange(50, 500, 50)),
    cooldown: slider("Minimum delay between two beeps, in seconds", 1.5, [0.5, 1, 1.5, 2, 3, 5]),
    volume: slider("Beep volume, in %", 30, makeRange(0, 100, 10)),
    beepWhenDeafened: {
        type: OptionType.BOOLEAN,
        description: "Also beep while deafened",
        default: true
    }
});

interface Session {
    key: string; // devices in use, to restart when they change
    context: AudioContext;
    stream?: MediaStream;
}

let session: Session | undefined;

// Discord and the browser use different device IDs, so devices are matched by name
function findDeviceId(devices: MediaDeviceInfo[], kind: MediaDeviceKind, name?: string) {
    return name && devices.find(d =>
        d.kind === kind && d.deviceId !== "default" && d.deviceId !== "communications" && d.label.includes(name)
    )?.deviceId;
}

// two short notes, with small volume ramps to avoid clicks
function beep(context: AudioContext) {
    const volume = settings.store.volume / 100;

    for (const delay of [0, 0.15]) {
        const time = context.currentTime + delay;
        const note = context.createOscillator();
        const gain = context.createGain();

        note.frequency.value = 880;
        gain.gain.setValueAtTime(0, time);
        gain.gain.linearRampToValueAtTime(volume, time + 0.01);
        gain.gain.setValueAtTime(volume, time + 0.08);
        gain.gain.linearRampToValueAtTime(0, time + 0.09);

        note.connect(gain).connect(context.destination);
        note.start(time);
        note.stop(time + 0.1);
    }
}

// ScriptProcessor rather than setInterval: Chromium can throttle timers in background windows, not audio
function detectVoice(context: AudioContext, stream: MediaStream) {
    const processor = context.createScriptProcessor(2048, 1, 1);
    let loudMs = 0;
    let nextBeep = 0;

    processor.onaudioprocess = ({ inputBuffer }) => {
        const { threshold, minDuration, cooldown } = settings.store;
        const samples = inputBuffer.getChannelData(0);
        const db = 10 * Math.log10(samples.reduce((sum, s) => sum + s * s, 0) / samples.length);
        const blockMs = inputBuffer.duration * 1000;

        loudMs = Math.max(0, Math.min(loudMs + (db >= threshold ? blockMs : -blockMs), minDuration));
        if (loudMs < minDuration || context.currentTime < nextBeep) return;

        loudMs = 0;
        nextBeep = context.currentTime + cooldown;
        beep(context);
    };

    // the processor only runs while connected to the output, where it stays silent
    context.createMediaStreamSource(stream).connect(processor).connect(context.destination);
}

async function startSession(key: string) {
    const current: Session = session = { key, context: new AudioContext() };
    const { context } = current;
    const inputName = MediaEngineStore.getInputDevices()[MediaEngineStore.getInputDeviceId()]?.name;
    const outputName = MediaEngineStore.getOutputDevices()[MediaEngineStore.getOutputDeviceId()]?.name;

    try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const inputId = findDeviceId(devices, "audioinput", inputName);
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
                deviceId: inputId ? { exact: inputId } : undefined,
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: false // it would amplify background noise
            }
        });

        // unmuted while the microphone was opening
        if (session !== current) return stream.getTracks().forEach(t => t.stop());
        current.stream = stream;

        const outputId = findDeviceId(devices, "audiooutput", outputName);
        if (outputId) (context as any).setSinkId(outputId).catch((e: unknown) => logger.warn("Could not use the output device", e));
        context.resume();
        detectVoice(context, stream);

        // microphone unplugged: start over
        stream.getAudioTracks()[0].onended = () => {
            stopSession();
            sync();
        };
    } catch (e) {
        if (session !== current) return;
        // the session is kept, so there is no retry until the mute state or the devices change
        logger.error("Could not listen to the microphone", e);
        showToast({ text: "MuteBeep: could not listen to your microphone", variant: "critical" });
    }
}

function stopSession() {
    session?.stream?.getTracks().forEach(t => t.stop());
    session?.context.close();
    session = undefined;
}

// starts, restarts or stops listening to match Discord's current state
function sync() {
    const muted = MediaEngineStore.isSelfDeaf() ? settings.store.beepWhenDeafened : MediaEngineStore.isSelfMute();
    const key = muted && SelectedChannelStore.getVoiceChannelId()
        ? `${MediaEngineStore.getInputDeviceId()}|${MediaEngineStore.getOutputDeviceId()}`
        : undefined;

    if (key === session?.key) return;
    stopSession();
    if (key) startSession(key);
}

export default definePlugin({
    name: "MuteBeep",
    description: "Beeps in your headphones when you talk while muted, like TeamSpeak",
    authors: [Devs.abwii],
    tags: ["Voice", "Utility"],
    settings,

    start() {
        MediaEngineStore.addChangeListener(sync);
        SelectedChannelStore.addChangeListener(sync);
        sync();
    },

    stop() {
        MediaEngineStore.removeChangeListener(sync);
        SelectedChannelStore.removeChangeListener(sync);
        stopSession();
    }
});
