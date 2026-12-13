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
    windows: { label: "Windows", browser: "Discord Client" },
    web: { label: "Web", browser: "Discord Web" },
    android: { label: "Android", browser: "Discord Android" },
    ios: { label: "iOS", browser: "Discord iOS" },
    xbox: { label: "Xbox", browser: "Discord Embedded" },
    playstation: { label: "PlayStation", browser: "Discord Embedded" },
    vr: { label: "VR", browser: "Discord VR" },
});

type PlatformId = keyof typeof PLATFORMS;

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
            { label: "Xbox", value: "xbox" },
            { label: "PlayStation", value: "playstation" },
            { label: "VR", value: "vr" },
        ],
        onChange: () => reconnect(),
    },
});

let socket: any = null;
let originalSend: Function | null = null;

function getSocket(): any | null {
    const Gateway = findByProps("getSocket");
    if (!Gateway || typeof Gateway.getSocket !== "function") return null;
    return Gateway.getSocket() ?? null;
}

const patchedSendImpl = function (this: any, op: number, data: any, ...args: any[]) {
    if (op === IDENTIFY && data?.properties) {
        const { browser } = PLATFORMS[settings.store.platform as PlatformId];

        if (data.properties.browser !== browser) {
            data = { ...data, properties: { ...data.properties, browser } };
        }
    }

    return Reflect.apply(originalSend!, this, [op, data, ...args]);
};

function reconnect() {
    const current = getSocket();
    if (!current) return false;

    current.sessionId = null;
    current.seq = 0;

    const ws = current.webSocket;
    if (ws && ws.readyState < WebSocket.CLOSING) {
        ws.close(1000);
        return true;
    }

    return false;
}

function unpatchSocket() {
    if (socket && socket.send !== originalSend) {
        socket.send = originalSend;
    }
    socket = null;
    originalSend = null;
}

let started = false;

function init() {
    socket = getSocket();
    if (!socket || typeof socket.send !== "function") {
        logger.warn("Gateway socket not found yet, retrying in 3s...");
        setTimeout(() => {
            if (started) init();
        }, 3000);
        return;
    }

    if (socket.send === patchedSendImpl) {
        reconnect();
        return;
    }

    originalSend = socket.send;
    socket.send = patchedSendImpl;

    logger.info(`Loaded. Spoofing as ${PLATFORMS[settings.store.platform as PlatformId].label}.`);
}

export default definePlugin({
    name: "PlatformSpoofer",
    description: "Spoof the platform other users see you on by modifying the Identify payload",
    tags: ["Privacy"],
    authors: [Devs.rfelk],
    settings,
    patches: [],

    start() {
        started = true;
        init();
    },

    stop() {
        started = false;
        unpatchSocket();
        reconnect();
        logger.info("Unloaded.");
    },
});
