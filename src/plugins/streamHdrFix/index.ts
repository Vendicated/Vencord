/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";
import { FluxDispatcher } from "@webpack/common";

// Discord has HDR -> SDR tone-mapping for screen shares, but it's gated behind hidden experiments.
const LEGACY_EXPERIMENTS = [
    { id: "2021-06_hdr_screen_capture", bucket: 1 },
] as const;

const APEX_EXPERIMENTS = [
    { name: "2026-02-go-live-hdr", variantId: 1 },
    { name: "2025-12-hdr-accessibility-setting", variantId: 1 },
] as const;

function applyOverrides(enabled: boolean) {
    for (const exp of LEGACY_EXPERIMENTS)
        FluxDispatcher.dispatch({ type: "EXPERIMENT_OVERRIDE_BUCKET", experimentId: exp.id, experimentBucket: enabled ? exp.bucket : -1 });

    for (const exp of APEX_EXPERIMENTS)
        FluxDispatcher.dispatch({ type: "APEX_EXPERIMENT_OVERRIDE_CREATE", experimentName: exp.name, variantId: enabled ? exp.variantId : -1 });
}

export default definePlugin({
    name: "StreamHdrFix",
    description: "Enables Discord's hidden HDR tone-mapping experiments so your screen share isn't washed out when Windows HDR is on.",
    authors: [Devs.nicdv1337],
    tags: ["Voice"],

    start() {
        applyOverrides(true);
    },

    stop() {
        applyOverrides(false);
    },

    // Re-apply after reconnects, since experiment assignments can be reset there.
    flux: {
        CONNECTION_OPEN: () => applyOverrides(true),
    },
});
