/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./style.css";

import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { ExpandableSection } from "@components/ExpandableCard";
import { Flex } from "@components/Flex";
import { EyeIcon, EyeOffIcon } from "@components/Icons";
import { Paragraph } from "@components/Paragraph";
import { Devs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import { Queue } from "@utils/Queue";
import definePlugin, { OptionType } from "@utils/types";
import type { RunningGame, StatusSettings, UserStatus } from "@vencord/discord-types";
import { Checkbox, RunningGameStore, TextInput, Tooltip, useEffect, UserSettingsActionCreators, UserSettingsProtoStore, useState, useStateFromStores } from "@webpack/common";

const cl = classNameFactory("vc-autoDnd-");
const logger = new Logger("AutoDNDWhilePlaying");
const statusQueue = new Queue(1);

let gameStatus: UserStatus | null = null;
let statusOverride: { original: StatusSettings; applied: StatusSettings; } | null = null;

type GameRule = { name: string; enabled: boolean; };
type GameRules = Record<string, GameRule>;
type GameLike = {
    id?: string | null;
    exePath?: string | null;
    name?: string | null;
    gameName?: string | null;
};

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

function getGameName(game: GameLike) {
    return game.name || game.gameName || game.exePath || "";
}

function getGameKey(game: GameLike) {
    return game.id ?? `${game.exePath ?? ""}:${getGameName(game)}`;
}

function getGameRule(game: GameLike, rules: GameRules = {}) {
    const key = getGameKey(game);
    const name = getGameName(game);
    return {
        key,
        name,
        rule: rules[key] ?? Object.values(rules).find(entry => entry?.name === name)
    };
}

function getGameEnabled(game: GameLike, rules: GameRules) {
    return getGameRule(game, rules).rule?.enabled ?? settings.store.defaultEnabled;
}

function syncRegisteredGames() {
    if (!RunningGameStore.isGamesSeenLoaded()) {
        return;
    }

    const registeredGames = RunningGameStore.getGamesSeen().filter(game => !game.hidden);
    const currentRules = settings.store.gameRules ?? {};
    const nextRules: GameRules = {};

    for (const game of registeredGames) {
        const { key, name, rule } = getGameRule(game, currentRules);

        // Preserve a rule if Discord changes a game's key after registration.
        nextRules[key] = {
            name: name || key,
            enabled: rule?.enabled ?? settings.store.defaultEnabled
        };
    }

    const hasChanged = Object.keys(nextRules).length !== Object.keys(currentRules).length
        || Object.entries(nextRules).some(([key, rule]) =>
            currentRules[key]?.name !== rule.name || currentRules[key]?.enabled !== rule.enabled
        );

    if (hasChanged) {
        settings.store.gameRules = nextRules;
    }
}

function isRegisteredGame(game: RunningGame, registeredGames: RunningGame[]) {
    return registeredGames.some(registered =>
        (game.id != null && registered.id === game.id)
        || (game.exePath && registered.exePath === game.exePath)
    );
}

function handleRunningGamesChange(games: RunningGame[]) {
    syncRegisteredGames();

    const registeredGames = RunningGameStore.isGamesSeenLoaded()
        ? RunningGameStore.getGamesSeen().filter(game => !game.hidden)
        : [];
    const { gameRules, statusToSet } = settings.store;
    const hasEnabledGameRunning = games.some(game =>
        !game.hidden
        && isRegisteredGame(game, registeredGames)
        && getGameEnabled(game, gameRules)
    );

    setGameStatus(hasEnabledGameRunning ? statusToSet! : null);
}

function recheckRunningGames() {
    if (isPluginEnabled(settings.pluginName)) {
        handleRunningGamesChange(RunningGameStore.getRunningGames());
    }
}

function setGamesEnabled(games: { key: string; name: string; }[], enabled: boolean) {
    const gameRules = { ...(settings.plain.gameRules ?? {}) };

    for (const { key, name } of games) {
        gameRules[key] = { name, enabled };
    }

    settings.store.gameRules = gameRules;
}

function GameList() {
    const games = useStateFromStores([RunningGameStore], () =>
        RunningGameStore.isGamesSeenLoaded()
            ? RunningGameStore.getGamesSeen().filter(game => !game.hidden)
            : []
    );
    const { gameRules, defaultEnabled } = settings.use(["gameRules", "defaultEnabled"]);
    const [search, setSearch] = useState("");

    useEffect(() => {
        syncRegisteredGames();
    }, [games]);

    const query = search.trim().toLocaleLowerCase();
    const filteredGames = games
        .map(game => {
            const key = getGameKey(game);
            return {
                key,
                name: getGameName(game) || key
            };
        })
        .filter(game => game.name.toLocaleLowerCase().includes(query))
        .sort((a, b) => a.name.localeCompare(b.name));

    return (
        <Flex flexDirection="column" gap="12px">
            <Paragraph size="md">
                Enabled games are considered when changing your status. If multiple games are running, an enabled game is enough to apply the selected status.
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
                    disabled={!filteredGames.length}
                    onClick={() => setGamesEnabled(filteredGames, true)}
                >
                    Enable All
                </Button>
                <Button
                    variant="secondary"
                    disabled={!filteredGames.length}
                    onClick={() => setGamesEnabled(filteredGames, false)}
                >
                    Disable All
                </Button>
            </Flex>

            {!filteredGames.length ? (
                <Paragraph>
                    {query ? `No games match "${search}"` : "Add a game to Registered Games to see it here."}
                </Paragraph>
            ) : (
                <div className={cl("games")}>
                    {filteredGames.map(({ key, name }) => (
                        <label key={key} className={cl("game")}>
                            <Paragraph size="md" className={cl("game-name")} title={name}>{name}</Paragraph>
                            <Checkbox
                                value={gameRules?.[key]?.enabled ?? defaultEnabled}
                                onChange={(_, enabled) => setGamesEnabled([{ key, name }], enabled)}
                            />
                        </label>
                    ))}
                </div>
            )}
        </Flex>
    );
}

interface RegisteredGameProps {
    rawGame: GameLike;
}

function GameToggleIcon({ game }: { game: GameLike; }) {
    const { gameRules, defaultEnabled } = settings.use(["gameRules", "defaultEnabled"]);
    const { key, name, rule } = getGameRule(game, gameRules ?? {});
    const enabled = rule?.enabled ?? defaultEnabled;
    const label = `Auto status change for this game is ${enabled ? "enabled" : "disabled"}`;

    function toggleGame(event: React.MouseEvent<HTMLButtonElement>) {
        event.stopPropagation();
        event.preventDefault();

        if (!name && !game.id) return;

        settings.store.gameRules = {
            ...(settings.plain.gameRules ?? {}),
            [key]: {
                name: name || key,
                enabled: !enabled
            }
        };
    }

    return (
        <Tooltip text={label}>
            {tooltipProps => (
                <button
                    {...tooltipProps}
                    type="button"
                    className={cl("toggle")}
                    aria-label={label}
                    aria-pressed={enabled}
                    onClick={toggleGame}
                >
                    {enabled ? <EyeIcon width={20} height={20} aria-hidden="true" focusable="false" /> : <EyeOffIcon width={20} height={20} aria-hidden="true" focusable="false" />}
                </button>
            )}
        </Tooltip>
    );
}

function RegisteredGameToggleButton(props: RegisteredGameProps) {
    return (
        <ErrorBoundary noop>
            <GameToggleIcon game={props.rawGame} />
        </ErrorBoundary>
    );
}

const settings = definePluginSettings({
    statusToSet: {
        type: OptionType.SELECT,
        description: "Status to set while playing an enabled game",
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
    defaultEnabled: {
        type: OptionType.BOOLEAN,
        description: "Enable newly registered games by default",
        default: true
    },
    gameRules: {
        type: OptionType.COMPONENT,
        default: {} as GameRules,
        component: () => (
            <ExpandableSection renderContent={GameList}>
                <Paragraph weight="medium" size="md">Game settings</Paragraph>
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

    patches: [
        {
            find: 'navId:"registered-game-overflow-menu"',
            replacement: {
                match: /\(0,\i\.jsx\)\(\i\.m,\{text:\i\.intl\.string\(\i\.t\.\i\),[\s\S]{0,100}?children:\(0,\i\.jsx\)\(\i\.I,\{checked:(\i)\.detectable&&/,
                replace: (match, game) => `$self.RegisteredGameToggleButton({rawGame:${game}}),${match}`
            }
        }
    ],

    RegisteredGameToggleButton,

    flux: {
        RUNNING_GAMES_CHANGE({ games }) {
            syncRegisteredGames();
            handleRunningGamesChange(games);
        }
    },

    start() {
        RunningGameStore.addChangeListener(syncRegisteredGames);
        syncRegisteredGames();
        UserSettingsProtoStore.addChangeListener(handleUserSettingsChange);
        handleRunningGamesChange(RunningGameStore.getRunningGames());
    },

    stop() {
        RunningGameStore.removeChangeListener(syncRegisteredGames);
        UserSettingsProtoStore.removeChangeListener(handleUserSettingsChange);
        setGameStatus(null);
    }
});
