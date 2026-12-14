# Vencord for Phoenix: early beta

This branch contains an early Windows x64 port of Vencord's native startup and settings integration to Discord Phoenix. **PhoenixSwitcher, FakeNitro, MessageLogger and ShowHiddenThings have native implementations, with native core integrations for NoTrack, Settings, SupportHelper and CrashHandler.** These are beta ports with the feature coverage below; the remaining classic plugin catalogue is not automatically available in Phoenix.

The native client has a different UI and runtime. Existing JavaScript and React plugins do not run in Phoenix automatically. Support for additional plugins requires a Phoenix implementation and testing for that plugin. Expanding compatibility is intended to happen over time, including through community contributions; this is a roadmap, not a release schedule or a promise that every plugin can be ported.

## Current scope

| Area | Beta support |
| --- | --- |
| Client | Windows x64: Phoenix 2.0.101321, Phoenix PTB 2.0.101505 and Phoenix Canary 2.0.101605; structural checks at installation/startup (validation samples, not a version allowlist) |
| Startup | Managed bootstrap before the client main thread resumes |
| Settings | Native donation card, quick actions, notification preferences/history, backup/restore and plugin management |
| Plugin | PhoenixSwitcher, including local access-screen handling |
| Existing Vencord plugins | Unsupported on Phoenix unless explicitly ported |
| Updates | Native Updater tab and installer repair fetch the configured release; unsupported client builds require compatibility verification |
| Other platforms | Not implemented in this beta |

Human testing and structural validation have covered Stable, PTB and Canary. This is not a complete account, messaging, voice, accessibility or plugin regression matrix.

## Plugin layout

The regular Discord implementation stays at the plugin root:

```text
src/plugins/phoenixSwitcher.discordDesktop/
  index.tsx
  patches.ts
  plugin.json
  phoenix/
    Cargo.toml
    Cargo.lock
    src/lib.rs
```

`plugin.json` opts into the experimental native build:

```json
{
    "schemaVersion": 1,
    "name": "PhoenixSwitcher",
    "phoenix": true
}
```

Missing metadata or `phoenix: false` excludes a plugin from the Phoenix build. `phoenix: true` requires `phoenix/Cargo.toml`. PhoenixSwitcher uses the existing DLL lifecycle; the three new ports are compiled native libraries registered with the host. This remains an explicit beta integration rather than a general-purpose Phoenix plugin API.

Git preserves these tracked files. This branch also preserves the optional `phoenix` flag in the generated plugin list; existing website consumers may need their own change to display it. The regular Vencord bundler builds the TypeScript entry point and does not compile or distribute the Rust implementation. The native bundle is built separately with `buildPhoenix`. A plugin-only submission therefore cannot provide native Phoenix functionality on unmodified upstream Vencord: the framework, packaging and installer changes must also be accepted and released.

## First installation and account setup

The paired installer offers **Unlock Phoenix**, or CLI `--unlock-phoenix`, to automate the Windows x64 Discord Stable, PTB or Canary flow. It keeps the existing Discord root, uses PhoenixSwitcher and Discord's own updater when a native download is needed, installs the supported native bundle, selects Phoenix for ordinary Discord launches and starts the managed loader. An existing Phoenix installation skips the classic-client stage. Critical compatibility failures prevent native loading; optional failures offer a scoped warning and continuation.

For a source checkout, build classic Vencord with `pnpm build --dev`, build the native bundle, copy the paired CLI as described below, then run `pnpm unlockPhoenix`. The classic build emits `phoenix-setup.json` containing its setup protocol and runtime-file hashes. Setup requires a matching marker so it cannot launch an older classic build without the automation bridge.

The plugin acts only on an explicit, expiring installer request bound to that Discord root and installer process. Closing/cancelling the installer prevents a later plugin-side switch. Existing unrelated settings are preserved. The installer attempts to restore its previous launcher selection/preferences on failure; completed official downloads or the classic Vencord installation may remain available for a retry.

### Manual installation

The native patcher needs an existing Phoenix installation. Enabling PhoenixSwitcher in classic Vencord does not by itself install the native patch.

### Non-Nitro accounts

