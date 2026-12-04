/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Patch } from "./types";
import { getSinglePlainText, hasFirstLeafOffsets, type SlateEditorState, type SlateRange } from "./windowsTextSuggestionSlate";

interface Composition {
    insertedPrefix: boolean;
    startedInsideInline: boolean;
}

interface Editor extends SlateEditorState {
    composition: Composition | null;
    insertText(text: string, ...args: unknown[]): unknown;
}

interface Suggestion {
    target: HTMLElement;
    word: string;
    deadline: number;
    phase: "deleting" | "deleted" | "preview";
}

type ToSlateRange = (editor: Editor, range: Range | StaticRange) => SlateRange | null;

// The replacement spans several events. Track it without keeping old editors alive.
const pending = new WeakMap<Editor, Suggestion>();

function plainComposerText(editor: Editor, target: EventTarget | null) {
    // Other fields also use Slate. Limit the repair to the focused message composer.
    if (!(target instanceof HTMLElement) ||
        !target.matches('[data-slate-editor="true"][role="textbox"][aria-multiline="true"][data-can-focus="true"]') ||
        target.ownerDocument.activeElement !== target) return;

    const form = target.closest("form");
    if (!form || !Array.from(form.classList).some(name => name.startsWith("formWithLoadedChatInput_"))) return;

    if (editor.marks && Object.keys(editor.marks).length) return;
    return getSinglePlainText(editor.children);
}

function matchesDomRange(editor: Editor, target: HTMLElement, range: Range | StaticRange,
    toSlateRange: ToSlateRange, start: number, end: number) {
    // DOM offsets are only evidence if they map exactly to the expected editor leaf.
    return range.startContainer === range.endContainer && range.startContainer.nodeType === Node.TEXT_NODE
        && target.contains(range.startContainer) && hasFirstLeafOffsets(toSlateRange(editor, range), start, end);
}

function reset(editor: Editor) {
    pending.delete(editor);
}

function active(editor: Editor, target: EventTarget | null) {
    const suggestion = pending.get(editor);
    if (!suggestion) return;
    // Expire interrupted sequences before another edit can reuse their deletion.
    if (suggestion.target === target && performance.now() <= suggestion.deadline) return suggestion;
    reset(editor);
}

function stillAtRetainedLetter(editor: Editor, { target, word }: Suggestion) {
    return plainComposerText(editor, target) === word[0] && hasFirstLeafOffsets(editor.selection, 1, 1);
}

function before(editor: Editor, event: InputEvent, live: Range | null, native: StaticRange | null,
    toSlateRange: ToSlateRange) {
    try {
        const { target } = event;
        if (event.isTrusted && target instanceof HTMLElement) {
            if (event.inputType === "deleteContentBackward" && !event.isComposing && editor.composition == null) {
                reset(editor);
                if (live?.collapsed !== false || native?.collapsed !== false || event.getTargetRanges().length !== 1) return;

                const word = plainComposerText(editor, target);
                // The failing replacement selects the suffix while Slate still has its caret at the end.
                if (!word || word.length < 2 || /[^A-Za-z]/.test(word) || !hasFirstLeafOffsets(editor.selection, word.length, word.length) ||
                    !matchesDomRange(editor, target, native, toSlateRange, 1, word.length) ||
                    !matchesDomRange(editor, target, live, toSlateRange, 1, word.length)) return;

                pending.set(editor, { target, word, deadline: performance.now() + 1000, phase: "deleting" });
                return;
            }

            const suggestion = active(editor, target);
            if (!suggestion) return;

            // Require a matching native preview before treating the deletion as a same-word suggestion.
            if (suggestion.phase !== "deleting" && event.inputType === "insertCompositionText" &&
                event.isComposing && editor.composition != null && native && event.getTargetRanges().length === 1 &&
                event.data === suggestion.word + " " && stillAtRetainedLetter(editor, suggestion) &&
                matchesDomRange(editor, target, native, toSlateRange, 1, suggestion.phase === "preview" ? 1 + event.data.length : 1)) {
                suggestion.phase = "preview";
                return;
            }
        }
    } catch {
        // If the editor cannot be inspected, discard the candidate and let stock input continue.
    }
    reset(editor);
}

