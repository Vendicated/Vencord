/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vencord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

import { format } from "oxfmt";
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
    ["NoTrack", "_core/noTrack.ts", []],
    ["CrashHandler", "crashHandler/index.ts", []],
    ["Settings", "_core/settings.tsx", []],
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
definitions.MessageLogger.push({
    key: "persistLogs",
    title: "Retain Logs Between Restarts",
    type: "boolean",
    default: true,
    description:
        "Keep observed message history in a local file between restarts. Disabling this deletes the file; current in-memory history lasts until Discord fully restarts.",
});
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

const constants = ts.createSourceFile(
    "constants.ts",
    await readFile(resolve(root, "src/utils/constants.ts"), "utf8"),
    ts.ScriptTarget.Latest,
    true,
);
const devsDeclaration = constants.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .find((declaration) => declaration.name.getText(constants) === "Devs");
let devsObject = devsDeclaration.initializer.arguments[0];
while (ts.isSatisfiesExpression(devsObject) || ts.isAsExpression(devsObject))
    devsObject = devsObject.expression;
const devs = {};
for (const property of devsObject.properties) {
    if (!ts.isPropertyAssignment(property) || !ts.isObjectLiteralExpression(property.initializer))
        continue;
    const values = property.initializer.properties.filter(
        (prop) =>
            ts.isPropertyAssignment(prop) && ["name", "id"].includes(prop.name.getText(constants)),
    );
    const expression = `({${values.map((prop) => prop.getText(constants)).join(",")}})`;
    devs[property.name.getText(constants)] = JSON.parse(
        runInNewContext(
            `JSON.stringify(${expression}, (_, value) => typeof value === "bigint" ? String(value) : value)`,
        ),
    );
}
const metadata = {};
for (const path of [
    "fakeNitro/index.tsx",
    "messageLogger/index.tsx",
    "showHiddenThings/index.ts",
    "phoenixSwitcher.discordDesktop/index.tsx",
    "_core/noTrack.ts",
    "_core/settings.tsx",
    "_core/supportHelper.tsx",
    "crashHandler/index.ts",
]) {
    const text = await readFile(resolve(root, "src/plugins", path), "utf8");
    const ast = ts.createSourceFile(
        path,
        text,
        ts.ScriptTarget.Latest,
        true,
        path.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const exported = ast.statements.find(ts.isExportAssignment).expression.arguments[0];
    const fields = exported.properties.filter(
        (prop) =>
            ts.isPropertyAssignment(prop) &&
            ["name", "description", "tags", "authors", "required", "enabledByDefault"].includes(
                prop.name.getText(ast),
            ),
    );
    const expression = `({${fields.map((prop) => prop.getText(ast)).join(",")}})`;
    const plugin = JSON.parse(runInNewContext(`JSON.stringify(${expression})`, { Devs: devs }));
    metadata[plugin.name] = plugin;
}
metadata._developers = Object.values(devs)
    .map((author) => author.id)
    .filter(Boolean);
const metadataPath = resolve(root, "native/phoenix/host/src/plugin-metadata.json");
const formatted = await format(metadataPath, JSON.stringify(metadata), { tabWidth: 4 });
if (formatted.errors.length) throw new Error("Cannot format generated plugin metadata");
const metadataText = formatted.code;
if (process.argv.includes("--check")) {
    if ((await readFile(metadataPath, "utf8")) !== metadataText)
        throw new Error("Phoenix plugin metadata differs from the original definitions");
} else {
    await writeFile(metadataPath, metadataText);
}
