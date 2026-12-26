#!/usr/bin/node
/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2022 Vendicated and contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

// @ts-check

import { zipSync } from "fflate";
import { readFileSync } from "fs";
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from "fs/promises";
import { join, relative } from "path";

import { BUILD_TIMESTAMP, buildOrWatchAll, commonOpts, commonRendererPlugins, globPlugins, IS_ANTI_CRASH_TEST, IS_DEV, IS_REPORTER, IS_STANDALONE, stringifyValues, VERSION } from "./common.mjs";

// Public key that pins the unpacked development extension ID
const DEV_EXTENSION_KEY = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA4m0DSyzKtAmGYzdHOZEuU/AC925kml+If7SSHjQ1td11AptWunEE++o6iWyuPXze7Hh4el6oUkYbsss0quIFRV+AwtPI/Mmgv1bCXNlw4kovtXf5tQ28wg1Ewlg9g+6kSGAbLIZvbECzsvtET6uD67YNFKtpJwoKxNlKpjGVmTAu/vLR9MNP80FpuC8doYcqALQW+cAYfPmEZG707Flnjvixe1kbNy1F9H44WCJe6SLVG+DP7ZBNudMhXJaaXJGZYdCZOty9qwldMX3eP59rsSTkGf1kFNkzu5mC1GQCxXbnVfe2jG6m6zxqd5LDKHMN2SjW80x1dti710kup65R0QIDAQAB";

/**
 * @type {import("esbuild").BuildOptions}
 */
const commonOptions = {
    ...commonOpts,
    entryPoints: ["browser/Vencord.ts"],
    format: "iife",
    globalName: "Vencord",
    external: ["~plugins", "~git-hash", "/assets/*"],
    target: ["esnext"],
    plugins: [
        globPlugins("web"),
        ...commonRendererPlugins
    ],
    define: stringifyValues({
        IS_WEB: true,
        IS_EXTENSION: false,
        IS_USERSCRIPT: false,
        IS_STANDALONE,
        IS_DEV,
        IS_REPORTER,
        IS_ANTI_CRASH_TEST,
        IS_DISCORD_DESKTOP: false,
        IS_VESKTOP: false,
        IS_UPDATER_DISABLED: true,
        VERSION,
        BUILD_TIMESTAMP
    })
};

/** @type {import("esbuild").BuildOptions[]} */
const buildConfigs = [
    {
        ...commonOptions,
        outfile: "dist/browser.js",
        footer: { js: "//# sourceURL=file:///VencordWeb" }
    },
    {
        ...commonOptions,
        outfile: "dist/extension.js",
        define: {
            ...commonOptions.define,
            IS_EXTENSION: "true"
        },
        footer: { js: "//# sourceURL=file:///VencordWeb" }
    },
    {
        ...commonOptions,
        inject: ["browser/GMPolyfill.js", ...(commonOptions?.inject || [])],
        define: {
            ...commonOptions.define,
            IS_USERSCRIPT: "true",
            window: "unsafeWindow",
        },
        outfile: "dist/Vencord.user.js",
        banner: {
            js: readFileSync("browser/userscript.meta.js", "utf-8").replace("%version%", `${VERSION}.${new Date().getTime()}`)
        },
        footer: {
            // UserScripts get wrapped in an iife, so define Vencord prop on window that returns our local
            js: "Object.defineProperty(unsafeWindow,'Vencord',{get:()=>Vencord});"
        }
    }
];

await buildOrWatchAll(buildConfigs);

/**
 * @type {(dir: string) => Promise<string[]>}
 */
async function globDir(dir) {
    const files = [];

    for (const child of await readdir(dir, { withFileTypes: true })) {
        const p = join(dir, child.name);
        if (child.isDirectory())
            files.push(...await globDir(p));
        else
            files.push(p);
    }

    return files;
}

/**
 * @type {(dir: string, outDir: string) => Promise<Record<string, Buffer>>}
 */
async function loadDir(dir, outDir) {
    const files = await globDir(dir);
    return Object.fromEntries(await Promise.all(files.map(async file => {
        const path = join(outDir, relative(dir, file)).replaceAll("\\", "/");
        return [path, await readFile(file)];
    })));
}

/**
 * @type {(target: string, archive: string, files: string[]) => Promise<void>}
 */
async function buildExtension(target, archive, files) {
    const entries = {
        "dist/Vencord.js": await readFile("dist/extension.js"),
        "dist/Vencord.css": await readFile("dist/extension.css"),
        ...await loadDir("node_modules/@vencord/monaco-editor/dist", "vendor/monaco"),
        ...Object.fromEntries(await Promise.all(files.map(async f => {
            let content = await readFile(join("browser", f));
            if (f.startsWith("manifest")) {
                const json = JSON.parse(content.toString("utf-8"));
                json.version = VERSION;
                // Pin the unpacked development extension ID so the native host can allow it
                if (IS_DEV && f === "manifest.json") {
                    json.key = DEV_EXTENSION_KEY;
                }
                content = Buffer.from(new TextEncoder().encode(JSON.stringify(json)));
            }

            return [
                f.startsWith("manifest") ? "manifest.json" : f,
                content
            ];
        })))
    };

    await rm(join("dist", target), { recursive: true, force: true });
    await Promise.all(Object.entries(entries).map(async ([file, content]) => {
        const dest = join("dist", target, file);
        const parentDirectory = join(dest, "..");
        await mkdir(parentDirectory, { recursive: true });
        await writeFile(dest, content);
    }));

    console.info("Unpacked Extension written to dist/" + target);

    await writeFile(join("dist", archive), zipSync(entries));
    console.info("Packed Extension written to dist/" + archive);
}

const appendCssRuntime = readFile("dist/Vencord.user.css", "utf-8").then(content => {
    const cssRuntime = `unsafeWindow._vcUserScriptRendererCss=\`${content.replaceAll("`", "\\`")}\``;

    return appendFile("dist/Vencord.user.js", cssRuntime);
});

if (!process.argv.includes("--skip-extension")) {
    await Promise.all([
        appendCssRuntime,
        buildExtension("chromium-unpacked", "extension-chrome.zip", [
            "modifyResponseHeaders.json",
            "content.js",
            "manifest.json",
            "icon.png",
            "service-worker.js"
        ]),
        buildExtension("firefox-unpacked", "extension-firefox.zip", [
            "background.js",
            "content.js",
            "manifestv2.json",
            "icon.png"
        ])
    ]);
} else {
    await appendCssRuntime;
}
