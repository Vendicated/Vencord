/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { definePluginSettings, migratePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { Devs } from "@utils/constants";
import { identity } from "@utils/misc";
import definePlugin, { OptionType } from "@utils/types";
import { FluxDispatcher, GIFPickerViewStore, LocaleStore, RestAPI, Select, useEffect } from "@webpack/common";

import * as GiphyProvider from "./giphy";
import * as TenorProvider from "./tenor";

let cachedCategories: TrendingCategoriesData | null = null;

const settings = definePluginSettings({
    provider: {
        type: OptionType.SELECT,
        description: "The provider to use. You can also change this directly in the GIF picker",
        options: [
            { label: "Tenor", value: "tenor", default: true },
            { label: "Giphy", value: "giphy" },
            { label: "Klipy", value: "klipy" },
        ] as const,
        onChange: () => {
            cachedCategories = null;
            fetchCategories();
        }
    }
});

const providers = {
    tenor: TenorProvider,
    giphy: GiphyProvider
};

export interface DiscordGif {
    id: string;
    title: string;
    url: string;
    src: string;
    gif_src: string;
    width: number;
    height: number;
    preview: string;
}

export interface TrendingCategoriesData {
    trendingCategories: Record<"name" | "src", string>[];
    trendingGIFPreview: { src: string; };
}

async function fetchCategories() {
    if (!cachedCategories) {
        if (settings.store.provider === "klipy") {
            const res = await RestAPI.get({
                url: "/gifs/trending",
                query: {
                    locale: LocaleStore.locale,
                    media_format: GIFPickerViewStore.getSelectedFormat()
                },
            });
            cachedCategories = {
                trendingCategories: res.body.categories,
                trendingGIFPreview: res.body.gifs[0]
            };
        } else {
            cachedCategories = await providers[settings.store.provider!].getCategories();

            if (!cachedCategories) return;
        }
    }

    FluxDispatcher.dispatch({ type: "GIF_PICKER_TRENDING_FETCH_SUCCESS", ...cachedCategories });
}

migratePluginSettings("GifProviderSwitcher", "TenorGifSearch");
export default definePlugin({
    name: "GifProviderSwitcher",
    description: "Allows you to use Tenor or Giphy GIF search instead of Klipy",
    authors: [Devs.Lunascape, Devs.Ven],
    tags: ["Media", "Chat", "Emotes"],
    searchTerms: ["TenorGifSearch"],
    settings,

    patches: [
        {
            find: "renderHeaderContent()",
            replacement: [
                {
                    match: /(?<=return\(0,\i\.jsxs?\)\()(\i\.\i),{(?=query:\i.{0,100}?placeholder:)/,
                    replace: "$self.SearchWrapper,{Component:$1,"
                }
            ]
        },
        // The redesigned picker fetches trending GIFs directly and caches them by locale.
        {
            find: '"gif-trending"',
            group: true,
            replacement: [
                {
                    match: /(?<=children:\(0,\i\.jsx\)\()(\i),{(?=query:[^}]{0,180}?isShowingSearchResults:)/,
                    replace: "$self.SearchWrapper,{Component:$1,"
                },
                {
                    match: /\(0,\i\.\i\)\(\[(\i\.default)\],\(\)=>\1\.locale\)(?=.{0,400}?\.GIFS_TRENDING_GIFS\b)/,
                    replace: "$self.useTrendingKey($&)"
                },
                {
                    match: /await \i\.\i\.get\({url:\i\.\i\.GIFS_TRENDING_GIFS,/,
                    replace: "$self.shouldReplace?{body:await $self.provider.getTrending(50)}:$&"
                }
            ]
        },
        {
            find: '"GIF_PICKER_TRENDING_FETCH_SUCCESS",trendingCategories:',
            replacement: [
                {
                    match: /let \i=Date\.now\(\);\i\([^)]+\),\i\.\i\.get\(\{url:\i\.\i\.GIFS_SEARCH,query:\{q:(\i),/,
                    replace: "if($self.shouldReplace)return $self.handleSearchFetch($1);$&"
                },
                {
                    match: /""!==(\i)&&null!=\1&&\i\.\i\.get\(\{url:\i\.\i\.GIFS_SUGGEST,/,
                    replace: "if($self.shouldReplace)return $self.handleSuggestionsFetch($1);$&"
                },
                {
                    match: /\i\.\i\.get\(\{url:\i\.\i\.GIFS_TRENDING,/,
                    replace: "if($self.shouldReplace)return $self.handleTrendingFetch();$&"
                },
                {
                    match: /let \i=Date\.now\(\);\i\([^)]+\),\i\.\i\.get\(\{url:\i\.\i\.GIFS_TRENDING_GIFS,/,
                    replace: "if($self.shouldReplace)return $self.handleTrendingGifsFetch();$&"
                },
                {
                    match: /\i\.\i\.post\(\{url:\i\.\i\.GIFS_SELECT,body:\{id:(\i),q:(\i)\}/,
                    replace: "!$self.handleGifSelect($1,$2)&&$&"
                }
            ]
        },
        {
            find: '"IntegrationQueryStore"',
            replacement: {
                match: /(?<=search\((\i),(\i)\)\{)let \i=\i\.getResults\(\1,\2\)[,;]/,
                replace: "if($self.shouldReplace)return $self.tenorIntegrationSearch($1,$2);$&"
            }
        },
        // Add back tenor command
        {
            find: 'commandId:"-16"',
            replacement: {
                match: /commandId:"-16"}/,
                replace: '$&,TENOR:{type:"GIF",command:"tenor",title:"Tenor",commandId:"-9"}'
            }
        },
        {
            find: "#{intl::COMMAND_GIPHY_DESCRIPTION}",
            replacement: {
                match: /(\i)===\i\.\i\.GIF\.title/,
                replace: '$&||$1==="Tenor"'
            }
        }
    ],

    async start() {
        if (this.shouldReplace) {
            cachedCategories = await this.provider.getCategories() ?? cachedCategories;
        }
    },

    get shouldReplace() {
        return settings.store.provider !== "klipy";
    },

    get provider() {
        if (settings.store.provider === "klipy")
            throw new Error("Provider should never be klipy here");

        return providers[settings.store.provider!];
    },

    useTrendingKey(locale: string) {
        const { provider } = settings.use(["provider"]);
        return provider === "klipy" ? locale : `${provider}:${locale}`;
    },

    SearchWrapper: ErrorBoundary.wrap(({ Component, ...props }) => {
        let { placeholder, "aria-label": ariaLabel } = props;
        const { ref, query, onChange, onClear } = props;
        const { provider } = settings.use(["provider"]);

        // Discord focuses the provider dropdown instead of the search bar.
        useEffect(() => ref?.current?.focus(), [ref, provider]);

        if (provider !== "klipy") {
            const name = provider![0].toUpperCase() + provider!.slice(1);
            placeholder &&= placeholder.replace("Klipy", name);
            ariaLabel &&= ariaLabel.replace("Klipy", name);
        }

        return (
            <div className="vc-tenorGifSearch-wrapper">
                <Component {...props} placeholder={placeholder} aria-label={ariaLabel} />
                <Select
                    placeholder="Provider"
                    options={settings.def.provider.options}
                    isSelected={v => v === provider}
                    select={v => {
                        if (v === provider) return;
                        settings.store.provider = v;

                        if (!query) return onClear();

                        // GIFPickerViewStore ignores new results for the same query.
                        FluxDispatcher.dispatch({ type: "GIF_PICKER_QUERY", query: "" });
                        onChange(query);
                    }}
                    serialize={identity}
                />
            </div>
        );
    }, { noop: true }),

    handleSearchFetch(query: string) {
        this.provider.search(query, 100)
            .then(items => {
                FluxDispatcher.dispatch(
                    items.length
                        ? { type: "GIF_PICKER_QUERY_SUCCESS", query, items }
                        : { type: "GIF_PICKER_QUERY_FAILURE", query }
                );
            })
            .catch(() => {
                FluxDispatcher.dispatch({ type: "GIF_PICKER_QUERY_FAILURE", query });
            });
    },

    async handleSuggestionsFetch(query: string) {
        if (!query) return;

        const items = await this.provider.searchSuggestions(query);

        FluxDispatcher.dispatch({ type: "GIF_PICKER_SUGGESTIONS_SUCCESS", query, items });
    },

    async handleTrendingFetch() {
        if (!cachedCategories) {
            cachedCategories = await this.provider.getCategories();

            if (!cachedCategories) return;
        }

        FluxDispatcher.dispatch({ type: "GIF_PICKER_TRENDING_FETCH_SUCCESS", ...cachedCategories });
    },

    handleGifSelect(id: string, query: string) {
        if (!this.shouldReplace) return false;

        this.provider.registerShare(id, query);

        return true;
    },

    handleTrendingGifsFetch() {
        this.provider.getTrending(50)
            .then(items => {
                FluxDispatcher.dispatch(
                    items.length
                        ? { type: "GIF_PICKER_QUERY_SUCCESS", items }
                        : { type: "GIF_PICKER_QUERY_FAILURE" }
                );
            })
            .catch(() => {
                FluxDispatcher.dispatch({ type: "GIF_PICKER_QUERY_FAILURE" });
            });
    },

    tenorIntegrationSearch(integration: string, query: string) {
        FluxDispatcher.dispatch({ type: "INTEGRATION_QUERY", integration, query });

        this.provider.search(query, 20)
            .then(results => {
                FluxDispatcher.dispatch(
                    results.length
                        ? { type: "INTEGRATION_QUERY_SUCCESS", integration, query, results }
                        : { type: "INTEGRATION_QUERY_FAILURE", integration, query }
                );
            })
            .catch(() => {
                FluxDispatcher.dispatch({ type: "INTEGRATION_QUERY_FAILURE", integration, query, results: [] });
            });
    }
});
