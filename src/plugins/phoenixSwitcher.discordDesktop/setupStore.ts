/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 PhoenixSwitcher contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { lstat, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

interface SetupRequest {
    schemaVersion: 1;
    token: string;
    discordRoot: string;
    expiresAt: number;
    ownerPid: number;
}

const stages = new Set(["starting", "installing", "ready", "failed"]);

export function createSetupStore(directory: string, discordRoot: string) {
    let active: SetupRequest | undefined;
    let claiming = false;
    const requestPath = join(directory, "request.json");
    const claimedPath = (token: string) => join(directory, `request.${token}.claimed.json`);
    const sameRoot = async (a: string, b: string) => {
        try {
            const [first, second] = await Promise.all([realpath(a), realpath(b)]);
            return process.platform === "win32" ? first.toLowerCase() === second.toLowerCase() : first === second;
        } catch {
            return false;
        }
    };

    const isActive = async (token: string) => {
        if (!active || active.token !== token || active.expiresAt <= Date.now()) return false;
        try {
            process.kill(active.ownerPid, 0);
            return (await lstat(claimedPath(token))).isFile();
        } catch {
            return false;
        }
    };
    const report = async (token: string, stage: string, message: string) => {
        if (!stages.has(stage) || typeof message !== "string" || message.length > 1000 || !await isActive(token)) {
            throw new Error("Invalid or inactive Phoenix setup status.");
        }
        const temporary = join(directory, `status.${token}.tmp`);
        await writeFile(temporary, JSON.stringify({ schemaVersion: 1, token, stage, message }), { mode: 0o600 });
        await rename(temporary, join(directory, "status.json"));
    };
    return {
        async claim() {
            if (active || claiming) return null;
            claiming = true;
            try {
                let info;
                try {
                    info = await lstat(requestPath);
                } catch (error) {
                    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
                    throw error;
                }
                if (!info.isFile() || info.size > 4096) throw new Error("Invalid Phoenix setup request file.");
                const request = JSON.parse(await readFile(requestPath, "utf8")) as SetupRequest;
                if (!request || request.schemaVersion !== 1 || typeof request.token !== "string" || !/^[a-f0-9]{32}$/.test(request.token)
                    || typeof request.discordRoot !== "string" || !isAbsolute(request.discordRoot) || !await sameRoot(resolve(request.discordRoot), resolve(discordRoot))
                    || !Number.isSafeInteger(request.expiresAt) || request.expiresAt <= Date.now()
                    || request.expiresAt > Date.now() + 30 * 60 * 1000
                    || !Number.isSafeInteger(request.ownerPid) || request.ownerPid <= 0 || request.ownerPid > 0xFFFFFFFF) {
                    throw new Error("Phoenix setup request is expired or belongs to a different Discord installation.");
                }
                try {
                    process.kill(request.ownerPid, 0);
                } catch {
                    throw new Error("The Phoenix setup installer is no longer running.");
                }
                try {
                    await rename(requestPath, claimedPath(request.token));
                } catch (error) {
                    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
                    throw error;
                }
                active = request;
                await report(request.token, "starting", "PhoenixSwitcher connected to the installer.");
                return { token: request.token };
            } finally {
                claiming = false;
            }
        },
        isActive,
        report
    };
}
