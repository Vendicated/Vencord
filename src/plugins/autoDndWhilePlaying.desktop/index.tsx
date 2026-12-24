/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./style.css";

import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { ExpandableSection } from "@components/ExpandableCard";
import { Flex } from "@components/Flex";
import { UnorderedList } from "@components/List";
import { Paragraph } from "@components/Paragraph";
import { Devs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import { identity } from "@utils/misc";
import { Queue } from "@utils/Queue";
import definePlugin, { OptionType } from "@utils/types";
import type { RunningGame, StatusSettings, UserStatus } from "@vencord/discord-types";
import { RunningGameStore, Select, TextInput, UserSettingsActionCreators, UserSettingsProtoStore, useState, useStateFromStores } from "@webpack/common";

const cl = classNameFactory("vc-autoDnd-");
const logger = new Logger("AutoDNDWhilePlaying");
const statusQueue = new Queue(1);

let gameStatus: UserStatus | null = null;
let statusOverride: { original: StatusSettings; applied: StatusSettings; } | null = null;

type GameRule = "set" | "block";
type GameRules = Record<string, { name: string; rule: GameRule; }>;

const ruleOptions = [
    { label: "Default", value: "default" },
    { label: "Set status", value: "set" },
    { label: "Block changes", value: "block" }
];

function sameStatus(a: StatusSettings, b: StatusSettings) {
    return a?.status?.value === b?.status?.value
        && (a?.statusExpiresAtMs ?? "0") === (b?.statusExpiresAtMs ?? "0");
}

function handleUserSettingsChange() {
    if (statusOverride && !sameStatus(UserSettingsProtoStore.settings.status, statusOverride.applied)) {
        statusOverride = null;
    }
}

async function applyStatus(target: UserStatus | null) {
    if (target !== gameStatus) {
        return;
    }

    const current = UserSettingsProtoStore.settings.status;
    const previous = statusOverride;
    if (previous && !sameStatus(current, previous.applied)) {
        statusOverride = null;
        return;
    }

    if (!previous && (!target || current?.status?.value === "invisible")) {
        return;
    }

    if (target === current?.status?.value && current.statusExpiresAtMs === "0") {
        return;
    }

    try {
        const actions = UserSettingsActionCreators.PreloadedUserSettingsActionCreators;
        await actions.updateAsync("status", (status: StatusSettings) => {
            if (target !== gameStatus || previous !== statusOverride || !sameStatus(status, current)) {
                return false;
            }

            const original = previous?.original ?? { ...status };
            const expiresAt = Number(original.statusExpiresAtMs);
            const expired = expiresAt > 0 && expiresAt <= Date.now();
            if (target || expired) {
                status.status = { value: target ?? "online" };
                status.statusExpiresAtMs = "0";
                status.statusCreatedAtMs = { value: String(Date.now()) };
            } else {
                status.status = original.status;
                status.statusExpiresAtMs = original.statusExpiresAtMs;
                status.statusCreatedAtMs = original.statusCreatedAtMs;
            }

            statusOverride = target ? { original, applied: status } : null;
        }, 0); // INFREQUENT_USER_ACTION
    } catch (e) {
        if (sameStatus(UserSettingsProtoStore.settings.status, current)) {
            statusOverride = previous;
        }
        if (gameStatus === target) {
            gameStatus = statusOverride?.applied.status?.value ?? null;
        }
        logger.error("Failed to update status", e);
    }
}

function setGameStatus(target: UserStatus | null) {
    // Keep manual status changes until the game stops matching or the target changes.
    if (gameStatus === target) {
        return;
    }

    gameStatus = target;
    statusQueue.push(() => applyStatus(target));
}

function getGameKey(game: RunningGame) {
    return game.id ?? `${game.exePath}:${game.name ?? ""}`;
}

function getGameRule(game: RunningGame, rules: GameRules) {
    const exactRule = rules[getGameKey(game)];
    if (exactRule) {
        return exactRule.rule;
    }

    // Discord can keep a registered game without an ID even after it starts reporting one.
    return Object.values(rules).find(entry => entry.name === game.name)?.rule;
}

function setGameRule(key: string, name: string, rule: GameRule | "default") {
    const rules = { ...settings.plain.gameRules };

    if (rule === "default") {
        delete rules[key];
    } else {
        rules[key] = { name, rule };
    }

    settings.store.gameRules = rules;
}

function handleRunningGamesChange(games: RunningGame[]) {
    const { gameRules, statusToSet } = settings.store;
    const runningRules = games
        .filter(game => !game.hidden)
        .map(game => getGameRule(game, gameRules));

    if (!runningRules.length || runningRules.includes("block")) {
        setGameStatus(null);
        return;
    }

    const onlySelected = Object.values(gameRules).some(entry => entry.rule === "set");
    const shouldSetStatus = !onlySelected || runningRules.includes("set");
    setGameStatus(shouldSetStatus ? statusToSet! : null);
}

function recheckRunningGames() {
    if (isPluginEnabled(settings.pluginName)) {
        handleRunningGamesChange(RunningGameStore.getRunningGames());
    }
}

function GameList() {
    const games = useStateFromStores([RunningGameStore], () => RunningGameStore.getGamesSeen());
    const { gameRules } = settings.use(["gameRules"]);
    const [search, setSearch] = useState("");

    const rows = new Map<string, { name: string; registered: boolean; }>();
    for (const [key, { name }] of Object.entries(gameRules)) {
        rows.set(key, { name: name || key, registered: false });
    }

    for (const game of games) {
        if (!game.hidden) {
            rows.set(getGameKey(game), { name: game.name || game.exePath, registered: true });
        }
    }

    const query = search.trim().toLocaleLowerCase();
    const filteredGames = Array.from(rows)
        .filter(([, game]) => game.name.toLocaleLowerCase().includes(query))
        .sort(([, a], [, b]) => a.name.localeCompare(b.name));

    return (
        <Flex flexDirection="column" gap="12px">
            <div>
                <Paragraph>By default, your status is changed for all games.</Paragraph>
                <UnorderedList>
                    <li>If you set a game to "Set status", only games set to "Set status" will change your status.</li>
                    <li>If you set a game to "Block changes", your status will not be changed while that game is running.</li>
                </UnorderedList>
            </div>

            <Flex gap="8px">
                <TextInput
                    value={search}
                    onChange={setSearch}
                    placeholder="Search registered games..."
                    autoFocus={false}
                />
                <Button
                    variant="secondary"
                    disabled={!Object.keys(gameRules).length}
                    onClick={() => settings.store.gameRules = {}}
                >
                    Reset all
                </Button>
            </Flex>

            {!filteredGames.length ? (
                <Paragraph>
                    {query ? `No games match "${search}"` : "Launch a game or add one to Registered Games to see it here."}
                </Paragraph>
            ) : (
                <div className={cl("games")}>
                    {filteredGames.map(([key, { name, registered }]) => {
                        const rule = gameRules[key]?.rule ?? "default";

                        return (
                            <div key={key} className={cl("game")}>
                                <Select
                                    options={ruleOptions}
                                    isSelected={value => value === rule}
                                    select={value => setGameRule(key, name, value)}
                                    serialize={identity}
                                    closeOnSelect
                                />
                                <div>
                                    <Paragraph className={cl("game-name")} title={name}>{name}</Paragraph>
                                    {!registered && (
                                        <Paragraph size="xs">Not registered. Choose "Default" to remove this rule.</Paragraph>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </Flex>
    );
}

const settings = definePluginSettings({
    statusToSet: {
        type: OptionType.SELECT,
        description: "Status to set while playing a game",
        onChange: recheckRunningGames,
        options: [
            {
                label: "Online",
                value: "online",
            },
            {
                label: "Idle",
                value: "idle",
            },
            {
                label: "Do Not Disturb",
                value: "dnd",
                default: true
            },
            {
                label: "Invisible",
                value: "invisible",
            }
        ] as const
    },
    gameRules: {
        type: OptionType.COMPONENT,
        default: {} as GameRules,
        component: () => (
            <ExpandableSection renderContent={GameList}>
                <Paragraph weight="medium" size="md">Game rules</Paragraph>
            </ExpandableSection>
        ),
        onChange: recheckRunningGames
    }
});

export default definePlugin({
    name: "AutoDNDWhilePlaying",
    description: "Automatically updates your online status when launching games",
    tags: ["Activity", "Utility"],
    authors: [Devs.thororen, Devs.Guliveer],
    settings,

    flux: {
        RUNNING_GAMES_CHANGE({ games }) {
            handleRunningGamesChange(games);
        }
    },

    start() {
        UserSettingsProtoStore.addChangeListener(handleUserSettingsChange);
        handleRunningGamesChange(RunningGameStore.getRunningGames());
    },

    stop() {
        UserSettingsProtoStore.removeChangeListener(handleUserSettingsChange);
        setGameStatus(null);
    }
});
