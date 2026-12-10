/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 RichTV
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { showNotification } from "@api/Notifications";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { Devs } from "@utils/constants";
import { Paragraph } from "@components/Paragraph";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType } from "@utils/types";
import { findByCodeLazy, findByPropsLazy, findComponentByCodeLazy, findStoreLazy } from "@webpack";
import { ChannelStore, FluxDispatcher, React, RestAPI, Tooltip } from "@webpack/common";

const logger = new Logger("CompleteDiscordQuest");

// --- Discord Stores & Webpack Modules ---
const QuestsStore = findByPropsLazy("getQuest");
const RunningGameStore = findByPropsLazy("getRunningGames", "getGameForPID");
const ApplicationStreamingStore = findByPropsLazy("getStreamerActiveStreamMetadata");
const GuildChannelStore = findByPropsLazy("getAllGuilds", "getChannels");


const QuestApplyAction = findByCodeLazy('type:"QUESTS_ENROLL_BEGIN"');
const QuestLocationMap = findByPropsLazy("QUEST_HOME_DESKTOP", "11");
const CountBadge = findComponentByCodeLazy("renderBadgeCount", "disableColor");
const NavigationUtils = findByPropsLazy("transitionTo");

// --- Settings Definition ---
const settings = definePluginSettings({
    acceptQuestsAutomatically: {
        type: OptionType.BOOLEAN,
        description: "Accept available quests automatically.",
        default: false,
        onChange: () => updateQuests()
    },
    hasAcceptedToUsePlugin: {
        type: OptionType.BOOLEAN,
        description: "Issue Consent (Set by warning popup. If disabled, quest completion will not run).",
        default: false,
        onChange: (val: boolean) => {
            if (!val) {
                stopAllFarming();
                showNotification({
                    title: "CompleteDiscordQuest",
                    body: "Consent is required. Farming stopped.",
                    color: "var(--status-danger)"
                });
            } else {
                updateQuests();
            }
        }
    },
    completeQuestsSequentially: {
        type: OptionType.BOOLEAN,
        description: "Complete quests one at a time.",
        default: true,
        onChange: (val: boolean) => {
            if (val) stopCompletingAll();
            updateQuests();
        }
    },
    showQuestsButtonBadges: {
        type: OptionType.BOOLEAN,
        description: "Show status badges on the quests button.",
        default: true
    },
    // Quest Type Filters
    farmVideos: {
        type: OptionType.BOOLEAN,
        description: "Farm video quests automatically.",
        default: true,
        onChange: () => updateQuests()
    },
    farmPlayOnDesktop: {
        type: OptionType.BOOLEAN,
        description: "Farm desktop game quests automatically.",
        default: true,
        onChange: () => updateQuests()
    },
    farmStreamOnDesktop: {
        type: OptionType.BOOLEAN,
        description: "Farm streaming quests automatically.",
        default: true,
        onChange: () => updateQuests()
    },
    farmPlayActivity: {
        type: OptionType.BOOLEAN,
        description: "Farm activity quests automatically.",
        default: true,
        onChange: () => updateQuests()
    },
    // Reward Filters
    farmRewardCodes: {
        type: OptionType.BOOLEAN,
        description: "Farm reward codes automatically.",
        default: true,
        onChange: () => updateQuests()
    },
    farmInGame: {
        type: OptionType.BOOLEAN,
        description: "Farm in-game quest rewards automatically.",
        default: true,
        onChange: () => updateQuests()
    },
    farmCollectibles: {
        type: OptionType.BOOLEAN,
        description: "Farm Discord avatar decorations/collectibles automatically.",
        default: true,
        onChange: () => updateQuests()
    },
    farmVirtualCurrency: {
        type: OptionType.BOOLEAN,
        description: "Farm virtual currency (Orbs) automatically.",
        default: true,
        onChange: () => updateQuests()
    },
    farmFractionalPremium: {
        type: OptionType.BOOLEAN,
        description: "Farm fractional Nitro/premium automatically.",
        default: true,
        onChange: () => updateQuests()
    },
    questMenuFilter: {
        type: OptionType.SELECT,
        description: "Default sort order in the quest menu.",
        options: [
            { label: "Suggested", value: "suggested" },
            { label: "Most Recent", value: "most_recent" },
            { label: "Expiring Soon", value: "expiring_soon" },
            { label: "Started", value: "recently_enrolled", default: true }
        ],
        onChange: () => syncQuestMenuSort(navigationHistory?.location, true)
    }
});

