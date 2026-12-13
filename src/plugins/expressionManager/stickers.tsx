/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { CheckedTextInput } from "@components/CheckedTextInput";
import { Flex } from "@components/Flex";
import { Heading } from "@components/Heading";
import { LinkIcon, TopRightArrow } from "@components/Icons";
import { Margins } from "@components/margins";
import { Span } from "@components/Span";
import { classNameFactory } from "@utils/css";
import { copyWithToast, getGuildAcronym } from "@utils/discord";
import { useForceUpdater } from "@utils/react";
import { Guild, GuildSticker, RenderModalProps, Sticker, StickerItem } from "@vencord/discord-types";
import { StickerFormatType } from "@vencord/discord-types/enums";
import { DefaultExtractAndLoadChunksRegex, extractAndLoadChunksLazy, findComponentByCodeLazy } from "@webpack";
import { AuthenticationStore, Clickable, Constants, FluxDispatcher, GuildStore, IconUtils, Menu, Modal, openModalLazy, PermissionsBits, PermissionStore, React, RestAPI, Select, SelectedGuildStore, showToast, StickersStore, TextInput, Tooltip, useMemo, UserStore, useState } from "@webpack/common";

import { buildCloneItem, logger, settings } from ".";

const cl = classNameFactory("vc-expressionManager-");

const loadCreateStickerModal = extractAndLoadChunksLazy(
    ["CREATE_STICKER_MODAL", "#{intl::STICKER_PICKER_CREATE_STICKER}"],
    new RegExp(`\\.CREATE_STICKER_MODAL.{0,100}?${DefaultExtractAndLoadChunksRegex.source}`)
);
const CreateStickerModal = findComponentByCodeLazy("#{intl::GUILD_STICKER_INVALID_STICKER}");
const RelatedEmojiPicker = findComponentByCodeLazy("shouldUpdateBothEmojiFields", "pickerIntention:");

type PartialSticker = StickerItem & Partial<Sticker>;

const StickerExtMap = {
    [StickerFormatType.PNG]: "png",
    [StickerFormatType.APNG]: "png",
    [StickerFormatType.LOTTIE]: "json",
    [StickerFormatType.GIF]: "gif"
} as const;

const PremiumTierStickerLimitMap = {
    0: 5,
    1: 15,
    2: 30,
    3: 60
} as const;

const MAX_STICKER_SIZE_BYTES = 512 * 1024;
const STICKER_SIZE = 320;

export const formatStickerURL = (sticker: StickerItem, size: number) =>
    `${location.protocol}${window.GLOBAL_ENV.MEDIA_PROXY_ENDPOINT}/stickers/${sticker.id}.${StickerExtMap[sticker.format_type]}?size=${size}&lossless=true&animated=true`;

function getGuildMaxStickerSlots(guild: Guild): number {
    if (guild.features.has("MORE_STICKERS") && guild.premiumTier === 3)
        return 120;

    return PremiumTierStickerLimitMap[guild.premiumTier] ?? PremiumTierStickerLimitMap[0];
}

async function fetchSticker(id: string) {
    const cached = StickersStore.getStickerById(id);
    if (cached) return cached;

    const { body } = await RestAPI.get(Constants.Endpoints.STICKER(id));

    FluxDispatcher.dispatch({
        type: "STICKER_FETCH_SUCCESS",
        sticker: body
    });

    return body as GuildSticker;
}

async function fetchBlob(sticker: PartialSticker) {
    for (let size = 4096; size >= 16; size /= 2) {
        const url = formatStickerURL(sticker, size);
        const res = await fetch(url);

        if (!res.ok)
            throw new Error(`Failed to fetch ${url}: ${res.status}`);

        const contentLength = res.headers.get("Content-Length");
        if (Number(contentLength) > MAX_STICKER_SIZE_BYTES) {
            await res.body?.cancel();
            continue;
        }

        const blob = await res.blob();
        if (blob.size <= MAX_STICKER_SIZE_BYTES)
            return blob;
    }

    throw new Error(`Failed to fetch sticker within size limit of ${MAX_STICKER_SIZE_BYTES / 1024}KiB`);
}

// stickers have to be png and 320x320
async function imageToStickerBlob(url: string) {
    const res = await fetch(url);
    if (!res.ok)
        throw new Error(`Failed to fetch ${url}: ${res.status}`);

    const image = await createImageBitmap(await res.blob());
    const scale = STICKER_SIZE / Math.max(image.width, image.height);
    const width = image.width * scale;
    const height = image.height * scale;

    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = STICKER_SIZE;
    canvas.getContext("2d")!.drawImage(image, (STICKER_SIZE - width) / 2, (STICKER_SIZE - height) / 2, width, height);

    return new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!), "image/png"));
}

