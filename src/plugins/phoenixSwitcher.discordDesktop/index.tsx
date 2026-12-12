/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 PhoenixSwitcher contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";

import { patches } from "./patches";

export default definePlugin({
    name: "PhoenixSwitcher",
    description: "Shows Discord's Phoenix switch controls and provides native startup support for the early Phoenix beta.",
    authors: [Devs.JohnClout],
    patches,
    isManualLocation(location: unknown) {
        return location === "PhoenixClientSetting" || location === "PhoenixSwitch";
    }
});