// --- Types & Constants ---
interface QuestJob {
    quest: any;
    taskName: string;
    cleanups: Set<() => void>;
}

const taskSettings: Record<string, keyof typeof settings.store> = {
    WATCH_VIDEO: "farmVideos",
    PLAY_ON_DESKTOP: "farmPlayOnDesktop",
    STREAM_ON_DESKTOP: "farmStreamOnDesktop",
    PLAY_ACTIVITY: "farmPlayActivity",
    WATCH_VIDEO_ON_MOBILE: "farmVideos"
};

const questSortValues = new Set(["suggested", "most_recent", "expiring_soon", "recently_enrolled"]);

// --- State Variables ---
let running = false;
let generation = 0;
let updatingQuests = false;
let stoppingJobs = false;
let updateTimer: ReturnType<typeof setTimeout> | undefined;
let navigationHistory: any = null;
let unlistenHistory: (() => void) | null = null;
let wasStreaming = false;
let lastStreamViewerCount = 0;

const completingQuests = new Map<string, boolean>();
const fakeGames = new Map<string, any>();
const fakeApplications = new Map<string, any>();
const jobs = new Map<string, QuestJob>();
const enrollingQuests = new Set<string>();
const ignoredQuests = new Set<string>();
const stalledStreamQuests = new Set<string>();

// --- Helper Functions ---
function getNavigationHistory() {
    if (!NavigationUtils || typeof NavigationUtils !== "object") return undefined;
    for (const value of Object.values(NavigationUtils)) {
        if (typeof value !== "function" || value.length !== 0) continue;
        try {
            const candidate = (value as () => any)();
            if (candidate && typeof candidate.listen === "function" && typeof candidate.replace === "function" && candidate.location) {
                return candidate;
            }
        } catch { /* ignore */ }
    }
    return undefined;
}

