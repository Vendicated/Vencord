/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ApplicationCommandInputType, ApplicationCommandOptionType, findOption, sendBotMessage } from "@api/Commands";
import { Button } from "@components/Button";
import { Flex } from "@components/Flex";
import { Paragraph } from "@components/Paragraph";
import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";
import { RestAPI, showToast, useEffect, useState } from "@webpack/common";

const HOUSES = [
    { id: 1, key: "bravery", name: "Bravery", flag: 1 << 6 },
    { id: 2, key: "brilliance", name: "Brilliance", flag: 1 << 7 },
    { id: 3, key: "balance", name: "Balance", flag: 1 << 8 },
] as const;

const houseName = (id: number) => HOUSES.find(h => h.id === id)?.name ?? "None";

async function fetchCurrentHouse() {
    const { body } = await RestAPI.get({ url: "/users/@me" });
    return HOUSES.find(h => body.public_flags & h.flag)?.id ?? 0;
}

// houseId 0 leaves HypeSquad
async function setHouse(houseId: number) {
    try {
        if (houseId === 0)
            await RestAPI.del({ url: "/hypesquad/online" });
        else
            await RestAPI.post({ url: "/hypesquad/online", body: { house_id: houseId } });

        showToast({ text: houseId === 0 ? "Left HypeSquad" : `Joined HypeSquad ${houseName(houseId)}`, variant: "success" });
        return true;
    } catch (e: any) {
        showToast({ text: `Failed to change HypeSquad house: ${e?.body?.message ?? e?.status ?? e}`, variant: "critical" });
        return false;
    }
}

function HouseSwitcher() {
    const [current, setCurrent] = useState<number | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        fetchCurrentHouse().then(setCurrent, () => setCurrent(0));
    }, []);

    async function select(id: number) {
        setBusy(true);
        if (await setHouse(id)) setCurrent(id);
        setBusy(false);
    }

    return (
        <>
            <Paragraph>Current house: {current === null ? "Loading…" : houseName(current)}</Paragraph>
            <Flex style={{ marginTop: 8 }}>
                {HOUSES.map(h => (
                    <Button
                        key={h.id}
                        variant={current === h.id ? "positive" : "primary"}
                        disabled={busy || current === null || current === h.id}
                        onClick={() => select(h.id)}
                    >
                        {h.name}
                    </Button>
                ))}
                <Button
                    variant="dangerPrimary"
                    disabled={busy || !current}
                    onClick={() => select(0)}
                >
                    Leave
                </Button>
            </Flex>
        </>
    );
}

export default definePlugin({
    name: "HypeSquadChanger",
    description: "Switch your HypeSquad house from plugin settings or with /hypesquad",
    authors: [Devs.Squl032],
    tags: ["Customisation", "Commands"],

    settingsAboutComponent: HouseSwitcher,

    commands: [{
        name: "hypesquad",
        description: "Switch, leave or check your HypeSquad house",
        inputType: ApplicationCommandInputType.BUILT_IN,
        options: [{
            name: "house",
            description: "House to join, leave, or status",
            type: ApplicationCommandOptionType.STRING,
            required: true,
            choices: [
                ...HOUSES.map(h => ({ name: h.key, label: h.name, value: h.key })),
                { name: "leave", label: "Leave", value: "leave" },
                { name: "status", label: "Status", value: "status" },
            ],
        }],
        async execute(args, { channel }) {
            const choice = findOption<string>(args, "house", "");

            if (choice === "status") {
                try {
                    sendBotMessage(channel.id, { content: `Your current HypeSquad house: **${houseName(await fetchCurrentHouse())}**` });
                } catch {
                    sendBotMessage(channel.id, { content: "Failed to fetch your HypeSquad house." });
                }
                return;
            }

            const id = choice === "leave" ? 0 : HOUSES.find(h => h.key === choice)?.id;
            if (id !== undefined) await setHouse(id);
        },
    }],
});
