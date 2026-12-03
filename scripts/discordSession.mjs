/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";

import puppeteer from "puppeteer-core";

async function registerBundles(page, previous) {
    const [source, css] = await Promise.all([
        readFile(new URL("../dist/browser.js", import.meta.url), "utf8"),
        readFile(new URL("../dist/browser.css", import.meta.url), "utf8"),
    ]);

    const preload = await page.evaluateOnNewDocument(
        (source, css) => {
            if (window !== window.top || location.origin !== "https://canary.discord.com") {
                return;
            }

            (0, eval)(source + "\nwindow.Vencord = Vencord;");
            document.addEventListener(
                "DOMContentLoaded",
                () => {
                    const style = document.createElement("style");
                    style.textContent = css;
                    document.head.append(style);
                },
                { once: true },
            );
        },
        source,
        css,
    );

    if (previous) {
        await page.removeScriptToEvaluateOnNewDocument(previous.identifier);
    }

    return preload;
}

const browser = await puppeteer.launch({
    executablePath: process.env.CHROMIUM_BIN,
    channel: "chrome",
    headless: true,
    args: ["--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0"],
});

try {
    const [page] = await browser.pages();
    await page.setBypassCSP(true);
    let preload = await registerBundles(page);

    console.log(`CDP endpoint: ${browser.wsEndpoint()}`);
    await page.goto("https://canary.discord.com/app", { waitUntil: "domcontentloaded" });
    await page.evaluate(
        function enablePlugins(names) {
            for (const name of names) {
                if (!Object.hasOwn(Vencord.Plugins.plugins, name)) {
                    throw new Error(`Unknown plugin: ${name}`);
                }
                Vencord.Settings.plugins[name].enabled = true;
            }
        },
        ["ConsoleShortcuts", ...process.argv.slice(2)],
    );
    await page.reload({ waitUntil: "domcontentloaded" });

    console.log("Discord Canary is open. Enter reload after a rebuild, or quit to close.");
    const input = createInterface({ input: process.stdin });
    for await (const command of input) {
        if (command.trim() === "quit") {
            input.close();
            break;
        }
        if (command.trim() === "reload") {
            try {
                preload = await registerBundles(page, preload);
                await page.reload({ waitUntil: "domcontentloaded" });
                console.log("Reloaded the local build.");
            } catch (error) {
                console.error("Could not reload the local build:", error.message);
            }
        }
    }
} finally {
    await browser.close();
}
