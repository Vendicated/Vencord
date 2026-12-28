/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { CspPolicies } from "@main/csp";
import { RendererSettings } from "@main/settings";
import { EXTENSION_CACHE_DIR } from "@main/utils/constants";
import { loadExtension } from "@main/utils/extensions";
import { app, type WebFrameMain, webFrameMain } from "electron";
import playerFilter from "file://playerFilter.js?minify";
import recoverEmbed from "file://recoverEmbed.js?minify";
import { mkdir, writeFile } from "fs/promises";
import { join } from "path";

const youtubeEmbed = /^https:\/\/www\.youtube(?:-nocookie)?\.com\/embed\//;
const youtubeVideoEmbed = new RegExp(`${youtubeEmbed.source}[\\w-]{11}(?:[?#]|$)`);

function isFeatureEnabled(feature: "fixBlockedEmbeds" | "blockAds") {
    const { BetterYouTubeEmbeds, FixYoutubeEmbeds, YoutubeAdblock } = RendererSettings.plain.plugins ?? {};
    if (BetterYouTubeEmbeds) {
        return BetterYouTubeEmbeds.enabled && BetterYouTubeEmbeds[feature] !== false;
    }

    // old plugins before merge
    return !!(FixYoutubeEmbeds?.enabled || YoutubeAdblock?.enabled);
}

function runScript(frame: WebFrameMain, script: string) {
    frame.executeJavaScript(script).catch(error => {
        if (!frame.detached) {
            console.error("BetterYouTubeEmbeds: Failed to run embed script", error);
        }
    });
}

// The player captures fetch and JSON.parse before dom-ready, so the filter must run at document start.
// Only an extension content script can do that in cross-origin iframes without node integration or a debugger.
async function loadAdblockExtension() {
    const extensionDir = join(EXTENSION_CACHE_DIR, "BetterYouTubeEmbeds");
    const manifest = {
        manifest_version: 3,
        name: "Vencord BetterYouTubeEmbeds",
        version: "1.0.0",
        content_scripts: [{
            matches: [
                "https://www.youtube.com/embed/*",
                "https://www.youtube-nocookie.com/embed/*"
            ],
            js: ["playerFilter.js"],
            run_at: "document_start",
            all_frames: true,
            world: "MAIN"
        }]
    };

    await mkdir(extensionDir, { recursive: true });
    await writeFile(join(extensionDir, "manifest.json"), JSON.stringify(manifest));
    await writeFile(join(extensionDir, "playerFilter.js"), playerFilter);

    await app.whenReady();
    await loadExtension(extensionDir);
}

if (isFeatureEnabled("blockAds")) {
    loadAdblockExtension().catch(error => {
        console.error("BetterYouTubeEmbeds: Failed to load ad blocking extension", error);
    });
}

if (isFeatureEnabled("fixBlockedEmbeds")) {
    CspPolicies["https://www.youtube-nocookie.com/embed/"] = ["frame-src"];

    app.on("browser-window-created", (_, win) => {
        win.webContents.on("did-frame-finish-load", (_, isMainFrame, processId, routingId) => {
            if (isMainFrame) {
                return;
            }

            const frame = webFrameMain.fromId(processId, routingId);
            if (frame && youtubeVideoEmbed.test(frame.url)) {
                runScript(frame, recoverEmbed);
            }
        });
    });
}
