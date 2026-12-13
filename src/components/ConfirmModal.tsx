/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { getIntlMessage } from "@utils/discord";
import type { ConfirmModalProps, ModalCheckbox, ModalCheckboxProps } from "@vencord/discord-types";
import { findComponentByCodeLazy } from "@webpack";
import { Modal, useLayoutEffect, useRef, useState } from "@webpack/common";

const ModalCheckbox = findComponentByCodeLazy<ModalCheckboxProps>(".actionBarCheckbox", ".MODAL_DONT_SHOW_AGAIN");

// Reimplementation of Discord's ConfirmModal, because they wrapped it in some insane tracking wrapper that makes it hard to webpack find
export function ConfirmModal({
    confirmText,
    cancelText,
    checkboxProps,
    onConfirm,
    onCancel,
    onCloseCallback,
    variant = "critical",
    ...modalProps
}: ConfirmModalProps) {
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string>();
    const closeCallback = useRef(onCloseCallback);

    useLayoutEffect(() => {
        closeCallback.current = onCloseCallback;
    }, [onCloseCallback]);

    useLayoutEffect(() => {
        return () => closeCallback.current?.();
    }, []);

    function cancel() {
        onCancel?.();
        modalProps.onClose();
    }

    async function confirm() {
        setError(undefined);
        setLoading(true);
        try {
            await onConfirm?.(setError);
            modalProps.onClose();
        } catch (cause) {
            setLoading(false);
            setError(message => message ?? getIntlMessage("INLINE_NOTICE_GENERIC_ERROR"));
            throw cause;
        }
    }

    return (
        <Modal
            role="alertdialog"
            actions={[
                {
                    text: cancelText ?? getIntlMessage("CANCEL"),
                    variant: "secondary",
                    onClick: cancel
                },
                {
                    text: confirmText,
                    variant: variant === "critical" ? "critical-primary" : variant,
                    onClick: confirm,
                    disabled: loading,
                    loading
                }
            ]}
            actionBarInput={checkboxProps && <ModalCheckbox {...checkboxProps} />}
            notice={error != null ? { message: error, type: "critical", role: "alert" } : undefined}
            {...modalProps}
        />
    );
}
