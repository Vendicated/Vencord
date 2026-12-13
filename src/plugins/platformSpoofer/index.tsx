/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 rfelk and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Devs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType } from "@utils/types";
import { findByProps } from "@webpack";

const IDENTIFY = 2;
const logger = new Logger("PlatformSpoofer");

const PLATFORMS = Object.freeze({
    windows: {
        label: "Windows",
        properties: {
            os: "Windows",
            browser: "Discord Client",
            device: "Desktop",
            os_version: "10.0.19045",
            os_arch: "x64",
            system_locale: "en-US",
        },
    },
    web: {
        label: "Web",
        properties: {
            os: "Windows",
            browser: "Discord Web",
            device: "",
            system_locale: "en-US",
        },
    },
    android: {
        label: "Android",
        properties: {
            os: "Android",
            browser: "Discord Android",
            device: "sdk_gphone64_x86_64",
            client_version: "126.21 - Stable",
            client_build_number: 126021,
            os_version: "13",
            os_sdk_version: "33",
            system_locale: "en-US",
        },
    },
    ios: {
        label: "iOS",
        properties: {
            os: "iOS",
            browser: "Discord iOS",
            device: "iPhone",
            system_locale: "en-US",
        },
    },
    vr: {
        label: "VR",
        properties: {
            os: "Windows",
            browser: "Discord VR",
            device: "Meta Quest 3",
            system_locale: "en-US",
        },
    },
});

type PlatformId = keyof typeof PLATFORMS;

function getSocket(): any | null {
    const Gateway = findByProps("getSocket");
    if (!Gateway || typeof Gateway.getSocket !== "function") return null;
    return Gateway.getSocket() ?? null;
}

function spoofData(op: number, data: any) {
    if (op !== IDENTIFY || !data?.properties) return data;

    const platform = PLATFORMS[settings.store.platform as PlatformId] ?? PLATFORMS.windows;
    return { ...data, properties: { ...data.properties, ...platform.properties } };
}

function wrapSend(send: Function) {
    return function (this: any, op: number, data: any, ...args: any[]) {
        return Reflect.apply(send, this, [op, spoofData(op, data), ...args]);
    };
}

const patchedSends: { target: any; original: Function; }[] = [];
const patchedProtoMethods: { target: any; name: string; original: Function; }[] = [];

function patchSocket(socket: any) {
    if (!socket || typeof socket.send !== "function" || socket.__psPatched) return;

    // Prefer patching the prototype so every future socket instance is covered
    let proto = Object.getPrototypeOf(socket);
    while (proto && proto !== Object.prototype) {
        if (Object.hasOwn(proto, "send")) {
            if (!proto.__psSendPatched) {
                patchedSends.push({ target: proto, original: proto.send });
                proto.send = wrapSend(proto.send);
                proto.__psSendPatched = true;
            }
            socket.__psPatched = true;
            return;
        }
        proto = Object.getPrototypeOf(proto);
    }

    // send is an own property - patch just this instance
    patchedSends.push({ target: socket, original: socket.send });
    socket.send = wrapSend(socket.send);
    socket.__psPatched = true;
}

// send is an own property set in the constructor, so a brand-new socket can
// send its Identify before our interval re-patches it. Wrapping the identify
// methods on the shared prototype guarantees the socket is patched first.
function patchProto(socket: any) {
    if (!socket) return;
    const proto = Object.getPrototypeOf(socket);
    if (!proto || proto === Object.prototype || proto.__psProtoPatched) return;

    for (const name of ["_doIdentify", "_doFastConnectIdentify"]) {
        const original = proto[name];
        if (typeof original !== "function") continue;
        patchedProtoMethods.push({ target: proto, name, original });
        proto[name] = function (this: any, ...args: any[]) {
            patchSocket(this);
            return Reflect.apply(original, this, args);
        };
    }
    proto.__psProtoPatched = true;
}

function patchAll() {
    const socket = getSocket();
    if (!socket) return;
    patchSocket(socket);
    patchProto(socket);
}

// Clearing sessionId makes the next connect take the Identify path instead of
// Resume, so the spoofed properties are sent again.
function forceReidentify() {
    const socket = getSocket();
    if (!socket) return;

    socket.sessionId = null;
    socket.seq = 0;
    try {
        socket.webSocket?.close();
    } catch (e) {
        logger.error("Failed to reconnect gateway:", e);
    }
}

function unpatchAll() {
    for (const { target, original } of patchedSends.splice(0)) {
        target.send = original;
        delete target.__psSendPatched;
        delete target.__psPatched;
    }
    for (const { target, name, original } of patchedProtoMethods.splice(0)) {
        target[name] = original;
        delete target.__psProtoPatched;
    }
}

const settings = definePluginSettings({
    platform: {
        type: OptionType.SELECT,
        description: "Platform to spoof as",
        restartNeeded: false,
        options: [
            { label: "Windows", value: "windows", default: true },
            { label: "Web", value: "web" },
            { label: "Android", value: "android" },
            { label: "iOS", value: "ios" },
            { label: "VR", value: "vr" },
        ],
        onChange: () => forceReidentify(),
    },
});

let patchTimer: ReturnType<typeof setInterval> | null = null;

function init() {
    patchAll();

    const socket = getSocket();
    // The fast-connect Identify is sent before plugins start, so force one
    // fresh Identify now that send is patched.
    if (socket && !socket.__psReidentified && socket.sessionId) {
        socket.__psReidentified = true;
        forceReidentify();
    }

    const Gateway = findByProps("getSocket");
    try {
        Gateway?.addChangeListener?.(() => patchAll());
    } catch { }

    if (!patchTimer) {
        patchTimer = setInterval(patchAll, 500);
    }
}

export default definePlugin({
    name: "PlatformSpoofer",
    description: "Spoof the platform other users see you on by modifying the Identify payload",
    tags: ["Privacy"],
    authors: [Devs.rfelk],
    settings,
    patches: [],

    start() {
        init();
    },

    stop() {
        if (patchTimer) {
            clearInterval(patchTimer);
            patchTimer = null;
        }
        unpatchAll();

        const socket = getSocket();
        if (socket) {
            delete socket.__psReidentified;
            delete socket.__psPatched;
        }
        // Restore the real platform with a fresh Identify
        forceReidentify();
        logger.info("Unloaded.");
    },
});