function afterDelete(editor: Editor, event: InputEvent) {
    try {
        const suggestion = active(editor, event.target);
        // The range describes the requested deletion. Verify the actual remaining letter and caret.
        if (suggestion?.phase === "deleting" && stillAtRetainedLetter(editor, suggestion)) {
            suggestion.phase = "deleted";
            return;
        }
    } catch {
        // Ignore stale editor state after Slate's stock deletion.
    }
    reset(editor);
}

function end(editor: Editor, event: Pick<CompositionEvent, "data" | "target">, composition: Composition) {
    const suggestion = active(editor, event.target);
    reset(editor);

    const expected = event.data;
    if (suggestion?.phase !== "preview" || composition.insertedPrefix || composition.startedInsideInline ||
        expected !== suggestion.word + " ") return;

    try {
        const original = editor.insertText;
        if (!stillAtRetainedLetter(editor, suggestion) || typeof original !== "function" ||
            !Object.getOwnPropertyDescriptor(editor, "insertText")?.writable) return;

        // Slate commits synchronously after the callback. Restore before forwarding and only remove our own wrapper.
        const restore = () => {
            if (editor.insertText === insertOnce) editor.insertText = original;
        };

        const insertOnce = function (this: Editor, text: string, ...args: unknown[]) {
            restore();
            if (this === editor && text === expected) {
                try {
                    if (stillAtRetainedLetter(editor, suggestion)) text = text.slice(1);
                } catch {
                    // Forward the original text if a final recheck fails.
                }
            }
            return original.call(this, text, ...args);
        };

        // Queue cleanup first so a scheduling failure cannot leave the wrapper installed.
        queueMicrotask(restore);
        editor.insertText = insertOnce;
    } catch {
        // Leave the normal commit in place if the temporary hook cannot be installed.
    }
}

export const windowsTextSuggestions = { before, afterDelete, end, reset };

export const windowsTextSuggestionPatch = {
    find: "startedInsideInline:",
    // Apply the hooks together so a changed bundle cannot leave the correction half active.
    group: true,
    replacement: [
        {
            // Capture both ranges before Slate changes its selection.
            match: /handleBeforeInput\((\i)\)\{let\{editor:(\i)\}=this\.props,\i=\i\.\i\.findDocumentOrShadowRoot\(\2\)\.getSelection\(\),(\i)=[^;]{0,100}?,(\i)=\1\.getTargetRanges\(\)\[0\][^;]{0,15};(?=if.{0,230}?(\i\.\i)\.toSlateRange\()/,
            replace: "$&$self.windowsTextSuggestions.before($2,$1,$3,$4,(e,r)=>$5.toSlateRange(e,r,{exactMatch:true,suppressThrow:true}));"
        },
        {
            // Check what Slate retained after its normal deletion.
            match: /((\i)\.deleteFragment\(\i\.inputType\.endsWith\("Backward"\)\?"backward":"forward"\)),((\i)\.preventDefault\(\))/,
            replace: "$1,$self.windowsTextSuggestions.afterDelete($2,$4),$3"
        },
        {
            // Keep Slate's cleanup and pass its original composition state to the correction.
            match: /(handleCompositionEnd\((\i)\)\{let\{editor:(\i)\}=this\.props;)if\(null==\3\.composition\)return;(.{0,350}?\3\.composition=null)(?=\}handleFocusCapture)/,
            replace: "$1const windowsSuggestionComposition=$3.composition;if(windowsSuggestionComposition==null){$self.windowsTextSuggestions.reset($3);return;}$4;$self.windowsTextSuggestions.end($3,$2,windowsSuggestionComposition)"
        },
        // Clear pending state when an interaction can invalidate the replacement.
        ...["handleKeyDown", "handleBlurCapture", "handlePasteCapture", "componentWillUnmount"].map(method => ({
            match: new RegExp(String.raw`\b${method}\((?:\i)?\)\{`),
            replace: "$&$self.windowsTextSuggestions.reset(this.props.editor);"
        })),
        {
            match: /componentDidUpdate\((\i),\i,\i\)\{(?=\1\.editor!==this\.props\.editor)/,
            replace: "$&if($1.editor!==this.props.editor)$self.windowsTextSuggestions.reset($1.editor);"
        },
        {
            match: /ref:this\.containerRef,className:\i,(?=children:\[this\.state\.showPlaceholder)/,
            replace: "$&onPointerDownCapture:()=>$self.windowsTextSuggestions.reset(this.props.editor),"
        }
    ]
} satisfies Omit<Patch, "plugin">;
