/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";

function onMouseUp(event: MouseEvent) {
    // 3 = back, 4 = forward
    if (event.button === 3 || event.button === 4) event.preventDefault();
}

export default definePlugin({
    name: "NoMouseNavigation",
    description: "Stops the mouse side buttons from navigating back and forward",
    authors: [Devs.qiqing],
    tags: ["Utility"],

    start() {
        window.addEventListener("mouseup", onMouseUp, true);
    },

    stop() {
        window.removeEventListener("mouseup", onMouseUp, true);
    },
});