1. Install this branch's classic Vencord build using the normal source-install procedure, and open classic Discord.
2. Enable **PhoenixSwitcher** in Vencord's plugin settings. Restart classic Discord when prompted so its switch-control patches load.
3. Open Discord's Phoenix settings and choose **Switch to Phoenix**. On a first installation, this uses Discord's own installer to download Phoenix. Complete this step before trying to patch Phoenix.
4. If the unpatched Phoenix client displays **No Access**, fully exit Discord, including its tray process. The native plugin is not loaded yet at this point.
5. Build the native beta and paired installer as described below, then run `pnpm injectPhoenix` to patch that installed Phoenix client.
6. Open Discord normally. Keep PhoenixSwitcher enabled in the native plugin settings. The native startup path applies the local screen handling before the client main thread resumes.

### Nitro accounts

If Phoenix is already installed, fully exit it and begin with the native build/install commands below. If it is not installed, use Discord's normal **Switch to Phoenix** flow to install it first, then close it and apply the native patch. Nitro users do not need the classic switch-control plugin merely to expose a button that their account already has; the native beta still uses PhoenixSwitcher on the Phoenix side.

The builds above are the local regression samples. New executables are checked with the bundled structural locators, ABI checks and layout checks before hooks load. A passing scan is necessary, but live behavior still needs testing; it does not certify every Discord feature. Separate Phoenix, Phoenix PTB and Phoenix Canary targets keep their bootstrap, settings, helpers and managed launch entries separate.

## Install and update

The paired graphical installer lists **Phoenix**, **Phoenix PTB** and **Phoenix Canary** when each native client is installed under its matching Discord channel. Select the corresponding target. Unlock Phoenix is available for the selected supported classic channel; CLI examples are `--unlock-phoenix --branch ptb` and `--unlock-phoenix --branch canary`. Reinstall / Repair downloads the latest compatible native bundle; Uninstall restores managed launch entries. The patcher closes and relaunches a running Phoenix client through its managed bootstrap.

Native **Vencord Settings → Updater** checks for updates in the background and offers Check for Updates and Update and Restart. The installed CLI helper uses the same validated download/install path as the GUI. Native archives are staged before replacement, and failed downloads leave the existing bundle untouched. New executable hashes invalidate the compatibility cache and trigger actual locator/layout/ABI validation. Version metadata identifies tested samples and does not substitute for these checks.

By default, at each managed startup, a compatible available update also raises a permanent native card in the bottom-right corner, after the window starts drawing and a ten-second settling delay. Clicking the card opens the Updater modal; its close cross or right-click dismisses it. The card has no separate action button and appears at most once per process session. It uses the pinned runtime's in-app notification overlay; it does not enable the runtime's own catalog or updater. If the overlay is unavailable, the update remains accessible from the Updater page and the limitation is logged.

Update checks have a 60-second deadline and a **Cancel Check** button. A timed-out, cancelled or invalid helper response returns to an error state with **Check for Updates** available. The read-only check helper is stopped on cancellation/timeout; update installation is not cancelled by that control. Logs include the helper PID and elapsed time. A historical check-start without a matching result exposed the previous unbounded process wait; the underlying reason that helper stalled was not recovered.

## Native settings parity

The General page follows classic Vencord's donation banner, grouped Quick Actions, divider and Notifications section. Quick Actions use Vencord SVG icons and equal columns, switching from three to two at a 1040-logical-pixel window width. The banner uses the upstream animated Shiggy APNG variant; native playback decodes and registers its individual frames rather than flattening the image to its preview. Fetch or asset-registration failure leaves a still-image fallback.

Plugin management has an information card, one clickable UI-elements row, search, status/tag filters and compact plugin cards. Plugins with settings show the original cog beside the enable switch; other plugins show the information icon; favorites, source links, tags, authors and settings appear in the details modal. Author IDs, names and tags come from the original plugin sources. Author pictures load through the native public user-profile endpoint, with circular default avatars while loading. The details modal uses the available window height and the original 20-pixel settings-group spacing. Updater actions use compact buttons and repository/revision links. Cards, controls and text observe Phoenix's semantic palette without applying a theme. Native widgets and font metrics still differ from the React implementation; this is not a pixel-identical theme port.

**Backup & Restore** is a separate sidebar page. Import/Export use Windows file dialogs and the classic `{ settings, quickCss }` JSON envelope. Phoenix preferences occupy `settings.phoenix`; classic plugin settings, theme links, QuickCSS and unknown fields are retained for round trips without being applied to the native renderer. Legacy native-only backup files still import. Invalid files and unsafe object keys are rejected before replacement; the prior config is saved to `backups/before-last-restore.json`.

