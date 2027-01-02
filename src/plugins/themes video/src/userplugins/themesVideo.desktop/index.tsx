/*
 * Vencord, a Discord client mod
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// hodogcat
import style from "./style.css?managed";

import { migratePluginSettings } from "@api/Settings";
import { disableStyle, enableStyle } from "@api/Styles";
import ErrorBoundary from "@components/ErrorBoundary";
import definePlugin, { PluginNative } from "@utils/types";
import { findComponentByCodeLazy } from "@webpack";
import { createRoot, openModal, useEffect, useRef, useState } from "@webpack/common";
import { PropsWithChildren } from "react";
import type { Root } from "react-dom/client";

import { cssVariables, normalizeConfig, settings } from "./config";
import { setPlaybackStatus } from "./playback";
import { ThemeSettings } from "./SettingsModal";
import { readLocalVideo } from "./storage";

migratePluginSettings("ThemesVideo", "AokumoVideo");

const Native = VencordNative.pluginHelpers.ThemesVideo as PluginNative<typeof import("./native")>;
const HeaderBarIcon = findComponentByCodeLazy(".HEADER_BAR_BADGE_BOTTOM,", 'position:"bottom"');

function Wallpaper() {
    const config = normalizeConfig(settings.use().config);
    const [src, setSrc] = useState<string>();
    const videoRef = useRef<HTMLVideoElement>(null);

    useEffect(() => {
        let active = true;
        let objectUrl: string | undefined;
        setSrc(undefined);
        setPlaybackStatus("loading");

        async function load() {
            if (config.source === "url") {
                if (active) setSrc(config.url);
                return;
            }

            const blob = config.source === "file"
                ? await readLocalVideo()
                : new Blob([new Uint8Array(await Native.readVideo(config.lowPower)).buffer], { type: "video/mp4" });
            if (!active) return;
            if (!blob) {
                setPlaybackStatus("error");
                return;
            }
            objectUrl = URL.createObjectURL(blob);
            setSrc(objectUrl);
        }

        load().catch(error => {
            if (active) setPlaybackStatus("error");
            console.error("ThemesVideo: Could not load video", error);
        });
        return () => {
            active = false;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [config.source, config.url, config.fileVersion, config.lowPower]);

    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;
        let focused = document.hasFocus();
        function updatePlayback(event?: Event) {
            if (!video) return;
            if (event?.type === "blur") focused = false;
            if (event?.type === "focus") focused = true;
            if (document.hidden || (config.pauseUnfocused && !focused)) {
                video.pause();
            } else {
                void video.play().catch(() => {});
            }
        }
        updatePlayback();
        document.addEventListener("visibilitychange", updatePlayback);
        window.addEventListener("focus", updatePlayback);
        window.addEventListener("blur", updatePlayback);
        return () => {
            document.removeEventListener("visibilitychange", updatePlayback);
            window.removeEventListener("focus", updatePlayback);
            window.removeEventListener("blur", updatePlayback);
        };
    }, [src, config.pauseUnfocused]);

    return (
        <>
            <style>{cssVariables(config)}</style>
            <div className="aokumo-video-wallpaper" aria-hidden="true">
                {src && <video ref={videoRef} src={src} muted loop playsInline
                    onPlaying={() => setPlaybackStatus("playing")}
                    onError={() => setPlaybackStatus("error")} />}
            </div>
        </>
    );
}

function SettingsButton() {
    return (
        <HeaderBarIcon
            tooltip="Themes Video Glass 설정"
            icon={() => (
                <svg width={20} height={20} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <rect x="3" y="4" width="18" height="16" rx="3" stroke="currentColor" strokeWidth="2" />
                    <path d="M3 15l5-5 4 4 3-3 6 6" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                    <circle cx="16" cy="8" r="1.5" fill="currentColor" />
                </svg>
            )}
            onClick={() => openModal(props => <ThemeSettings {...props} />)}
        />
    );
}

const WallpaperBoundary = ErrorBoundary.wrap(Wallpaper, { noop: true });
const SettingsButtonBoundary = ErrorBoundary.wrap(SettingsButton, { noop: true });
let wallpaperRoot: Root | undefined;
let wallpaperHost: HTMLDivElement | undefined;

export default definePlugin({
    name: "ThemesVideo",
    description: "Local video wallpaper and configurable Glass appearance.",
    authors: [{ name: "hodogcat", id: 0n }],
    enabledByDefault: true,
    settings,

    patches: [{
        find: '?"BACK_FORWARD_NAVIGATION":',
        replacement: {
            match: /(trailing:.{0,50}?)\i\.Fragment,(?=\{children:\[)/,
            replace: "$1$self.TrailingWrapper,"
        }
    }],

    TrailingWrapper({ children }: PropsWithChildren) {
        return <>{children}<SettingsButtonBoundary /></>;
    },

    start() {
        enableStyle(style);
        wallpaperHost = document.createElement("div");
        wallpaperHost.style.display = "contents";
        document.body.appendChild(wallpaperHost);
        wallpaperRoot = createRoot(wallpaperHost);
        wallpaperRoot.render(<WallpaperBoundary />);
    },

    stop() {
        wallpaperRoot?.unmount();
        wallpaperHost?.remove();
        wallpaperRoot = undefined;
        wallpaperHost = undefined;
        disableStyle(style);
    }
});
