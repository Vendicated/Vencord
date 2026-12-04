/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { SlateNode } from "@vencord/discord-types";

interface SlatePoint {
    path: number[];
    offset: number;
}

export interface SlateRange {
    anchor: SlatePoint;
    focus: SlatePoint;
}

// Depend only on the model fields the two hooks inspect.
export interface SlateEditorState {
    children: SlateNode[];
    selection: SlateRange | null;
    marks: Record<string, unknown> | null;
}

function isFirstLeafOffset(point: SlatePoint, offset: number) {
    const [line, leaf] = point.path;
    return point.offset === offset && point.path.length === 2 && line === 0 && leaf === 0;
}

// Offsets alone could match a different line or leaf.
export function hasFirstLeafOffsets(range: SlateRange | null, start: number, end: number): range is SlateRange {
    return range != null && isFirstLeafOffset(range.anchor, start) && isFirstLeafOffset(range.focus, end);
}

// Leave formatted and inline content on Slate's stock path.
export function getSinglePlainText(children: SlateNode[]) {
    const [line] = children;
    if (children.length !== 1 || !line || !("type" in line) || line.type !== "line" ||
        line.children.length !== 1) return;

    const [leaf] = line.children;
    if (leaf && "text" in leaf && typeof leaf.text === "string" && Object.keys(leaf).length === 1) return leaf.text;
}