**Cloud** uses the existing Vencord Backend `/v1/settings` API, raw DEFLATE payloads, Authorization header and timestamp/ETag rules. It supports a configurable HTTPS backend (HTTP allowed for local self-hosting), cloud enable/disable, reauthorization, settings-sync enable/disable, two-way/upload-only/download-only/manual device policies, manual transfer, deletion of the shared settings backup and deletion of the cloud account. Automatic uploads wait for a 60-second quiet period; automatic transfers preserve newer local edits.

Cloud upload reads the existing remote export first and updates only its Phoenix section, preserving classic data. The backend has no conditional-write operation, so concurrent uploads retain the service's existing last-writer behavior. Device direction, dirty/version bookkeeping and credentials stay outside exports in `cloud-device.json`. Authorization is protected with Windows DPAPI and checked against both the backend origin and the account selected in Phoenix's device preferences. Requests have deadlines and do not follow redirects.

Phoenix does not expose the React OAuth modal used by classic Vencord. The native flow opens the normal Discord OAuth page in the browser. After authorization, select **Complete Authorization** and enter the backend's returned cloud secret (or its JSON response) in the Windows credentials dialog; the selected public Discord user ID is prefilled and must match. Never enter a Discord password or Discord account token. Reauthorization removes the local cloud credential first. Real OAuth consent remains a manual user step; no existing Discord login secret is read by this integration.

Notification settings and history are available from General. In-app position and timeout preferences are functional; update cards remain persistent. History is capped at 200 entries; 0 disables logging. Classic desktop-notification style integration is not ported.

FakeNitro, MessageLogger and ShowHiddenThings start disabled. Enable them in **Vencord Settings → Plugins**, and open the cog for settings or the info icon for details. Required native core integrations stay enabled. Classic plugin enable switches remain separate from Phoenix preferences. The original QuickCSS and React DevTools implementations target the web/Electron engine; native equivalents and broader theme support were deferred because of their perceived complexity and time expense. They have not been forgotten or judged impossible. This beta prioritizes the closest practical installation, settings and plugin experience without taking on general CSS compatibility.

## Native plugin coverage

The original TypeScript entrypoints are preserved. Each port opts in through `plugin.json` and keeps its native Rust implementation under `phoenix/`. The three new libraries are compiled into the native host; simply copying a classic plugin folder into an installed client does not load it. New native plugins require a compatible build and integration with the native hooks.

| Plugin | Native beta behavior | Differences from classic |
| --- | --- | --- |
| FakeNitro | Converts unusable custom emoji to CDN links before message POST/edit, preserving attachments, mentions and nonce; sticker picks insert CDN links into the composer; incoming emoji/sticker-only links use native message markup; stream quality choices use the native HD/perks hooks. Size and hyperlink settings are supported. | Sticker conversion inserts a draft for the user to send. APNG stickers use their PNG/APNG CDN asset; there is no APNG-to-GIF upload conversion. Compound sticker-link transformation and the classic embed-permission confirmation are not ported. Nitro themes are deferred with themes. |
| MessageLogger | Keeps already-received deleted messages, edits and removed attachment data, including observations made while another chat is open; native message/channel context-menu actions toggle deleted highlighting or clear history. Settings definitions are generated from the original plugin, including descriptions, order and restart requirements. | Inline edits still use a separate text renderer. The original clickable edit marker, timestamp tabs, attachment grayscale/hover, deleted-message popover filtering and collapse presentation are not yet at parity. The index holds 512 messages and 100 edits per message. Local persistence is enabled by default; disabling Retain Logs Between Restarts deletes the saved file and keeps current in-memory history until a full restart. History is not exported to Cloud or backups. |
| ShowHiddenThings | Shows paused-invite tooltip text from received server data. Original option definitions are preserved. | The custom Member details footer and summary have been removed. The original timeout icon and moderator context-menu panel still need native implementations. |

The three native implementations remain **incomplete ports**, not 1:1 replacements. Themes remain deferred.

### Core integrations

Original core settings, defaults, descriptions, authors and tags are generated from the Vencord TypeScript sources. Required plugins are separated in the catalogue and cannot be disabled, including through imported backups. The source comparison against upstream `7d6d15f` found no changes in the applicable original core plugins.

