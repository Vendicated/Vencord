# Authoring Plugins

All public plugins go in `src/plugins`. Use `src/userplugins` for local private plugins.
Folder names can be suffixed to limit scope, e.g. `myPlugin.desktop`. Scopes are `web, browser, discordDesktop, vesktop, desktop, dev`

Look at existing plugins for examples. See the `PluginDef` interface for all available methods.

Plugins run in the renderer. Use the `native.ts` file for NodeJS code and exporting IPC methods

Read the plugin rules in `CONTRIBUTING.md` before adding a new plugin.

Plugins live in `index.ts`, or `index.tsx` if they use JSX, and start with the GPL license header.
`authors` must be an array of `Devs.Name`. Add new authors to `Devs` in `src/utils/constants.ts`
Define settings with `definePluginSettings` and read them via `settings.store.key`. Use the `flux` property to subscribe to Flux events.

## Writing patches

Plugins define patches to apply RegExp patches to Discord's javascript code.
Each patch defines:

- find: String or RegExp used to find the Webpack module to patch. Treat RegExp as a last resort, always prefer string
- match: RegExp or string to match code. Can use `\i` to match javascript identifiers
- replace: String or function to replace the matched code with. Can use matches like `$1`, `$&`, etc and refer to the plugin object via `$self`. `$self` resolves via the plugin `name`, not the folder name.

A patch can have an array of replacements. Other options: `all` (patch every matching module), `fromBuild`/`toBuild` (limit to Discord build numbers), `group` (only apply if all replacements succeed), `noWarn`.

Never rely on minified identifiers or minifier output like `?void 0:` in patches, only rely on stable un-minified patterns like method/property names, intl keys (`#{intl::KEY}`) and unique string literals.

### Finding the module

Finds must uniquely match only the module you want to match. Confirm with `wpsearch("pattern")`.
The same string often exists in multiple modules and the first match wins, which may be the wrong one.
Finds should contain one stable pattern and may use surrounding context to ensure uniqueness, e.g. `/foo:.{0,50}bar/`.

### Matching code

- Anchor the match on unique code near the edit. Avoid spanning too much unrelated code like a lengthy props object, try to keep the match focused on the relevant section.
- Use `\i` for a minified identifier. Avoid `[\w$]+` and `[A-Za-z]+`.
- Make wildcards lazy, including negated classes such as `[^\]]+?`. Prefer a bounded wildcard in the match. Allow about 20% headroom over the measured distance, with at least 20 extra characters, then round up to a multiple of ten. For 262 characters, use `.{0,320}?`.
- Put a leading anchor in a lookbehind when it contains no wildcard and would only be reinserted, e.g. `/(?<=isMuted:(\i)\.isActive\(\))/`. Never include a wildcard in a leading lookbehind, it has horrible performance. Capture the prefix in the match and reinsert it instead, e.g. `/(getTitle\(\i\){.{0,50}?return)/` with `$1`.
- To capture an earlier variable, place a lookbehind **after** the text being matched, e.g. `/foo(?<=let{guildId:(\i).+?)/`. Leave the backward span `.+?` unbounded in this case.

Check the edited expression against the target source, then verify the plugin's actual replacements in order. Each replacement must change the intended code and leave valid JavaScript.

### Replacing code

Keep replacements concise. Move complex logic into a plugin method and call it with `$self.methodName(...)`. If numbered captures would be unclear, name them in a replacement function, e.g. `` replace: (_, user) => `$self.shouldShow(${user})&&` ``. Use this as a last resort, try to write simpler patches instead.

Discord can rename or drop a prop while the patch still matches. Always use optional chaining when reading Discord values in injected code or methods, e.g. `this?.props?.user` or `arguments[0]?.user`. If the match guarantees it, don't use it. E.g. when matching and inserting after `(\i).foo`, it's safe to use `$1.foo` without optional chaining. Methods called through `$self` must tolerate null or undefined arguments and preserve Discord's behavior when the value is missing.

`predicate()` runs once at startup, so use it for settings checks. For runtime conditions, check them in a `$self` method instead.

Failed patches don't throw, they log `Patch by <plugin> had no effect`. Check the console after building.

Patches should be independent from one another. Avoid introducing dependencies between patches, like one patch introducing a variable and another patch relying on it. If the first patch breaks, the second will reference an undefined variable and cause a crash. As a last resort, `group: true` only applies if all replacements in the group succeed, but avoid relying on it.
Also check for "hidden" dependencies, like one patch leaving Discord in an invalid state if another patch fails or is not applied.

If not immediately clear from reading find/match/replace keywords alone, add a short comment to explain the purpose of each patch

## Discord Modules

Vencord exports many Discord modules from `@webpack/commons`. Use `find*` methods when no common exists. Discord organises all data into stores. Find them with `findStore("Name")`.
Subscribe to store changes with `useStateFromStores`.

## Error Safety

Patch code is directly inlined into Discord and can easily crash the client. Discord can change logic without notice, so patches must be resilient to such changes.

- Don't rely on Discord expecting a specific data structure. A Discord function may expect `{ foo, bar }` today, and change it to `{ foo, baz }` later, causing a crash.
  Prefer replacing safe things like strings over objects. When returning custom data from a patch and returning control to Discord, ensure compatibility by using a strict match that breaks if Discord changes its expected structure.
- All patch callbacks that can throw errors must use try-catch blocks to prevent crashing the client. Any callback that uses webpack modules or variables from Discord can always throw.
- All components must be wrapped in an ErrorBoundary, via `ErrorBoundary.wrap(props => <Component {...props} />, { noop: boolean })`.
wrap returns a wrapper that can safely be called as plain function in patches, e.g. `$self.renderThing(props)`. `noop: false` makes it render an error component instead of nothing.
Use this only for important components where end users seeing an error card is preferable to nothing being rendered.
