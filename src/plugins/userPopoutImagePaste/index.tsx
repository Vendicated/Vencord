/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { DeleteIcon } from "@components/Icons";
import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";
import { CloudUpload as TCloudUpload } from "@vencord/discord-types";
import { CloudUploadPlatform } from "@vencord/discord-types/enums";
import { findLazy } from "@webpack";
import { React, showToast, useEffect, useRef, useState } from "@webpack/common";
import type { ClipboardEvent, ReactElement } from "react";

const CloudUpload: typeof TCloudUpload = findLazy(m => m.prototype?.trackUploadFinished);

interface Submission {
    value: string;
    vcFiles?: File[];
}

type Editor = ReactElement<{
    onSubmit(data: Submission): Promise<{ shouldClear: boolean; shouldRefocus: boolean; }>;
}>;

function Preview({ file, remove }: { file: File; remove(): void; }) {
    const [url, setUrl] = useState<string>();
    useEffect(() => {
        const src = URL.createObjectURL(file);
        setUrl(src);
        return () => URL.revokeObjectURL(src);
    }, [file]);

    return (
        <div className="vc-upip-preview">
            <img src={url} alt="" />
            <button type="button" aria-label={`Remove ${file.name}`} onClick={remove}>
                <DeleteIcon width={16} height={16} />
            </button>
            {file.name}
        </div>
    );
}

function PopoutInput({ editor }: { editor: Editor; }) {
    const [files, setFiles] = useState<File[]>([]);
    const sending = useRef(false);

    function onPaste(event: ClipboardEvent) {
        const images = Array.from(event.clipboardData.files).filter(file => file.type.startsWith("image/"));
        if (!images.length) return;
        event.preventDefault();
        event.stopPropagation();
        if (sending.current) return;
        if (files.length + images.length > 10) {
            showToast({ text: "You can attach up to 10 images.", variant: "critical" });
            return;
        }
        setFiles(previous => [...previous, ...images]);
    }

    async function onSubmit(data: Submission) {
        if (!files.length) return editor.props.onSubmit(data);
        if (sending.current) return { shouldClear: false, shouldRefocus: false };

        sending.current = true;
        try {
            const result = await editor.props.onSubmit({ ...data, vcFiles: files });
            if (result.shouldClear) setFiles([]);
            else showToast({ text: "Failed to send images.", variant: "critical" });
            return result;
        } finally {
            sending.current = false;
        }
    }

    return (
        <div onPasteCapture={onPaste}>
            {!!files.length && (
                <div className="vc-upip-tray">
                    {files.map((file, index) => (
                        <Preview key={index} file={file} remove={() => {
                            if (!sending.current) setFiles(files.filter((_, i) => i !== index));
                        }} />
                    ))}
                </div>
            )}
            {React.cloneElement(editor, { onSubmit })}
        </div>
    );
}

export default definePlugin({
    name: "UserPopoutImagePaste",
    description: "Lets you paste images into the message field on user profiles.",
    authors: [Devs.quame],
    tags: ["Chat", "Media"],
    patches: [
        {
            find: ".USER_PROFILE,disableAutoFocus:",
            group: true,
            replacement: [
                {
                    match: /return(\(0,\i\.jsx\)\(\i\.\i,\{className:.+?shouldRefocus:!1\}{4}\))/,
                    replace: "return $self.wrap(arguments[0].user.id,$1)"
                },
                {
                    match: /onSubmit:async (\i)=>\{.{0,80}?if\(""===\i(?=\))/,
                    replace: "$&&&!$1.vcFiles"
                },
                {
                    match: /onSubmit:async (\i)=>\{.+?openChannel:!0,whenReady:!0/,
                    replace: "$&&&!$1.vcFiles,vcFiles:$1.vcFiles"
                }
            ]
        },
        {
            find: ".USER_PROFILE,nonce:",
            group: true,
            replacement: [
                {
                    match: /openChannel:\i=!0,whenReady:.+?channel:null/,
                    replace: "$&,hasAttachments:!!arguments[0].vcFiles"
                },
                {
                    match: /\.sendMessage\((\i)\.id,\i,\i,\{location:\i\.\i\.USER_PROFILE,/,
                    replace: "$&attachmentsToUpload:$self.uploads(arguments[0].vcFiles,$1.id),"
                }
            ]
        }
    ],

    wrap(userId: string, editor: Editor) {
        return <PopoutInput key={userId} editor={editor} />;
    },

    uploads(files: File[] | undefined, channelId: string) {
        return files?.map(file => new CloudUpload({ file, platform: CloudUploadPlatform.WEB }, channelId));
    }
});