async function doClone(guildId: string, sticker: PartialSticker, imageUrl?: string) {
    const verb = imageUrl ? "upload" : "clone";

    try {
        const data = new FormData();
        data.append("name", sticker.name);
        data.append("file", imageUrl ? await imageToStickerBlob(imageUrl) : await fetchBlob(sticker));
        data.append("tags", sticker.tags ?? "👻"); // cannot be empty
        data.append("description", sticker.description ?? "");

        const { body } = await RestAPI.post({
            url: Constants.Endpoints.GUILD_STICKER_PACKS(guildId),
            body: data,
        });

        FluxDispatcher.dispatch({
            type: "GUILD_STICKERS_CREATE_SUCCESS",
            guildId,
            sticker: {
                ...body,
                user: UserStore.getCurrentUser()
            }
        });

        showToast({ text: `Successfully ${verb}d ${sticker.name} to ${GuildStore.getGuild(guildId)?.name ?? "your server"}!`, variant: "success" });
        return true;
    } catch (e: any) {
        let message = "Something went wrong (check console!)";
        try {
            message = JSON.parse(e.text).message;
        } catch { }

        logger.error(`Failed to ${verb} ${sticker.name} to guild ${guildId}`, e);
        showToast({ text: `Failed to ${verb}: ${message}`, variant: "critical" });
        return false;
    }
}

function getAcronymFontSize(s: string) {
    // Font size array from Discord. We currently use XLarge, commented out is Large
    // [18, 18, 16, 16, 14, 12, 10]
    const sizes = [20, 20, 18, 18, 16, 14, 12];
    return sizes[s.length] ?? 4;
}

function getGuildCandidates() {
    const meId = AuthenticationStore.getId();

    return GuildStore.getGuildsArray().filter(g => {
        const canCreate = g.ownerId === meId ||
            (PermissionStore.getGuildPermissions({ id: g.id }) & PermissionsBits.CREATE_GUILD_EXPRESSIONS) === PermissionsBits.CREATE_GUILD_EXPRESSIONS;
        if (!canCreate) return false;

        const stickerSlots = getGuildMaxStickerSlots(g);
        const stickers = StickersStore.getStickersByGuildId(g.id);

        return !stickers || stickers.length < stickerSlots;
    }).sort((a, b) => a.name.localeCompare(b.name));
}

export function CloneModal({ sticker }: { sticker: PartialSticker; }) {
    const [isCloning, setIsCloning] = useState(false);
    const [name, setName] = useState(sticker.name);

    const [guildCandidatesDep, refreshGuildCandidates] = useForceUpdater(true);
    const guilds = useMemo(() => getGuildCandidates(), [guildCandidatesDep]);

    return (
        <>
            <Heading tag="h4" className={Margins.bottom8}>Custom Name</Heading>
            <CheckedTextInput
                initialValue={name}
                onChange={v => {
                    sticker.name = v;
                    setName(v);
                }}
                validate={v => (v.length >= 2 && v.length <= 30) || "Name must be between 2 and 30 characters and only contain alphanumeric characters"}
            />

            <Flex flexWrap="wrap" justifyContent="center" alignItems="center" className={Margins.top16}>
                {guilds.map(g => (
                    <Tooltip key={g.id} text={g.name}>
                        {tooltipProps =>
                            <Clickable
                                {...tooltipProps}
                                aria-disabled={isCloning}
                                className={cl("guild")}
                                data-is-cloning={isCloning}
                                onClick={() => {
                                    if (isCloning) return;

                                    setIsCloning(true);
                                    doClone(g.id, sticker).finally(() => {
                                        refreshGuildCandidates();
                                        setIsCloning(false);
                                    });
                                }}
                            >
                                {g.icon ? (
                                    <img
                                        aria-hidden
                                        className={cl("guild-icon")}
                                        src={IconUtils.getGuildIconURL({
                                            id: g.id,
                                            icon: g.icon,
                                            canAnimate: true,
                                            size: 512
                                        })}
                                        alt={g.name}
                                    />
                                ) : (
                                    <Span className={cl("guild-acronym")} style={{ fontSize: getAcronymFontSize(getGuildAcronym(g)) }}>
                                        {getGuildAcronym(g)}
                                    </Span>
                                )}
                            </Clickable>
                        }
                    </Tooltip>
                ))}
            </Flex>
        </>
    );
}

