/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vencord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const root = fileURLToPath(new URL("../../", import.meta.url));
const definitions = {};
for (const [name, path, dependencies] of [
    [
        "FakeNitro",
        "fakeNitro/index.tsx",
        ["mediaSizes", "DEFAULT_EMOJI_SIZE", "DEFAULT_STICKER_SIZE"],
    ],
    ["MessageLogger", "messageLogger/index.tsx", []],
    ["ShowHiddenThings", "showHiddenThings/index.ts", ["opt"]],
]) {
    const source = await readFile(resolve(root, "src/plugins", path), "utf8");
    const ast = ts.createSourceFile(
        path,
        source,
        ts.ScriptTarget.Latest,
        true,
        path.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const declarations = new Map();
    let settings;
    for (const statement of ast.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        for (const declaration of statement.declarationList.declarations) {
            declarations.set(declaration.name.getText(ast), declaration.initializer);
            if (declaration.name.getText(ast) === "settings") settings = declaration.initializer;
        }
    }
    if (
        !settings ||
        !ts.isCallExpression(settings) ||
        settings.expression.getText(ast) !== "definePluginSettings"
    )
        throw new Error(`Cannot find original settings for ${name}`);
    const code =
        dependencies
            .map((key) => {
                if (!declarations.has(key))
                    throw new Error(`Missing ${name} setting dependency: ${key}`);
                return `const ${key} = ${declarations.get(key).getText(ast)};`;
            })
            .join("\n") + `\nJSON.stringify(${settings.arguments[0].getText(ast)})`;
    const javascript = ts.transpileModule(code, {
        compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const options = JSON.parse(
        runInNewContext(
            javascript,
            { OptionType: { BOOLEAN: "boolean", STRING: "string", SELECT: "select" } },
            { timeout: 1000 },
        ),
    );
    definitions[name] = Object.entries(options).map(([key, setting]) => ({
        key,
        title:
            setting.displayName ??
            key
                .split(/(?=[A-Z][a-z])|(?<=[a-z])(?=[A-Z])/)
                .map((word) =>
                    /^[A-Z]{2,}$/.test(word)
                        ? word
                        : word[0].toUpperCase() + word.slice(1).toLowerCase(),
                )
                .join(" "),
        ...setting,
    }));
}
const destination = resolve(root, "native/phoenix/host/src/plugin-settings.json");
const generated = JSON.stringify(definitions, null, 4) + "\n";
if (process.argv.includes("--check")) {
    if ((await readFile(destination, "utf8")) !== generated)
        throw new Error(
            "Phoenix plugin settings differ from their original definitions; run node scripts/phoenix/plugin-settings.mjs",
        );
} else {
    await writeFile(destination, generated);
}
