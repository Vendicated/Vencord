/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 PhoenixSwitcher contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Patch } from "@utils/types";

export const patches: Omit<Patch, "plugin">[] = [
    {
        find: 'beginDistributionSwitch("phoenix")',
        replacement: {
            // Verify only the explicit forward switch before Discord finishes/quits.
            match: /(\i\.\i\.beginDistributionSwitch\("phoenix"\))/,
            replace: "$self.verifySwitch($1)",
        },
    },
    {
        find: 'name:"2026-11-phoenix-switch-entrypoint"',
        group: true,
        replacement: [
            {
                // Keep the original settings component, with its non-Nitro treatment in every bucket.
                match: /(name:"2026-11-phoenix-switch-entrypoint",kind:"user",defaultConfig:)\{enabled:!1,requiresNitro:!0\},variations:\{1:\{enabled:!0,requiresNitro:!1\},2:\{enabled:!0,requiresNitro:!0\}\}/,
                replace:
                    "$1{enabled:!0,requiresNitro:!1},variations:{1:{enabled:!0,requiresNitro:!1},2:{enabled:!0,requiresNitro:!1}}",
            },
            {
                // Retain Discord's installed/platform predicate, removing the rollout exclusion.
                match: /(\.PHOENIX_SIDEBAR_ITEM,\{.{0,1600}?,)(\i)&&!\i&&\i(?=\},buildLayout:)/,
                replace: "$1$2",
            },
        ],
    },
    {
        find: 'name:"2026-11-phoenix-install"',
        replacement: {
            // Only settings and a manual switch skip the experiment; updater calls retain it.
            match: /return!(\i)\(\)&&((?:\i\.getConfig\(.{0,140}?\)\.enabled)|\i)(?=[},])/g,
            replace: "return!$1()&&($self.isManualLocation(arguments[0]?.location)||$2)",
        },
    },
];
