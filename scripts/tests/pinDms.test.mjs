/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import ts from "typescript";

const source = readFileSync(new URL("../../src/plugins/pinDms/index.tsx", import.meta.url), "utf8");

function setup(categories, privateChannelIds = [], recentChannels = []) {
    const store = { pinOrder: 1 };
    const calls = [];
    const errors = [];
    const dependencies = {
        "@api/Settings": { definePluginSettings: () => ({ store }) },
        "@components/ErrorBoundary": { default: { wrap: component => component } },
        "@utils/constants": { Devs: {} },
        "@utils/types": { default: plugin => plugin, StartAt: {}, OptionType: {} },
        "@webpack": { findCssClassesLazy: () => ({}), findStoreLazy: () => ({ getPrivateChannelIds: () => recentChannels }) },
        "./data": {
            categoryLen: () => categories.length,
            getCategoryByIndex: index => categories[index],
            getSections: () => categories.map(category => category.channels.length || 1),
            isPinned: id => categories.some(category => category.channels.includes(id)),
            getAllUncollapsedChannels: () => categories.filter(category => !category.collapsed).flatMap(category => category.channels)
        }
    };
    const exports = {};
    runInNewContext(ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React }
    }).outputText, {
        exports,
        require: id => ({ __esModule: true, ...dependencies[id] }),
        console: { error: (...args) => errors.push(args) }
    });
    const plugin = exports.default;
    const instance = {
        props: { privateChannelIds, selectedChannelId: null, padding: 8 },
        state: { preRenderedChildren: 1 },
        _list: {
            scrollToIndex: target => calls.push({ ...target }),
            scrollTo: target => calls.push({ ...target }),
            scrollIntoViewRect: target => calls.push({ ...target })
        }
    };
    plugin._instance = instance;
    plugin.sections = [1, ...categories.map(category => category.channels.length || 1), privateChannelIds.length];
    let scrollMethod = "scrollToChannel(e){if(null==this._list)return;let{padding:t}=this.props,{preRenderedChildren:n}=this.state,i=null!=e?this.props.privateChannelIds.indexOf(e):-1,r=0;i<0||null==e?this._list.scrollTo({to:r}):(r+=44*(i+n)+t,this._list.scrollIntoViewRect({start:Math.max(r-8,0),end:r+44+8}))}";
    for (const { match, replace } of plugin.patches[0].replacement) {
        scrollMethod = scrollMethod.replace(new RegExp(match.source.replaceAll("\\i", "[\\w$]+"), match.flags), replace);
    }
    instance.scrollToChannel = runInNewContext(`({${scrollMethod}}).scrollToChannel`, { $self: plugin });
    return { plugin, instance, store, calls, errors };
}

test("custom order scrolls to the rendered row, independent of pin count", () => {
    for (const count of [1, 10, 100]) {
        const channels = Array.from({ length: count }, (_, index) => String(index)).reverse();
        const { instance, calls } = setup([{ channels }], ["unpinned"]);
        instance.scrollToChannel("0");
        assert.deepEqual(calls, [{ section: 1, row: count - 1, padding: 8 }]);
        instance.scrollToChannel("unpinned");
        assert.deepEqual(calls[1], { section: 2, row: 0, padding: 8 });
    }
});

test("multiple and empty categories retain their rendered section indices", () => {
    const { instance, calls } = setup([{ channels: [] }, { channels: ["b", "a"] }], ["c", "d"]);
    instance.scrollToChannel("a");
    instance.scrollToChannel("d");
    assert.deepEqual(calls, [{ section: 2, row: 1, padding: 8 }, { section: 3, row: 1, padding: 8 }]);
});

test("most recent order uses the same ordering as rendering", () => {
    const { instance, store, calls } = setup([{ channels: ["a", "b", "closed"] }], [], ["b", "a"]);
    store.pinOrder = 0;
    instance.scrollToChannel("a");
    assert.deepEqual(calls, [{ section: 1, row: 1, padding: 8 }]);
});

test("selected rows in collapsed categories remain scrollable", () => {
    const { instance, calls } = setup([{ channels: ["a", "b"], collapsed: true }]);
    instance.props.selectedChannelId = "b";
    instance.scrollToChannel("b");
    instance.scrollToChannel("a");
    assert.deepEqual(calls, [{ section: 1, row: 1, padding: 8 }]);
});

test("collapsed uncategorised DMs do not scroll", () => {
    const { instance, store, calls } = setup([], ["a"]);
    store.canCollapseDmSection = true;
    store.dmSectionCollapsed = true;
    instance.scrollToChannel("a");
    assert.deepEqual(calls, []);
});

test("no categories uses the normal DM section", () => {
    const { instance, calls } = setup([], ["a", "b"]);
    instance.scrollToChannel("b");
    assert.deepEqual(calls, [{ section: 1, row: 1, padding: 8 }]);
});

test("null and unknown channels preserve scrolling to the top", () => {
    const { instance, calls } = setup([]);
    instance.scrollToChannel(null);
    instance.scrollToChannel("missing");
    assert.deepEqual(calls, [{ to: 0 }, { to: 0 }]);
});

test("an unmounted list or a failing scroller cannot crash Discord", () => {
    const { instance, calls, errors } = setup([], ["a"]);
    instance._list.scrollToIndex = () => { throw Error("unmounted"); };
    assert.doesNotThrow(() => instance.scrollToChannel("a"));
    assert.equal(errors.length, 1);
    instance._list = null;
    assert.doesNotThrow(() => instance.scrollToChannel("a"));
    assert.deepEqual(calls, []);
});
