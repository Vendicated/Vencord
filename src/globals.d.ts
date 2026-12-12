/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2022 Vendicated and contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { Style } from "@api/Styles";

declare global {
    /**
     * This exists only at build time, so references to it in patches should insert it
     * via String interpolation OR use different replacement code based on this
     * but NEVER reference it inside the patched code
     *
     * @example
     * // BAD
     * replace: "IS_WEB?foo:bar"
     * // GOOD
     * replace: IS_WEB ? "foo" : "bar"
     * // also okay
     * replace: `${IS_WEB}?foo:bar`
     */
    export var IS_WEB: boolean;
    export var IS_EXTENSION: boolean;
    export var IS_USERSCRIPT: boolean;
    export var IS_STANDALONE: boolean;
    export var IS_UPDATER_DISABLED: boolean;
    export var VENCORD_RELEASE_TAG: string;
    export var IS_DEV: boolean;
    export var IS_REPORTER: boolean;
    export var IS_ANTI_CRASH_TEST: boolean;
    export var IS_DISCORD_DESKTOP: boolean;
    export var IS_VESKTOP: boolean;
    export var VERSION: string;
    export var BUILD_TIMESTAMP: number;
    export var DESKTOP_MONACO_EDITOR_URL: string;

    export var VencordNative: typeof import("./VencordNative").default;
    export var Vencord: typeof import("./Vencord");
    export var VencordStyles: Map<string, Style>;
    export var appSettings: {
        set(setting: string, v: any): void;
    };
    /**
     * Only available when running in Electron, undefined on web.
     * Thus, avoid using this or only use it inside an {@link IS_WEB} guard.
     *
     * If you really must use it, mark your plugin as Desktop App only by naming it Foo.desktop.ts(x)
     */
    export var DiscordNative: any;
    export var Vesktop: any;
    export var VesktopNative: any;

    interface Window extends Record<PropertyKey, any> {
        launchQueue?: LaunchQueue;
    }

    interface MediaTrackConstraintSet {
        restrictOwnAudio?: boolean;
        suppressLocalAudioPlayback?: boolean;
    }


    type CaptureController = {
        decreaseZoomLevel(): Promise<undefined>;
        forwardWheel(): Promise<undefined>;
        getSupportedZoomLevels(): number[];
        increaseZoomLevel(): Promise<undefined>;
        resetZoomLevel(): Promise<undefined>;
        setFocusBehavior(): undefined;
    };

    interface DisplayMediaStreamOptions {
        surfaceSwitching?: "include" | "exclude";
        selfBrowserSurface?: "include" | "exclude";
        systemAudio?: "include" | "exclude";
        monitorTypeSurfaces?: "include" | "exclude";
        controller?: CaptureController;
        preferCurrentTab?: boolean;
    }

    interface LaunchParams {
        readonly targetURL?: string;
    }

    interface LaunchQueue {
        setConsumer(consumer: (params: LaunchParams) => void): void;
    }
}

export { };
