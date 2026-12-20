/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";

import { IS_UNSUPPORTED_VESKTOP_VERSION, showUnsupportedVesktopVersionModal } from "./supportHelper";

export default definePlugin({
    name: "VesktopPatches",
    description: "Contains patches for Vesktop",
    required: true,
    authors: [Devs.Ven],

    start() {
        if (IS_UNSUPPORTED_VESKTOP_VERSION) {
            showUnsupportedVesktopVersionModal();
        }
    }
});
