/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { dirname, relative, resolve, sep } from "path";
import { readConfigFile, sys } from "typescript";

const root = resolve(import.meta.dirname, "../..");
const { config } = readConfigFile(resolve(root, "tsconfig.json"), sys.readFile);
const aliases = Object.entries(config.compilerOptions.paths);

function findAlias(filename) {
    const path = "./" + relative(root, filename).replaceAll(sep, "/");

    for (const [alias, [target]] of aliases) {
        if (path === target) {
            return alias;
        }

        const prefix = target.slice(0, -1);
        if (target.endsWith("/*") && path.startsWith(prefix)) {
            return alias.slice(0, -1) + path.slice(prefix.length);
        }
    }
}

function create(context) {
    function checkImport({ source }) {
        const { value } = source;
        if (source.type !== "Literal" || typeof value !== "string" || !value.startsWith("../")) {
            return;
        }

        const alias = findAlias(resolve(dirname(context.filename), value));
        if (!alias) {
            return;
        }

        context.report({
            node: source,
            message: `Use "${alias}" instead of a relative import.`,
            fix: fixer => fixer.replaceText(source, JSON.stringify(alias))
        });
    }

    return {
        ImportDeclaration: checkImport,
        ImportExpression: checkImport
    };
}

export default {
    rules: {
        "no-relative": {
            meta: { fixable: "code" },
            create
        }
    }
};
