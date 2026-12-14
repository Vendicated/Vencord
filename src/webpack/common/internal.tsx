/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2023 Vendicated and contributors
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

import { Logger } from "@utils/Logger";
import { LazyComponent, LazyComponentWrapper } from "@utils/react";
import { cache, FilterFn, filters, lazyWebpackSearchHistory, moduleListeners, waitFor } from "@webpack";
import { ComponentType } from "react";

const logger = new Logger("Webpack");

export function waitForComponent<T extends ComponentType<any> = ComponentType<any> & Record<string, any>>(name: string, filter: FilterFn | string | string[], fallbackValue: ComponentType<any> | null = null) {
    if (IS_REPORTER) lazyWebpackSearchHistory.push(["waitForComponent", Array.isArray(filter) ? filter : [filter]]);

    let myValue: T | null = null;

    const lazyComponent = LazyComponent(() => {
        if (myValue) return myValue;

        const error = new Error(`Vencord could not find the ${name} Component`);
        logger.error(error);

        if (IS_DEV) throw error;

        return fallbackValue!;
    }) as LazyComponentWrapper<T>;

    waitFor(filter, (v: any) => {
        myValue = v;
        Object.assign(lazyComponent, v);
    }, { isIndirect: true });

    return lazyComponent;
}

const pendingStores = new Map<string, (store: any) => void>();

function resolveStore(value: any) {
    try {
        const name = value?.constructor?.displayName;
        const callback = pendingStores.get(name);
        if (callback) {
            pendingStores.delete(name);
            callback(value);
        }
    } catch (err) {
        logger.error("Error while resolving a Flux store", err);
    }
}

function resolveModuleStores(exports: any) {
    resolveStore(exports);
    if (typeof exports === "object") {
        for (const key in exports) {
            try {
                resolveStore(exports[key]);
            } catch {
                // Circular imports can cause uninitialized getters
                continue;
            }
        }
    }

    if (!pendingStores.size) {
        moduleListeners.delete(resolveModuleStores);
    }
}

export function waitForStore(name: string, cb: (v: any) => void) {
    if (IS_REPORTER) lazyWebpackSearchHistory.push(["waitForStore", [name]]);

    if (cache || IS_ANTI_CRASH_TEST || pendingStores.has(name)) {
        waitFor(filters.byStoreName(name), cb, { isIndirect: true });
        return;
    }

    pendingStores.set(name, cb);
    moduleListeners.add(resolveModuleStores);
}
