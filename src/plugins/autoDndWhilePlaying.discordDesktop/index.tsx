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
import { Flex } from "@components/Flex";
import { Heading } from "@components/Heading";
import { Margins } from "@components/margins";
import { Paragraph } from "@components/Paragraph";
import { Devs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType } from "@utils/types";
import type { RunningGame } from "@vencord/discord-types";
import { Checkbox, RunningGameStore, TextInput, useEffect, useRef, UserSettingsProtoStore, useState, useStateFromStores } from "@webpack/common";

const cl = classNameFactory("vc-autoDnd-");
const logger = new Logger("AutoDNDWhilePlaying");

const StatusSettings = getUserSettingLazy<string>("status", "status")!;

let savedStatus: string | null = null;
let lastStatus: string | null = null;
let pendingStatus: string | null = null;
let session = 0;
let gameChangeQueue: Promise<void> = Promise.resolve();
let statusUpdateQueue: Promise<boolean> = Promise.resolve(true);

function getGameKey(game: RunningGame) {
    return game.id ?? game.exePath;
}

function isGameKey(game: RunningGame, key: string) {
    return key === game.id || key === game.exePath;
}

function isGameSelected(game: RunningGame, selectedGames: string[]) {
    return selectedGames.some(key => isGameKey(game, key));
}

function isGameInList(games: RunningGame[], selectedGames: string[]) {
    return games.some(game => isGameSelected(game, selectedGames));
}

function setStatus(status: string, currentSession = session): Promise<boolean> {
    const task = statusUpdateQueue.then(async () => {
        if (currentSession !== session || !isPluginEnabled(settings.pluginName)) return false;

        const previousStatus = lastStatus;
        lastStatus = status;
        pendingStatus = status;

        try {
            await StatusSettings.updateSetting(status);
            return true;
        } catch (e) {
            if (lastStatus === status) lastStatus = previousStatus;
            if (pendingStatus === status) pendingStatus = null;
            logger.error("Failed to set status", e);
            return false;
        }
    });

    statusUpdateQueue = task.catch(() => false);
    return task;
}

function restoreStatus(status: string): Promise<boolean> {
    const task = statusUpdateQueue.then(async () => {
        try {
            if (StatusSettings.getSetting() === status) return true;

            await StatusSettings.updateSetting(status);
            return true;
        } catch (e) {
            logger.error("Failed to restore status", e);
            return false;
        }
    });

    statusUpdateQueue = task.catch(() => false);
    return task;
}

async function processRunningGamesChange(games: RunningGame[], currentSession: number) {
    if (currentSession !== session || !isPluginEnabled(settings.pluginName)) return;

    const status = StatusSettings.getSetting();
    const hasBlacklistedGame = settings.store.useBlacklist
        && isGameInList(games, settings.store.blacklistedGames);
    const hasMatchingGame = !hasBlacklistedGame && (settings.store.useWhitelist
        ? isGameInList(games, settings.store.whitelistedGames)
        : games.length > 0);

    if (hasMatchingGame) {
        if (status !== settings.store.statusToSet && status !== "invisible") {
            savedStatus ??= status;
            await setStatus(settings.store.statusToSet, currentSession);
        }
    } else if (savedStatus) {
        const toRestore = savedStatus;

        if (status === toRestore || await setStatus(toRestore, currentSession)) {
            if (savedStatus === toRestore) savedStatus = null;
        }
    }
}

function handleRunningGamesChange(games: RunningGame[]) {
    const currentSession = session;
    const task = gameChangeQueue.then(() => processRunningGamesChange(games, currentSession));
    gameChangeQueue = task.catch(() => {});
    return task;
}

function handleUserSettingsChange() {
    const status = StatusSettings.getSetting();

    if (status === lastStatus) {
        if (pendingStatus === status) pendingStatus = null;
        return;
    }

    if (status === pendingStatus) {
        // A delayed plugin update landed after the user picked another status, so restore their choice.
        pendingStatus = null;
        if (lastStatus) void setStatus(lastStatus);
        return;
    }

    lastStatus = status;
    savedStatus = null;
}

function selectionsEqual(a: string[], b: string[]) {
    return a.length === b.length && a.every(game => b.includes(game));
}

