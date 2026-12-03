# Live Discord Sessions

Use a live session to test rendering, screenshots, store state and interactions.

## Headless Chromium

Run `pnpm watchWeb --dev` and wait for the first build. In a second terminal or interactive shell session, start the repo launcher. Pass any plugins you want enabled as positional arguments:

```sh
pnpm exec node scripts/discordSession.mjs FakeNitro
```

The launcher uses the system Chrome installation. For another Chromium executable, set `CHROMIUM_BIN` to its path. It opens Discord Canary in a temporary profile, loads the local JavaScript and CSS, and enables ConsoleShortcuts. Keep the launcher running. Attach a CDP client such as Chrome DevTools MCP to the printed endpoint for inspection, screenshots and interaction. Puppeteer can also attach via `puppeteer.connect({ browserWSEndpoint })`.

Once Discord loads, check `AuthenticationStore.getId()`. If signed out, pass `DISCORD_TOKEN` from the repo's `.env` to `findByProps("loginToken").loginToken(token)` in the Canary page. Ask the user to add the token if it is missing.

After the watcher finishes a rebuild, type `reload` in the launcher's terminal to load the fresh bundles in the same tab. Type `quit` to close Chromium and discard its profile. Stop the watcher when finished.

## ConsoleShortcuts helpers

Open the relevant menu or modal before inspecting it. Discord loads many components on demand.

Evaluate `window.shortcutList` for the complete list of helpers. When returning a Discord record from the page, select plain fields such as `{ id: channel.id, name: channel.name }`.

| Helper                                                                       | Use                                                                                                                      |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `findByProps`, `findByCode`, `findComponentByCode`, `findStore`              | Find exports, components and stores with the same helpers available to plugins.                                          |
| `wpsearch("some", "code")`                                                   | Find loaded webpack factories containing all the search terms. Use `Object.keys(...)` when you only need their IDs.      |
| `wreq(id)`, `wreq.m[id].toString()`                                          | Get a module's exports or inspect its original factory source. IDs are specific to the current Discord build.            |
| `wpPatcher.getFactoryPatchedSource(id)`, `wpPatcher.getFactoryPatchedBy(id)` | Inspect a factory's patched source and the plugins that patched it in a dev build.                                       |
| `loadLazyChunks()`                                                           | Load all lazy chunks in a dev build. Prefer opening the relevant UI because loading them all downloads substantial code. |
| `Vencord.Util.getIntlMessageFromHash(hash)`                                  | Look up a Discord message by its intl hash.                                                                              |
| `fakeRender(Component, props)`                                               | Render a component in a popup.                                                                                           |
| `canonicalizeMatch(regex)`                                                   | Expand Vencord's `\i` and intl keys before checking a match.                                                             |
| `window.testPatch(patch)`                                                    | Preview a patch against a single loaded factory and syntax-check each replacement in order.                              |

Pass the plugin name to `testPatch` to resolve `$self`. Read `ok`, then `moduleId` or `error`:

```js
const result = window.testPatch({
    plugin: "PluginName",
    find: "uniqueModuleMarker",
    replacement: {
        match: /(\i)\.oldMethod\(\)/,
        replace: "$1.newMethod()",
    },
});
console.log(result.ok ? result.moduleId : result.error);
```

## Desktop Discord

Use a desktop session with remote debugging for Electron-specific behavior. Keep `pnpm watch --dev` running and reload the Discord window after renderer changes. Restart the client only after changing the Electron main process, preload or a plugin's `native.ts`.
