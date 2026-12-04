/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "./Logger";
import type { Patch } from "./types";
import { getSinglePlainText, hasFirstLeafOffsets, type SlateEditorState, type SlateRange } from "./windowsTextSuggestionSlate";

interface SlateTransforms {
    delete(editor: SlateEditorState, options: { at: SlateRange; }): void;
}

interface SlateDOM {
    isComposing(editor: SlateEditorState): boolean;
    toSlateRange(editor: SlateEditorState, range: Range | StaticRange,
        options: { exactMatch: boolean; suppressThrow: boolean; }): SlateRange | null;
}

const logger = IS_DEV ? new Logger("WindowsTextSuggestions") : undefined;

export function windowsTextSuggestionSearch(editor: SlateEditorState, event: InputEvent, slate: SlateTransforms, slateDOM: SlateDOM) {
    // Slate treats an explicit false as unhandled even if another listener cancelled the event.
    if (event.defaultPrevented) return true;
    if (event.inputType !== "deleteContentBackward" || !event.isTrusted || !event.cancelable ||
        event.isComposing || !globalThis.navigator?.platform?.startsWith("Win")) return false;

    let ownsEdit = false;
    try {
        if (slateDOM.isComposing(editor) || editor.marks) return false;

        const element = event.target as HTMLElement | null;
        if (!element?.matches?.('[data-slate-editor="true"][role="combobox"]') ||
            element.ownerDocument.activeElement !== element) return false;

        const [target, extra] = event.getTargetRanges();
        const node = target?.startContainer;
        if (!node || extra || target.endContainer !== node || node.nodeType !== Node.TEXT_NODE ||
            target.startOffset !== 0 || target.endOffset < 2 || !element.contains(node)) return false;

        // Search filters live in the same Slate leaf as plain query text. Require a single alphabetic word.
        const wordLength = target.endOffset;
        const word = getSinglePlainText(editor.children);
        if (!word || word.length !== wordLength || node.textContent !== word || !/^[A-Za-z]+$/.test(word) ||
            !hasFirstLeafOffsets(editor.selection, wordLength, wordLength)) return false;

        const selection = element.ownerDocument.getSelection();
        if (selection?.rangeCount !== 1) return false;

        const live = selection.getRangeAt(0);
        if (live.startContainer !== node || live.endContainer !== node ||
            live.startOffset !== 0 || live.endOffset !== wordLength) return false;

        const options = { exactMatch: true, suppressThrow: true };
        const range = slateDOM.toSlateRange(editor, target, options);
        if (!hasFirstLeafOffsets(range, 0, wordLength) ||
            !hasFirstLeafOffsets(slateDOM.toSlateRange(editor, live, options), 0, wordLength)) return false;

        // Collapse the native selection so Chromium cannot delete the range a second time.
        selection.collapse(node, target.startOffset);
        ownsEdit = true;
        event.preventDefault();
        // Mutate Slate only after Chromium accepts cancellation.
        if (event.defaultPrevented) slate.delete(editor, { at: range });
    } catch {
        // A failed transform can already have mutated Slate. Only fall back before taking ownership.
        if (ownsEdit) logger?.debug("Server-search edit failed after collapsing the native selection.");
        return ownsEdit || event.defaultPrevented;
    }
    return true;
}

export const windowsTextSuggestionSearchPatch = {
    find: /role:"combobox","aria-expanded":\i,"aria-controls":\i\?\i:void 0,"aria-label":\i,"aria-autocomplete":"list",autoCorrect:"off",spellCheck:!1/,
    group: true,
    replacement: {
        // Capture the Editable's editor and the Slate aliases from the stock search editor constructor.
        match: /(let\{editor:(\i),initialValue:\i,[^}]{0,180}\}=\i;return.{0,320}?decorate:\i,renderLeaf:\i,renderPlaceholder:\i,onKeyDown:\i,onFocus:\i,onBlur:\i,)(?=onPasteCapture:function\(\i\)\{\2\.insertData\(.{0,1200}?\}\(\(0,(\i)\.o\$\)\(\(0,(\i)\.ie\)\(\)\)\);)/,
        replace: "$1onDOMBeforeInput:e=>$self.windowsTextSuggestionSearch($2,e,$4.gB,$3.rL),"
    }
} satisfies Omit<Patch, "plugin">;