function GameListComponent({ setValue, listKey, title }: {
    setValue: (value: string[]) => void;
    listKey: "whitelistedGames" | "blacklistedGames";
    title: string;
}) {
    const games = useStateFromStores([RunningGameStore], () => RunningGameStore.getGamesSeen());
    const [search, setSearch] = useState("");

    const persistedGames: string[] = settings.use([listKey])[listKey] ?? [];
    const persistedGamesKey = JSON.stringify(persistedGames);
    const [selectedGames, setSelectedGames] = useState<string[]>(() => persistedGames);
    const selectedGamesRef = useRef(selectedGames);

    useEffect(() => {
        if (selectionsEqual(selectedGamesRef.current, persistedGames)) return;

        selectedGamesRef.current = persistedGames;
        setSelectedGames(persistedGames);
    }, [persistedGamesKey]);

    function updateSelectedGames(update: (selectedGames: string[]) => string[]) {
        const nextGames = update(selectedGamesRef.current);
        selectedGamesRef.current = nextGames;
        setSelectedGames(nextGames);
        setValue(nextGames);
    }

    function toggleGame(game: RunningGame, checked: boolean) {
        updateSelectedGames(selectedGames => checked
            ? [...selectedGames.filter(key => !isGameKey(game, key)), getGameKey(game)]
            : selectedGames.filter(key => !isGameKey(game, key)));
    }

    const sortedGames = [...games]
        .filter(game => !game.hidden)
        .sort((a, b) => a.name.localeCompare(b.name));

    const filteredGames = sortedGames.filter(game =>
        game.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
    );

    function selectVisibleGames() {
        updateSelectedGames(selectedGames => {
            const nextGames = [...selectedGames];
            for (const game of filteredGames) {
                if (!isGameSelected(game, nextGames)) nextGames.push(getGameKey(game));
            }
            return nextGames;
        });
    }

    const selectedCount = selectedGames.length;

    return (
        <Flex flexDirection="column" className={Margins.top8} gap="12px">
            <Flex flexDirection="column" gap="4px">
                <Heading tag="h4">{title}</Heading>
                <Paragraph>
                    This list comes from Discord's detected games in User Settings &gt; Registered Games.
                </Paragraph>
            </Flex>

            <Flex flexDirection="row" alignItems="center" justifyContent="space-between">
                <Paragraph>
                    <strong>{selectedCount}</strong> selected
                    {sortedGames.length > 0 && ` · ${sortedGames.length} available`}
                </Paragraph>
                <Flex flexDirection="row" gap="8px">
                    <Button size="small" variant="secondary" disabled={filteredGames.length === 0} onClick={selectVisibleGames}>
                        Select all
                    </Button>
                    <Button size="small" variant="secondary" disabled={selectedCount === 0} onClick={() => updateSelectedGames(() => [])}>
                        Clear
                    </Button>
                </Flex>
            </Flex>

            {sortedGames.length > 0 && (
                <TextInput
                    value={search}
                    onChange={setSearch}
                    placeholder="Search registered games..."
                    autoFocus={false}
                />
            )}

            {sortedGames.length === 0 ? (
                <div className={cl("empty")}>
                    <Heading tag="h5">No games found</Heading>
                    <Paragraph>
                        Open Discord's User Settings → Registered Games and add a game or launch one
                        so Discord can detect it. It will appear here once Discord knows about it.
                    </Paragraph>
                </div>
            ) : filteredGames.length === 0 ? (
                <Paragraph>No games match "{search}". Try a different search.</Paragraph>
            ) : (
                <div className={cl("games")}>
                    {filteredGames.map(game => {
                        const gameKey = getGameKey(game);
                        const checked = isGameSelected(game, selectedGames);

                        return (
                            <label
                                key={gameKey}
                                className={cl("game")}
                            >
                                <Checkbox
                                    value={checked}
                                    onChange={(_, value: boolean) => toggleGame(game, value)}
                                />
                                <span className={cl("game-name")}>
                                    {game.name}
                                </span>
                            </label>
                        );
                    })}
                </div>
            )}
        </Flex>
    );
}

function recheckRunningGames() {
    if (isPluginEnabled(settings.pluginName)) {
        void handleRunningGamesChange(RunningGameStore.getRunningGames())
            .catch(e => logger.error("Failed to handle running games change", e));
    }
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
    useWhitelist: {
        type: OptionType.BOOLEAN,
        description: "Only change your status when a selected game is running",
        default: false,
        onChange: recheckRunningGames
    },
    whitelistedGames: {
        type: OptionType.COMPONENT,
        default: [] as string[],
        component: props => <GameListComponent setValue={props.setValue} listKey="whitelistedGames" title="Choose allowed games" />,
        onChange: recheckRunningGames,
        hidden: () => !settings.store.useWhitelist
    },
    useBlacklist: {
        type: OptionType.BOOLEAN,
        description: "Never change your status when a blacklisted game is running",
        default: false,
        onChange: recheckRunningGames
    },
    blacklistedGames: {
        type: OptionType.COMPONENT,
        default: [] as string[],
        component: props => <GameListComponent setValue={props.setValue} listKey="blacklistedGames" title="Choose blocked games" />,
        onChange: recheckRunningGames,
        hidden: () => !settings.store.useBlacklist
    }
});

export default definePlugin({
    name: "AutoDNDWhilePlaying",
    description: "Automatically updates your online status when launching games, with optional game whitelist and blacklist",
    tags: ["Activity", "Utility"],
    authors: [Devs.thororen, Devs.Guliveer],
    settings,

    flux: {
        RUNNING_GAMES_CHANGE({ games }) {
            return handleRunningGamesChange(games);
        }
    },

    start() {
        session++;
        pendingStatus = null;
        const status = StatusSettings.getSetting();
        if (savedStatus && status !== lastStatus && status !== savedStatus) {
            savedStatus = null;
        }
        lastStatus = status;
        UserSettingsProtoStore.addChangeListener(handleUserSettingsChange);
        void statusUpdateQueue
            .then(() => handleRunningGamesChange(RunningGameStore.getRunningGames()))
            .catch(e => logger.error("Failed to handle running games change", e));
    },

    stop() {
        session++;
        const stopSession = session;
        UserSettingsProtoStore.removeChangeListener(handleUserSettingsChange);
        pendingStatus = null;

        const toRestore = savedStatus;
        if (!toRestore) {
            lastStatus = null;
            return;
        }

        void restoreStatus(toRestore).then(restored => {
            if (!restored || savedStatus !== toRestore || session !== stopSession) return;
            savedStatus = null;
            lastStatus = null;
        });
    }
});
