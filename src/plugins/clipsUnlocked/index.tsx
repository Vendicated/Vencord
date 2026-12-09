/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType } from "@utils/types";

const settings = definePluginSettings({
    ignorePlatformRestriction: {
        description: "Ignore Clips platform/hardware restriction checks (may cause save errors on unsupported setups).",
        type: OptionType.BOOLEAN,
        default: true,
        restartNeeded: true
    },
    enableAutoClips: {
        description: "Also enable Discord's Auto Clips experiment.",
        type: OptionType.BOOLEAN,
        default: true,
        restartNeeded: true
    }
});

export default definePlugin({
    name: "ClipsUnlocked",
    description: "Unlocks Discord's native Clips and Auto Clips features without Nitro.",
    authors: [{ name: "hugozz26", id: 0n }],
    settings,

    patches: [
        {
            find: "t.hasClipsV3Support()",
            replacement: [
                {
                    match: /function (\i)\(\i\)\{return \i\.\i\.isPremiumAtLeast\(\i\?\.premiumType,\i\.PremiumTypes\.TIER_2\)\}/,
                    replace: "function $1(){return true}"
                },
                {
                    match: /\i\.\i\.isDeveloper&&\i\.\i\.get\("clips_ignore_platform_requirement"\)/g,
                    replace: "$self.settings.store.ignorePlatformRestriction"
                }
            ]
        },
        {
            predicate: () => settings.store.enableAutoClips,
            find: '"2026-09-autoclips"',
            replacement: {
                match: /defaultConfig:\{enabled:!\d,marketingEnabled:!\d\}/,
                replace: "defaultConfig:{enabled:!0,marketingEnabled:!1}"
            }
        }
    ]
});