function syncQuestMenuSort(location: any, forceApply = false) {
    if (!navigationHistory || !location) return;
    const pathname = typeof location.pathname === "string" ? location.pathname.split(/[?#]/)[0] : "";
    if (pathname !== "/quest-home" && pathname !== "/quests") return;

    const params = new URLSearchParams(location.search ?? "");
    if (params.has("quest_id") || location.hash) return;

    const currentSort = params.get("sort");
    if (!forceApply && currentSort && questSortValues.has(currentSort)) {
        if (settings.store.questMenuFilter !== currentSort) {
            settings.store.questMenuFilter = currentSort as any;
        }
        return;
    }

    const desiredSort = questSortValues.has(settings.store.questMenuFilter)
        ? settings.store.questMenuFilter
        : "recently_enrolled";
    if (currentSort === desiredSort) return;

    params.set("sort", desiredSort);
    navigationHistory.replace({
        pathname: location.pathname,
        search: `?${params.toString()}`,
        hash: location.hash,
        state: location.state
    });
}

function onStreamingChange() {
    if (!running) return;
    const activeStream = ApplicationStreamingStore?.getCurrentUserActiveStream?.();
    const isStreaming = Boolean(activeStream);
    const viewerCount = activeStream && typeof ApplicationStreamingStore?.getViewerIds === "function"
        ? (ApplicationStreamingStore.getViewerIds(activeStream)?.length ?? 0)
        : 0;
    const shouldResume = (isStreaming && !wasStreaming)
        || (isStreaming && viewerCount > 0 && lastStreamViewerCount === 0);

    wasStreaming = isStreaming;
    lastStreamViewerCount = viewerCount;

    if (shouldResume && stalledStreamQuests.size > 0) {
        for (const id of stalledStreamQuests) {
            ignoredQuests.delete(id);
        }
        stalledStreamQuests.clear();
        scheduleQuestUpdate();
    }
}

function stopCompletingAll() {
    stoppingJobs = true;
    for (const job of [...jobs.values()]) finishJob(job);
    completingQuests.clear();
    stoppingJobs = false;
}

function stopAllFarming() {
    stopCompletingAll();
    enrollingQuests.clear();
    stalledStreamQuests.clear();

    if (fakeGames.size > 0) {
        const removedGames = Array.from(fakeGames.values());
        fakeGames.clear();
        const games = RunningGameStore.getRunningGames();
        FluxDispatcher.dispatch({ type: "RUNNING_GAMES_CHANGE", removed: removedGames, added: games, games });
    }

    fakeApplications.clear();
    ignoredQuests.clear();
}

function getQuestTask(quest: any): string | undefined {
    const tasks = (quest?.config?.taskConfig ?? quest?.config?.taskConfigV2)?.tasks;
    return Object.keys(taskSettings).find(name => {
        if (!tasks?.[name] || !settings.store[taskSettings[name]]) return false;
        if (name === "PLAY_ON_DESKTOP" && !RunningGameStore) return false;
        if (name === "STREAM_ON_DESKTOP" && !ApplicationStreamingStore) return false;
        return name.startsWith("WATCH_VIDEO") || typeof (window as any).DiscordNative !== "undefined";
    });
}

function isQuestEligibleForFarming(quest: any): boolean {
    if (!quest || ignoredQuests.has(quest.id) || !getQuestTask(quest)) return false;
    const rewards = quest.config?.rewardsConfig?.rewards;
    if (!Array.isArray(rewards)) return false;

    const rewardSettings: (keyof typeof settings.store | null)[] = [
        null,
        "farmRewardCodes",
        "farmInGame",
        "farmCollectibles",
        "farmVirtualCurrency",
        "farmFractionalPremium"
    ];

    return rewards.some(reward => {
        const settingKey = rewardSettings[reward.type];
        return settingKey ? settings.store[settingKey] === true : false;
    });
}

function scheduleQuestUpdate() {
    if (!running) return;
    clearTimeout(updateTimer);
    updateTimer = setTimeout(() => updateQuests(), 1000);
}

function updateQuests() {
    if (!running || updatingQuests || stoppingJobs) return;
    if (!settings.store.hasAcceptedToUsePlugin) {
        stopAllFarming();
        return;
    }

    updatingQuests = true;
    try {
        const available = [...QuestsStore.quests.values()].filter((q: any) =>
            new Date(q.config?.expiresAt).getTime() > Date.now()
        );
        const completable = available.filter((q: any) => q.userStatus?.enrolledAt && !q.userStatus?.completedAt);

        for (const [id, job] of jobs) {
            const quest = completable.find((q: any) => q.id === id);
            if (!quest || !isQuestEligibleForFarming(quest) || !settings.store[taskSettings[job.taskName]]) {
                finishJob(job);
            }
        }

        for (const quest of completable) {
            if (jobs.has(quest.id)) continue;
            if (settings.store.completeQuestsSequentially && jobs.size > 0) break;
            if (isQuestEligibleForFarming(quest)) void completeQuest(quest);
        }

        if (settings.store.acceptQuestsAutomatically) {
            for (const quest of available) {
                if (settings.store.completeQuestsSequentially && (jobs.size > 0 || enrollingQuests.size > 0)) break;
                if (!quest.userStatus?.enrolledAt && !quest.userStatus?.completedAt && isQuestEligibleForFarming(quest)) {
                    void acceptQuest(quest);
                }
            }
        }
    } finally {
        updatingQuests = false;
    }
}

async function acceptQuest(quest: any) {
    if (!running || !settings.store.acceptQuestsAutomatically || enrollingQuests.has(quest.id)) return;
    if (!QuestApplyAction || !QuestLocationMap) {
        logger.warn("Automatic enrollment is unavailable; accept quests in Discord's quest menu.");
        return;
    }

    const currentGen = generation;
    enrollingQuests.add(quest.id);
    try {
        await QuestApplyAction(quest.id, {
            questContent: QuestLocationMap.QUEST_HOME_DESKTOP,
            questContentCTA: "ACCEPT_QUEST",
            sourceQuestContent: 0
        });
    } catch (err) {
        logger.error("Failed to accept quest", quest.id, err);
        if (currentGen === generation) ignoredQuests.add(quest.id);
    } finally {
        if (currentGen === generation) {
            enrollingQuests.delete(quest.id);
            scheduleQuestUpdate();
        }
    }
}

function isJobActive(job: QuestJob): boolean {
    return Boolean(
        running &&
        settings.store.hasAcceptedToUsePlugin &&
        settings.store[taskSettings[job.taskName]] &&
        jobs.get(job.quest.id) === job
    );
}

function finishJob(job: QuestJob, ignore = false) {
    if (jobs.get(job.quest.id) !== job) return;
    jobs.delete(job.quest.id);
    completingQuests.delete(job.quest.id);
    if (ignore) ignoredQuests.add(job.quest.id);

    for (const cleanup of job.cleanups) {
        try { cleanup(); } catch (err) { logger.error("Quest cleanup failed", err); }
    }
    scheduleQuestUpdate();
}

function waitForJob(job: QuestJob, ms: number): Promise<boolean> {
    if (!isJobActive(job)) return Promise.resolve(false);
    return new Promise(resolve => {
        const cancel = () => {
            clearTimeout(timer);
            job.cleanups.delete(cancel);
            resolve(false);
        };
        const timer = setTimeout(() => {
            job.cleanups.delete(cancel);
            resolve(isJobActive(job));
        }, ms);
        job.cleanups.add(cancel);
    });
}

async function requestForJob(job: QuestJob, method: "get" | "post", url: string, body?: any) {
    let delay = 5000;
    while (isJobActive(job)) {
        try {
            const res = await RestAPI[method](body === undefined ? { url } : { url, body });
            return isJobActive(job) ? res : undefined;
        } catch (err: any) {
            if (!isJobActive(job)) return;
            if (err.status >= 400 && err.status < 500 && err.status !== 429) throw err;
            logger.warn(`Retrying quest ${job.quest.id}`, err);
            const retryAfter = Number(err.body?.retry_after);
            if (!await waitForJob(job, retryAfter > 0 ? retryAfter * 1000 : delay)) return;
            delay = Math.min(delay * 2, 300000);
        }
    }
}

function monitorHeartbeat(job: QuestJob, target: number) {
    let lastProgress = Number(
        job.quest.userStatus?.progress?.[job.taskName]?.value ??
        job.quest.userStatus?.streamProgressSeconds ??
        0
    );
    let lastUpdate = Date.now();

    const onHeartbeat = (event: any) => {
        const id = event.questId ?? event.quest_id ?? event.quest?.id;
        if (id !== job.quest.id || !isJobActive(job)) return;
        const status = event.userStatus ?? event.user_status;
        const progress = Number(status?.progress?.[job.taskName]?.value ?? status?.streamProgressSeconds);

        if (progress > lastProgress) {
            lastProgress = progress;
            lastUpdate = Date.now();
        }
        if (status?.completedAt || status?.completed_at || progress >= target) {
            finishJob(job, true);
        }
    };

    FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", onHeartbeat);
    job.cleanups.add(() => FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", onHeartbeat));

    const timer = setInterval(() => {
        if (!isJobActive(job)) {
            finishJob(job);
        } else if (Date.now() - lastUpdate > 120000) {
            if (job.taskName === "STREAM_ON_DESKTOP") {
                stalledStreamQuests.add(job.quest.id);
                logger.warn(`No progress for ${job.quest.id}; skipping until you start streaming or restart.`);
            } else {
                logger.warn(`No progress for ${job.quest.id}; skipping until restart.`);
            }
            finishJob(job, true);
        }
    }, 10000);

    job.cleanups.add(() => clearInterval(timer));
}

async function completeQuest(quest: any) {
    const taskName = getQuestTask(quest);
    if (!running || !settings.store.hasAcceptedToUsePlugin || !taskName || jobs.has(quest.id)) return;
    if (taskName === "STREAM_ON_DESKTOP" && fakeApplications.size > 0) return;

    const task = (quest.config.taskConfig ?? quest.config.taskConfigV2).tasks[taskName];
    const target = Number(task.target);
    const applicationId = quest.config.application?.id ?? task.applications?.[0]?.id;

    if (!Number.isFinite(target) || target <= 0 ||
        (["PLAY_ON_DESKTOP", "STREAM_ON_DESKTOP"].includes(taskName) && !applicationId)) {
        ignoredQuests.add(quest.id);
        scheduleQuestUpdate();
        return;
    }

    const job: QuestJob = { quest, taskName, cleanups: new Set() };
    jobs.set(quest.id, job);
    completingQuests.set(quest.id, true);

    const questName = quest.config.messages?.questName ?? quest.id;
    let done = Number(quest.userStatus?.progress?.[taskName]?.value ?? quest.userStatus?.streamProgressSeconds ?? 0);
    const pid = Math.floor(Math.random() * 30000) + 1000;

    try {
        if (taskName.startsWith("WATCH_VIDEO")) {
            let completed = false;
            while (done < target) {
                const step = Math.min(7, target - done);
                if (!await waitForJob(job, step * 1000)) return;
                const res = await requestForJob(job, "post", `/quests/${quest.id}/video-progress`, {
                    timestamp: Math.min(target, done + step + Math.random())
                });
                if (!res) return;
                done = Math.min(target, done + step);
                completed = res.body?.completed_at != null;
                if (completed) break;
            }
            if (!completed && !await requestForJob(job, "post", `/quests/${quest.id}/video-progress`, { timestamp: target })) return;
            finishJob(job, true);

        } else if (taskName === "PLAY_ON_DESKTOP") {
            const res = await requestForJob(job, "get", `/applications/public?application_ids=${applicationId}`);
            if (!res) return;
            const app = res.body?.[0];
            if (!app?.name) throw new Error("Application details were not returned by Discord.");

            const exeName = app.executables?.find((x: any) => x.os === "win32")?.name?.replace(">", "")
                ?? app.name.replace(/[\/\\:*?"<>|]/g, "");

            const fakeGame = {
                cmdLine: `C:\\Program Files\\${app.name}\\${exeName}`,
                exeName,
                exePath: `c:/program files/${app.name.toLowerCase()}/${exeName}`,
                hidden: false,
                isLauncher: false,
                id: applicationId,
                name: app.name,
                pid,
                pidPath: [pid],
                processName: app.name,
                start: Date.now()
            };

            const removed = fakeGames.size ? [] : RunningGameStore.getRunningGames();
            fakeGames.set(quest.id, fakeGame);

            job.cleanups.add(() => {
                fakeGames.delete(quest.id);
                const games = RunningGameStore.getRunningGames();
                FluxDispatcher.dispatch({
                    type: "RUNNING_GAMES_CHANGE",
                    removed: [fakeGame],
                    added: fakeGames.size ? [] : games,
                    games
                });
            });

            monitorHeartbeat(job, target);
            FluxDispatcher.dispatch({
                type: "RUNNING_GAMES_CHANGE",
                removed,
                added: [fakeGame],
                games: [...fakeGames.values()]
            });

        } else if (taskName === "STREAM_ON_DESKTOP") {
            fakeApplications.set(quest.id, { id: applicationId, pid, sourceName: null });
            job.cleanups.add(() => fakeApplications.delete(quest.id));
            monitorHeartbeat(job, target);
            showNotification({
                title: "CompleteDiscordQuest",
                body: `${questName}: stream a window in a voice channel with at least one other person.`
            });

        } else if (taskName === "PLAY_ACTIVITY") {
            const guilds: any[] = Object.values(GuildChannelStore?.getAllGuilds?.() ?? {});
            const voiceGuild = guilds.find(g => g?.VOCAL?.some((v: any) => v.channel?.id));
            const guildVoiceChannel = voiceGuild?.VOCAL?.find((v: any) => v.channel?.id)?.channel;

            const fallbackChannelId =
                guildVoiceChannel?.id ??
                ChannelStore?.getSortedPrivateChannels?.()?.[0]?.id;

            if (!fallbackChannelId) {
                throw new Error("Kein Voice- oder DM-Kanal für die Activity-Quest gefunden.");
            }

            // Für Server-Voice-Channels nutzt Discord guild:<guildId>:<channelId>:<appId>, für DMs call:<channelId>:1
            const streamKey = guildVoiceChannel?.guild_id && applicationId
                ? `guild:${guildVoiceChannel.guild_id}:${guildVoiceChannel.id}:${applicationId}`
                : `call:${fallbackChannelId}:1`;

            while (isJobActive(job)) {
                const res = await requestForJob(job, "post", `/quests/${quest.id}/heartbeat`, {
                    stream_key: streamKey,
                    terminal: false
                });
                if (!res) return;

                const progress = Number(
                    res.body?.progress?.PLAY_ACTIVITY?.value ??
                    res.body?.user_status?.progress?.PLAY_ACTIVITY?.value
                );
                if (!Number.isFinite(progress)) {
                    throw new Error("Discord hat keinen Activity-Fortschritt zurückgegeben.");
                }

                if (progress >= target) {
                    if (!await requestForJob(job, "post", `/quests/${quest.id}/heartbeat`, {
                        stream_key: streamKey,
                        terminal: true
                    })) return;
                    finishJob(job, true);
                    break;
                }
                if (!await waitForJob(job, 20000)) return;
            }
        }
    } catch (err) {
        if (jobs.get(quest.id) !== job) return;
        logger.error(`Failed to complete ${questName}`, err);
        finishJob(job, true);
    }
}

// --- UI Components (Badges & Consent Modal) ---
function getQuestsStatus() {
    if (!QuestsStore?.quests) return { enrollable: 0, enrolled: 0, claimable: 0, claimed: 0, expired: 0 };
    const availableQuests = [...QuestsStore.quests.values()];
    return availableQuests.reduce((acc, x: any) => {
        if (new Date(x.config?.expiresAt).getTime() < Date.now()) acc.expired++;
        else if (x.userStatus?.claimedAt) acc.claimed++;
        else if (x.userStatus?.completedAt) acc.claimable++;
        else if (x.userStatus?.enrolledAt) acc.enrolled++;
        else acc.enrollable++;
        return acc;
    }, { enrollable: 0, enrolled: 0, claimable: 0, claimed: 0, expired: 0 });
}

function QuestsCountBadges() {
    if (!settings.store.showQuestsButtonBadges) return null;

    const [status, setStatus] = React.useState(getQuestsStatus);

    React.useEffect(() => {
        const listener = () => setStatus(getQuestsStatus());
        QuestsStore?.addChangeListener(listener);
        return () => QuestsStore?.removeChangeListener(listener);
    }, []);

    if (!CountBadge) return null;

    return (
        <div
            style={{
                display: "flex",
                flexDirection: "row",
                justifyContent: "flex-end",
                alignItems: "center",
                gap: "5px",
                marginLeft: "auto",
                flexShrink: 0
            }}
            className="quest-button-badges"
        >
            {status.enrollable > 0 && (
                <Tooltip text="Enrollable">
                    {props => <CountBadge {...props} count={status.enrollable} color="var(--status-danger)" />}
                </Tooltip>
            )}
            {status.enrolled > 0 && (
                <Tooltip text="Enrolled">
                    {props => <CountBadge {...props} count={status.enrolled} color="var(--status-warning)" />}
                </Tooltip>
            )}
            {status.claimable > 0 && (
                <Tooltip text="Claimable">
                    {props => <CountBadge {...props} count={status.claimable} color="var(--status-positive)" />}
                </Tooltip>
            )}
            {status.claimed > 0 && (
                <Tooltip text="Claimed">
                    {props => <CountBadge {...props} count={status.claimed} color="var(--blurple-50)" />}
                </Tooltip>
            )}
        </div>
    );
}

function ensureConsent(): Promise<boolean> {
    if (settings.store.hasAcceptedToUsePlugin) return Promise.resolve(true);

    const warningImage = "https://gist.github.com/user-attachments/assets/98474d24-3985-4986-b0f3-09fa254f4cf6";

    return new Promise(resolve => {
        const container = document.createElement("div");
        document.body.appendChild(container);

        const finish = (accepted: boolean) => {
            settings.store.hasAcceptedToUsePlugin = accepted;
            container.remove();
            resolve(accepted);
        };

        const ModalOverlay = () => (
            <div
                style={{
                    position: "fixed",
                    inset: 0,
                    backgroundColor: "rgba(0, 0, 0, 0.85)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    zIndex: 99999
                }}
            >
                <div
                    style={{
                        backgroundColor: "var(--background-primary, #313338)",
                        color: "var(--text-normal, #dbdee1)",
                        borderRadius: "8px",
                        padding: "20px",
                        maxWidth: "460px",
                        width: "90%",
                        display: "flex",
                        flexDirection: "column",
                        gap: "14px",
                        textAlign: "center",
                        boxShadow: "0 8px 24px rgba(0,0,0,0.5)"
                    }}
                >
                    <Heading tag="h4" style={{ margin: 0 }}>Important Notice</Heading>
                    <Paragraph>
                        As of August 26th 2026, Discord has started suspending quest access of people caught automating quest completion.
                        <br /><br />
                        Some users have received the following system message:
                    </Paragraph>
                    <img
                        src={warningImage}
                        alt="Discord system message about quest access suspension"
                        style={{ width: "100%", maxWidth: "420px", height: "auto", objectFit: "contain", borderRadius: "8px", margin: "0 auto" }}
                    />
                    <Paragraph>
                        There isn't much I can do to make the script undetected, so use it at your own risk, as you WILL get flagged by doing so.
                    </Paragraph>
                    <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "8px" }}>
                        <Button variant="secondary" onClick={() => finish(false)}>
                            No, disable plugin
                        </Button>
                        <Button variant="dangerPrimary" onClick={() => finish(true)}>
                            Yes, keep using plugin
                        </Button>
                    </div>
                </div>
            </div>
        );

        const root = (React as any).createRoot?.(container);
        if (root) {
            root.render(<ModalOverlay />);
        } else {
            // Fallback falls älteres React-Rendering aktiv ist
            finish(true);
        }
    });
}




// --- Vencord Plugin Definition ---
export default definePlugin({
    name: "CompleteDiscordQuests",
    description: "Completes multiple Discord quests in the background simultaneously. [BETA]",
    authors: [Devs.RichTV],
    settings,

    patches: [
        // 1. RunningGameStore Spoofing
        {
            find: "getRunningGames(){",
            replacement: [
                {
                    match: /getRunningGames\(\)\{/,
                    replace: "$&if($self.hasFakeGames())return $self.getFakeGames();"
                },
                {
                    match: /getGameForPID\((\i)\)\{/,
                    replace: "$&if($self.hasFakeGames())return $self.getFakeGameForPID($1);"
                }
            ]
        },
        // 2. ApplicationStreamingStore Spoofing
        {
            find: "getStreamerActiveStreamMetadata(){",
            replacement: {
                match: /getStreamerActiveStreamMetadata\(\)\{/,
                replace: "$&if($self.hasFakeApplications())return $self.getFirstFakeApplication();"
            }
        },
        // 3. Quest-Button Badges in der DM-Liste
        {
            find: '"quest-home"',
            replacement: {
                match: /(to:"\/quest-home"[^}]+children:\[[^\]]+)/,
                replace: "$1,$self.renderQuestBadges()"
            },
            noWarn: true
        }
    ],

    hasFakeGames: () => fakeGames.size > 0,
    getFakeGames: () => Array.from(fakeGames.values()),
    getFakeGameForPID: (pid: number) => Array.from(fakeGames.values()).find(g => g.pid === pid),
    hasFakeApplications: () => fakeApplications.size > 0,
    getFirstFakeApplication: () => Array.from(fakeApplications.values()).at(0),
    renderQuestBadges: () => <QuestsCountBadges />,

    async start() {
        const currentGen = ++generation;
        running = true;

        if (!QuestsStore?.quests || !FluxDispatcher || !RestAPI) {
            running = false;
            logger.error("Could not find Discord's quest store, dispatcher, or REST API.");
            return;
        }

        const hasConsent = await ensureConsent();
        if (!running || generation !== currentGen) return;

        if (!hasConsent) {
            stopAllFarming();
            showNotification({
                title: "CompleteDiscordQuest",
                body: "Consent not accepted. Farming disabled.",
                color: "var(--status-danger)"
            });
            return;
        }

        navigationHistory = getNavigationHistory();
        if (navigationHistory) {
            unlistenHistory = navigationHistory.listen((location: any) => {
                try { syncQuestMenuSort(location); } catch (err) { logger.warn("Failed to sync quest menu sort", err); }
            });
            try { syncQuestMenuSort(navigationHistory.location); } catch (err) { logger.warn("Failed to apply initial quest menu sort", err); }
        }

        const activeStream = ApplicationStreamingStore?.getCurrentUserActiveStream?.();
        wasStreaming = Boolean(activeStream);
        lastStreamViewerCount = activeStream && typeof ApplicationStreamingStore?.getViewerIds === "function"
            ? (ApplicationStreamingStore.getViewerIds(activeStream)?.length ?? 0)
            : 0;

        ApplicationStreamingStore?.addChangeListener?.(onStreamingChange);
        QuestsStore.addChangeListener(updateQuests);
        updateQuests();
    },

    stop() {
        running = false;
        generation++;
        clearTimeout(updateTimer);

        unlistenHistory?.();
        unlistenHistory = null;
        navigationHistory = null;

        ApplicationStreamingStore?.removeChangeListener?.(onStreamingChange);
        wasStreaming = false;
        lastStreamViewerCount = 0;

        QuestsStore?.removeChangeListener(updateQuests);
        stopAllFarming();
    }
});