function openCloneStickerModal(stickerData: PartialSticker) {
    openModalLazy(async () => {
        const sticker = await fetchSticker(stickerData.id)
            .catch(e => stickerData)
            .then(sticker => ({ ...sticker })); // Clone so we can safely mutate it

        return modalProps => (
            <Modal
                {...modalProps}
                title={
                    <Flex gap="0.5em" alignItems="center">
                        <img
                            role="presentation"
                            aria-hidden
                            src={formatStickerURL(sticker, 128)}
                            alt=""
                            height={24}
                            width={24}
                        />
                        <Heading>Clone {sticker.name}</Heading>
                    </Flex>
                }
            >
                <CloneModal sticker={sticker} />
            </Modal>
        );
    });
}

function UploadModal({ url, modalProps }: { url: string; modalProps: RenderModalProps; }) {
    const guilds = useMemo(() => getGuildCandidates(), []);
    const [guildId, setGuildId] = useState(() => {
        const current = SelectedGuildStore.getGuildId();
        return guilds.some(g => g.id === current) ? current : guilds[0]?.id;
    });
    const [name, setName] = useState(() => new URL(url).pathname.split("/").pop()!.split(".")[0].slice(0, 30));
    const [emojiId, setEmojiId] = useState<string>();
    const [emojiName, setEmojiName] = useState<string>();
    const [description, setDescription] = useState("");
    const [isUploading, setIsUploading] = useState(false);

    const tags = emojiId ?? emojiName;
    const canUpload = guildId && tags && name.length >= 2 && description.length !== 1;

    async function upload() {
        setIsUploading(true);

        const sticker = { name, tags, description } as PartialSticker;
        if (await doClone(guildId!, sticker, url))
            modalProps.onClose();
        else
            setIsUploading(false);
    }

    return (
        <Modal
            {...modalProps}
            title="Upload as Sticker"
            actions={[
                { text: "Cancel", variant: "secondary", onClick: modalProps.onClose },
                { text: "Upload", variant: "primary", onClick: upload, loading: isUploading, disabled: !canUpload }
            ]}
        >
            <Flex flexDirection="column" gap="1em">
                <img className={cl("preview")} src={url} alt="" />

                <RelatedEmojiPicker
                    guildId={guildId}
                    emojiId={emojiId}
                    emojiName={emojiName}
                    setEmojiId={setEmojiId}
                    setEmojiName={setEmojiName}
                    shouldUpdateBothEmojiFields
                />

                <div>
                    <Heading tag="h4" className={Margins.bottom8}>Sticker Name</Heading>
                    <TextInput value={name} onChange={setName} maxLength={30} />
                </div>

                <div>
                    <Heading tag="h4" className={Margins.bottom8}>Description</Heading>
                    <TextInput value={description} onChange={setDescription} maxLength={100} />
                </div>

                <div>
                    <Heading tag="h4" className={Margins.bottom8}>Server</Heading>
                    <Select
                        placeholder="Select a server"
                        options={guilds.map(g => ({ label: g.name, value: g.id }))}
                        select={setGuildId}
                        isSelected={v => v === guildId}
                        serialize={String}
                    />
                </div>
            </Flex>
        </Modal>
    );
}

export const openStickerUploadModal = (url: string) =>
    openModalLazy(async () => {
        // the related emoji picker is part of the same chunks
        await loadCreateStickerModal();
        return modalProps => <UploadModal url={url} modalProps={modalProps} />;
    });

export const buildCloneStickerItem = (sticker: StickerItem) =>
    buildCloneItem("Sticker", () => openCloneStickerModal(sticker));

export const editSticker = (sticker: StickerItem, guildId: string) =>
    openModalLazy(async () => {
        await loadCreateStickerModal();
        return modalProps =>
            <CreateStickerModal
                {...modalProps}
                sticker={sticker}
                guildId={guildId}
            />;
    });

export function buildStickerLinkItems(sticker: StickerItem, ParentComponent = Menu.MenuGroup) {
    if (!settings.store.stickerCopyAndOpen) return null;

    return (
        <ParentComponent key="vc-em-sticker-links">
            <Menu.MenuItem
                id="vc-copy-sticker-link"
                key="vc-copy-sticker-link"
                label="Copy Sticker Link"
                leadingAccessory={{ type: "icon", icon: LinkIcon }}
                action={() => copyWithToast(formatStickerURL(sticker, 512), "Link copied!")}
            />

            <Menu.MenuItem
                id="vc-open-sticker-link"
                key="vc-open-sticker-link"
                label="Open Sticker Link"
                leadingAccessory={{ type: "icon", icon: LinkIcon }}
                trailingIndicator={{ type: "icon", icon: TopRightArrow }}
                action={() => VencordNative.native.openExternal(formatStickerURL(sticker, 512))}
            />
        </ParentComponent>
    );
}