| Core plugin | Native implementation | Limits |
| --- | --- | --- |
| NoTrack | Blocks Discord metrics; filters analytics with the original game/stream badge-event rules; resolves blocked HTTP requests with synthetic success responses. Changes to its original settings require a restart. | The supported executable's main-client Sentry SDK transport starts with its own shutdown flag set. This does not claim to disable separate OS crash reporters. |
| Settings | Existing native settings pages, plugin controls and native version/debug information. | Classic sidebar-placement and Electron copy-information options are displayed disabled; their browser/Electron targets do not exist in this bridge. |
| SupportHelper | Native `/vencord-debug` and `/vencord-plugins` commands, using original contributor/support-channel visibility rules. Diagnostics identify the running build; fork builds include an unofficial-support notice. | Classic support-message automation and React support modals are not ported. Commands send information only when the user invokes them. |
| CrashHandler | Optional, enabled by default as in Vencord; catches native host/plugin render panics, defers recovery, refreshes renderers and prevents rapid recovery loops. | Cannot recover process aborts or access violations. The original navigate-home option is unavailable and disabled. |

ConcatenatedComponentExtractor operates on Webpack and FixDiscordCss rewrites browser CSS rules. Their original browser implementations are not used by the native engine; native equivalents have not been implemented and are not presented as working Phoenix plugins. Native command/Sentry locators were checked against the supported executable offline; live command, avatar and recovery behavior still needs user testing.

### Recovery update

Managed launches are serialized. A second launch while Phoenix is already running no longer falls back to the unpatched official launcher. Future update actions hand off to a detached broker, wait for the client to exit, repair, and acknowledge managed startup. The update that first installs this broker still begins through the previous updater implementation.

Plugin settings reserve a non-shrinking author-avatar row and use an isolated, animated wheel-scroll viewport. Restart requirements compare current settings with the startup snapshot and clear after reverting. Deleted-message text uses the original MessageLogger CSS semantic roles during message-row rendering: default/muted text and icons use the theme's danger color; links, strong text and embed titles use its red-460 token, with the original fallback. Background, border and hover roles are not recolored. The previous RowColors field writes have been removed. Visual and interaction verification remains a human test after installing.


All original plugin authors remain credited in their classic sources and native details pages. Native feature behavior still needs user testing on real messages and streams; automated checks cover transformations, history/filtering, account separation and metadata handling. Executable and checker hashes key the compatibility cache; actual locator/layout/ABI checks determine whether hooks can load. The paired upstream PR drafts are prepared for human review; no upstream PR has been submitted.

Update notifications use the original "A Vencord update is available!" / "Click here to view the update" text. The whole card opens the Updater modal and dismisses; right-click and the close cross dismiss without opening it. The separate Update and Restart button is removed from the card; that action remains in the Updater page. Update cards are permanent and are not added to the notification log. Their semantic background, uppercase title, 20-pixel padding, 6-pixel corners and `min(25vw, 400px)` width follow the original stylesheet.

Source defaults remain the official Vencord repositories and latest release channel. Release builders can override repositories/channel with the installer's linker build options and the classic build's `VENCORD_REMOTE` / `VENCORD_RELEASE_TAG` settings. A configured fork never silently falls back to official binaries. Fork-specific workflows supply beta settings separately from reusable upstream code.

## Build the native beta and installer

Use Windows x64 with Vencord's normal Node/pnpm dependencies, Rust 1.100.1 with the MSVC toolchain, and LLVM/libclang. The build currently defaults `LIBCLANG_PATH` to `C:\Program Files\LLVM\bin`; set it explicitly if LLVM is elsewhere. The first native build downloads the pinned Sunbird source and Cargo dependencies.

From the Vencord checkout:

```powershell
pnpm buildPhoenix --dev
pnpm testPhoenixManifest
pnpm testPhoenixAccessPlugin
pnpm testPhoenixStartup
cargo +1.100.1 test --profile dev-fast --manifest-path native/phoenix/Cargo.toml
```

The paired `Vencord/Installer` branch is also required. Build its CLI with `build-phoenix.ps1` (passing repository/channel options for a custom release) and copy the result to this checkout's `dist/Installer/VencordInstallerPhoenixCli.exe`. Ensure Phoenix has already been installed through the account-specific steps above and that Discord is fully closed. Then run:

```powershell
pnpm injectPhoenix
```

The installer checks the supported executable and bundle hashes, installs the bootstrap under `%APPDATA%\Vencord\phoenix\bootstrap`, and updates managed Discord launch entries. The official Discord executable is not changed. Open Discord through a normal shortcut afterward. PhoenixSwitcher enable/disable changes take effect for local access-screen behavior after restarting Discord.

