/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";
import { UserStore } from "@webpack/common";

import { AdContent, NonNitroAdContent } from "./adContent";

interface AdCreative {
    type: number;
    quest?: { userStatus: { enrolledAt: string | null; } | null; };
}

const NO_FILL_CREATIVE: AdCreative = { type: 4 };

function mayHaveNitro() {
    try {
        const user = UserStore.getCurrentUser();
        return user == null || user.premiumType != null;
    } catch {
        return true;
    }
}

export default definePlugin({
    name: "AdBlocker",
    description: "Blocks promoted quests and unprompted ads for Nitro, Server Boosts, the Shop and other paid features",
    tags: ["Appearance", "Utility"],
    authors: [Devs.Yume13],

    patches: [
        {
            find: '"quest_bar_visible"',
            replacement: {
                match: /\(0,\i\.\i\)\(\i\.\i\.DESKTOP_ACCOUNT_PANEL_AREA,\i\.\i\.QUEST_BAR_V2\)/,
                replace: "$self.filterQuestBar($&)"
            }
        },
        // Leave quests that weren't accepted out of the member list, Active Now and calls, like non-gaming quests
        {
            find: ".questIds?.includes(",
            replacement: {
                match: /\i\((\i),\i\.\i\.NON_GAMING_PLAY_QUEST\)/,
                replace: "$&||null==$1.userStatus?.enrolledAt"
            }
        },
        {
            find: 'displayName="AdContentSeenStore"',
            replacement: {
                match: /(shouldShowQuestHomeHeroContent:)\i,(shouldShowQuestHomeHeroBadge:)\i/,
                replace: "$1false,$2false"
            }
        },
        // Discord runs this new account check before showing popups, modals and notices
        {
            find: '"getDcfNewUserCooldown"',
            replacement: {
                match: /function \i\(\i,(\i),\i\)\{return (?=null!=\i&&\i\.default\.age\()/,
                replace: "$&!$self.isAd($1)&&"
            }
        }
    ],

    filterQuestBar(creative: AdCreative) {
        return creative.quest?.userStatus?.enrolledAt ? creative : NO_FILL_CREATIVE;
    },

    isAd(content: number) {
        return content in AdContent || (content in NonNitroAdContent && !mayHaveNitro());
    }
});
