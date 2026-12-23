/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./style.css";

import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { getUserSettingLazy } from "@api/UserSettings";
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
import type { RunningGame } from "@vencord/discord-types";
import { RunningGameStore, Select, TextInput, UserSettingsProtoStore, useState, useStateFromStores } from "@webpack/common";

const cl = classNameFactory("vc-autoDnd-");
const logger = new Logger("AutoDNDWhilePlaying");

const StatusSettings = getUserSettingLazy<string>("status", "status")!;
const statusQueue = new Queue(1);

let gameStatus: string | null = null;
let statusOverride: { original: string; applied: string; } | null = null;

type GameRule = "set" | "block";
type GameRules = Partial<Record<string, GameRule>>;

const ruleOptions = [
    { label: "Default", value: "default" },
    { label: "Set status", value: "set" },
    { label: "Block changes", value: "block" }
];

function handleUserSettingsChange() {
    if (statusOverride && StatusSettings.getSetting() !== statusOverride.applied) {
        statusOverride = null;
    }
}

async function applyStatus(target: string | null) {
    if (target !== gameStatus) {
        return;
    }

    const current = StatusSettings.getSetting();
    const previous = statusOverride;
    if (previous && current !== previous.applied) {
        statusOverride = null;
        return;
    }

    if (current === "invisible" && !previous) {
        return;
    }

    const next = target ?? previous?.original;
    if (!next || next === current) {
        return;
    }

    try {
        await StatusSettings.updateSetting(status => {
            if (status !== current || target !== gameStatus || previous !== statusOverride) {
                return status;
            }

            const original = previous?.original ?? current;
            statusOverride = next === original ? null : { original, applied: next };
            return next;
        });
    } catch (e) {
        if (StatusSettings.getSetting() === current) {
            statusOverride = previous;
        }
        if (gameStatus === target) {
            gameStatus = statusOverride?.applied ?? null;
        }
        logger.error("Failed to update status", e);
    }
}

function setGameStatus(target: string | null) {
    // Keep manual status changes until the game stops matching or the target changes.
    if (gameStatus === target) {
        return;
    }

    gameStatus = target;
    statusQueue.push(() => applyStatus(target));
}

function getGameRule(game: RunningGame, rules: GameRules) {
    if (game.id && rules[game.id]) {
        return rules[game.id];
    }

    return rules[game.exePath] ?? "default";
}

function setGameRule(game: RunningGame, rule: GameRule | "default") {
    const rules = { ...settings.store.gameRules };
    const key = game.id ?? game.exePath;
    delete rules[game.exePath];

    if (rule === "default") {
        delete rules[key];
    } else {
        rules[key] = rule;
    }

    settings.store.gameRules = rules;
}

function handleRunningGamesChange(games: RunningGame[]) {
    const { gameRules, statusToSet } = settings.store;
    const runningRules = games.map(game => getGameRule(game, gameRules));

    if (!games.length || runningRules.includes("block")) {
        setGameStatus(null);
        return;
    }

    const onlySelected = Object.values(gameRules).includes("set");
    const shouldSetStatus = !onlySelected || runningRules.includes("set");
    setGameStatus(shouldSetStatus ? statusToSet : null);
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

    const query = search.trim().toLocaleLowerCase();
    const filteredGames = games
        .filter(game => !game.hidden && game.name.toLocaleLowerCase().includes(query))
        .sort((a, b) => a.name.localeCompare(b.name));

    return (
        <Flex flexDirection="column" gap="12px">
            <Paragraph>
                By default, your status is changed for all games.
                <UnorderedList>
                    <li>If you set a game to "Set status", only games set to "Set status" will change your status.</li>
                    <li>If you set a game to "Block changes", your status will not be changed while that game is running.</li>
                </UnorderedList>
            </Paragraph>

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
                    {filteredGames.map(game => {
                        const rule = getGameRule(game, gameRules);

                        return (
                            <div key={game.id ?? game.exePath} className={cl("game")}>
                                <Select
                                    options={ruleOptions}
                                    isSelected={value => value === rule}
                                    select={value => setGameRule(game, value)}
                                    serialize={identity}
                                    closeOnSelect
                                />
                                <Paragraph className={cl("game-name")} title={game.name}>{game.name}</Paragraph>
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
        ]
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