To remove the managed installation:

```powershell
pnpm uninjectPhoenix
```

The native port uses the [Sunbird](https://github.com/sunbird-tools/sunbird) runtime's settings and access-screen routines. See [third-party notices](THIRD_PARTY_NOTICES.md). Native source, packaging, licensing and the plugin format still need maintainer review before this can become an upstream feature.

## Deferred scope and ongoing compatibility

Themes and QuickCSS-style editing are intentionally omitted from this beta because pursuing general CSS compatibility across different rendering engines would consume substantial time. The goal is a useful Vencord Phoenix head start, with as much familiar behavior as practical, rather than an unfinished attempt to reproduce every CSS selector and browser effect. The native runtime already contains palette/theme parsing groundwork that contributors can evaluate; omission here is not a claim that native equivalents cannot be built.

We intend to continue compatibility updates as Phoenix changes, reviewing differences between executable versions and validating the affected hooks and behavior. Several Canary builds have now been compared using the structural checker, while Stable and PTB remain regression samples. The recurring maintenance cost is still not established. New executables must pass the actual compatibility checks; a version string alone does not establish support. Broader plugin/theme work and maintenance are expected to benefit from community contributions.

The displayed revision uses Vencord's usual short Git commit hash. It is hexadecimal: a revision containing only digits is coincidental, not a different versioning scheme.

## Compatibility recovery and maintenance

The bundled offline `phoenix_compatibility.exe` checks the current executable without launching Discord. Its JSON lists each passing, failing or dependency-skipped check, affected features and critical failures. A cache is keyed by executable and checker hashes; changing either reruns validation. Launcher logs record counts and the report path.

Critical failures open an independent maximized Windows recovery window before Discord is injected, with update checks, compatibility rechecks and uninstall. Optional failures additionally offer Continue and Continue without warning for the exact current failures. Suppressions disappear when the check passes, allowing a later recurrence to warn again. The native client notifies when previously failing checks pass. The recovery window is independent of Discord's renderer so broken UI hooks do not disable it; it is not a Discord login or password prompt.

Automatic repair is limited to reviewed structural locator variants with unique validated outcomes. Current variants cover the Sentry constructor register change, SVG assets and draw candidates, pending-delete candidates, Canary settings/theme call wrappers, a read-only READY observer and separate seven/nine-argument command adapters. The reusable evidence and regression workflow are documented in [COMPATIBILITY.md](COMPATIBILITY.md). Ambiguous or unvalidated outcomes fail. Future manual fixes should add a regression case and rerun all channel fixtures. This cannot promise compatibility with every new compiler/runtime layout or replace live testing.

Themes and QuickCSS remain deferred because translating CSS and React assumptions into the native engine needs further investigation and substantial time; they have not been ruled out as impossible. Update maintenance will compare real executable changes and failures as new Phoenix builds arrive. We have compared successive Canary builds and incorporated reviewed ABI/locator variants and regression fixtures. That evidence does not establish maintenance effort for every future update. As Phoenix changes, maintainers must inspect failed checks and validate any new repair before adding it.

### Current test-channel limitations

All 61 checks pass on Stable 2.0.101321, PTB 2.0.101505 and Canary 2.0.101605. Earlier Canary samples 2.0.101587/101590 were also inspected during development. The current suite covers READY observation, semantic text colors, SVG assets, command adapters and person/channel/server menu extensions. The Canary person-menu adapter follows the original compact-model builder to its immediate caller and validates the standard MenuItem Vec conversion, preserving the original item construction and click flow. READY observation and seven/nine-argument command adapters are also validated structurally. Person-menu extensions are not used by the currently bundled actions. A passing locator scan does not certify every plugin/UI interaction.

### MessageLogger local storage

Each channel stores observed history in its own `%APPDATA%/Vencord/phoenix[-ptb/-canary]/message-logger.json`. This is a local, unencrypted message-history file, bounded to 32 MiB, 512 messages and 100 edits per message. Writes replace the snapshot atomically. The saved account ID is checked against the next READY account; changing accounts clears the other account's in-memory history before it can be used. Disabling **Retain Logs Between Restarts** removes the snapshot and temporary file without clearing this session's history. Messages received only while Discord was fully closed cannot be reconstructed. Backups and Cloud never include this history.

### Reusable compatibility investigation

Use `phoenix_compatibility.exe <client.exe> --compatibility --report <report.json>` for an offline scan. `scripts/phoenix/debug-client.ps1` provides an optional, non-invasive CDB diagnostic route against a selected installed channel; using it is a separate manual diagnostic action. For focused static IDA analysis, `native/phoenix/tests/slice_pe.py` creates a non-runnable PE slice with original addresses, selected code, unwind records and referenced read-only data. It requires Python and Capstone. Never launch the generated analysis image. These developer tools are not part of the client launch path.

### Startup and channel icons

Installation seeds the first-launch compatibility cache from its completed scan, keyed to the exact client and checker hashes. Validated startup results include the complete gateway registry, native controls, message observers and sidebar icons. The host reuses those results under the existing executable/locator-source fingerprint and rebases addresses for ASLR. Missing results still resolve normally; changing the executable or checker requires fresh compatibility validation. The checker also preserves the original unavailable result for two reviewed optional lookups (the native slider and the READY rewrite path when a validated observer is available), avoiding repeated scans without changing their diagnostics or fallback behavior. Unknown negative entries are rejected. No compatibility checks or plugin hooks are skipped to improve startup time.

The installer copies the matching installed channel's `app.ico` into the resources of its own staged `phoenix_mod_loader.exe`, then records the resulting installed loader hash separately from the downloaded manifest. Existing managed Start Menu/Desktop/taskbar shortcut icons are repaired on update. Discord's executable is never rewritten for this operation.

Automatic setup writes stage/failure diagnostics to `%APPDATA%/Vencord/phoenix/setup/setup-<channel>.log`. Its loader invocation requires a native launch rather than silently accepting an official classic-client fallback. Existing Phoenix installations can be selected without requiring permission to download a new copy. An older public installer does not contain these fixes; use the paired release when available.

PhoenixSwitcher also verifies the saved channel distribution after an explicit forward switch and repairs it only when needed. Switching back to classic remains Discord's original flow; no background preference enforcement is added.


### Startup cache and restart validation

The installer and loader reuse a compatibility report only for the same executable SHA-256 and checker SHA-256. Successful typed locator results seed the native cache; the native runtime independently requires the same locator source hash, file metadata and image unwind signature before using them, and rebases addresses for ASLR. Missing or mismatched results run the original locators. Failed checks are never promoted into successful results.

A managed restart accepts a previous `phoenix-<version>` executable only within the same canonical Discord channel root and with the same channel executable name. This permits Discord to stage a newer native version while the previous version is running. Classic executables, other channels and unrelated paths are rejected. The newly selected executable still passes compatibility validation before native hooks are loaded.

MessageLogger's text mode uses the native foreground option and header text-color setter. Embedded MessageLogger does not patch the row-background color table. The virtual-call adapter validates its call site, option copy and argument layout, and preserves all nine original arguments. Deleted-message dismissal removes the local retained copy through the same clear-history path as its context menu; it does not send a server deletion request.

Deleted-message body and author colors are additionally applied at the native glyph painter, under a named message subtree, so deferred native rendering cannot escape the style scope. The hover painter changes only the matching native message-hover fill to the original translucent red treatment. A clear control is available before visiting Settings; local dismissal immediately hides the retained row and does not serialize session dismissal markers or carry them across accounts.

## Maintenance and issue reporting

I (Blupillcosby) plan to continue maintaining the existing Phoenix functionality with approximately one or two maintenance passes per week, merging upstream changes and working to keep Stable, PTB and Canary supported. Regular Canary updates will be used to catch compatibility changes early. This is an intended maintenance cadence, not a guarantee of an immediate fix for every Discord release.

The goal is continued support for all three channels within the documented feature scope. Minor visual details and expanded features are not all at classic Vencord parity: reproducing Discord's browser DOM, CSS layout and interaction behavior in the native engine would require substantially more time. A compatibility update may validate the native hooks and core workflows without retesting every minor feature of every ported plugin. Structural checks passing must not be read as a complete feature regression test.

Please report Phoenix issues first to [the maintainer's repository](https://github.com/Swagi-REDACTED/Vencord-Phoenix/issues), including the Discord channel, client/build revision and relevant non-sensitive diagnostics. This is the preferred route to reduce the upstream Vencord maintainers' workload. Report upstream too if those maintainers explicitly welcome Phoenix reports or direct you there. I will attempt to investigate unresolved Phoenix errors reported in either repository. Additional ports and broader parity can be community driven.
