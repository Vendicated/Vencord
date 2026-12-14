/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { coreStyleRootNode } from "@api/Styles";
import { Devs } from "@utils/constants";
import { createAndAppendStyle } from "@utils/css";
import { Logger } from "@utils/Logger";
import definePlugin, { StartAt } from "@utils/types";
import { onceReady } from "@webpack";

const logger = new Logger("FixDiscordCss");

const matched = {
    gameOption: false,
    trailButton: false,
    questLink: false,
    questIcon: false,
    skeletonCell: false
};

function rewriteSelector(rule: CSSStyleRule, fix: keyof typeof matched, match: string | RegExp, replacement: string) {
    const original = rule.selectorText;
    const selector = original.replace(match, replacement);
    if (selector === original) {
        return;
    }

    rule.selectorText = selector;
    if (rule.selectorText === original) {
        logger.warn("Failed to rewrite CSS selector", fix, original);
        return;
    }

    matched[fix] = true;
    logger.info("Rewrote CSS selector", fix, original, "to", rule.selectorText);
}

function cleanRules(parent: CSSStyleSheet | CSSGroupingRule) {
    let rules: CSSRuleList;
    try {
        rules = parent.cssRules;
    } catch {
        // Cross-origin stylesheets are not readable.
        return;
    }

    for (let i = rules.length - 1; i >= 0; i--) {
        const rule = rules[i];
        if (!(rule instanceof CSSStyleRule)) {
            if (rule instanceof CSSGroupingRule) {
                cleanRules(rule);
            }
            continue;
        }

        const { selectorText } = rule;
        if (!selectorText.includes(":has(")) {
            continue;
        }

        // Broad selectors after :has() can make Chromium restyle the whole app on unrelated DOM changes.
        if (selectorText.includes(":has(.gameOption_")) {
            parent.deleteRule(i);
            matched.gameOption = true;
            logger.info("Removed problematic CSS rule", rule.cssText);
        } else if (selectorText.includes(" > :not(.trailButton_")) {
            // The narrow tab layout already hides the entire trail when there's no button.
            rewriteSelector(rule, "trailButton", /:has\(\.trailButton_[\w-]+\)/, "");
        } else if (selectorText.includes(".withQuestHomeHeroContent_")) {
            rewriteSelector(rule, "questLink", ":has(:focus-visible) a", " a:focus-visible");
            rewriteSelector(rule, "questIcon", ":has(:focus-visible) svg", " a:focus-visible svg");
        } else if (selectorText.startsWith(".skeletonCell_")) {
            rewriteSelector(
                rule,
                "skeletonCell",
                /:has\(\[data-expression-loading\]\) img$/,
                " img[data-expression-loading]"
            );
        }
    }
}

function handleNode(node: Node) {
    if (!(node instanceof HTMLLinkElement) || node.rel !== "stylesheet") {
        return;
    }

    if (node.sheet) {
        cleanRules(node.sheet);
    } else {
        node.addEventListener("load", () => cleanRules(node.sheet!), { once: true });
    }
}

export default definePlugin({
    name: "FixDiscordCss",
    description: "Fixes Discord's css lag",
    authors: [Devs.Ven],
    required: true,

    startAt: StartAt.DOMContentLoaded,

    start() {
        // Floating UI sets this on body while menus are open. Avoid restyling the whole app when the width is zero.
        const style = createAndAppendStyle("vc-fix-discord-css", coreStyleRootNode);
        style.textContent = "body { --floating-ui-scrollbar-width: 0px; }";
        logger.info("Added scrollbar width default", style.textContent);

        document.head.querySelectorAll('link[rel="stylesheet"]').forEach(handleNode);

        const observer = new MutationObserver(mutations => {
            for (const mutation of mutations) {
                mutation.addedNodes.forEach(handleNode);
            }
        });
        observer.observe(document.head, { childList: true });

        if (IS_DEV) {
            onceReady.then(() => {
                const missing = Object.entries(matched)
                    .filter(([, found]) => !found)
                    .map(([name]) => name);

                if (missing.length) {
                    logger.warn("CSS fixes not matched at startup (stylesheets may load later)", missing.join(", "));
                }
            });
        }
    }
});
