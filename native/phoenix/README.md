# Vencord for Phoenix: early beta

This branch contains an early Windows x64 port of Vencord's native startup and settings integration to Discord Phoenix. **PhoenixSwitcher is the only supported plugin.** It does not provide feature parity with Vencord on Discord's Electron or web clients.

The native client has a different UI and runtime. Existing JavaScript and React plugins do not run in Phoenix automatically. Support for additional plugins requires a Phoenix implementation and testing for that plugin. Expanding compatibility is intended to happen over time, including through community contributions; this is a roadmap, not a release schedule or a promise that every plugin can be ported.

## Current scope

| Area | Beta support |
| --- | --- |
| Client | Discord Phoenix 2.0.101321, Windows x64, exact executable hash |
| Startup | Managed bootstrap before the client main thread resumes |
| Settings | Native donation card, quick actions, notification preferences/history, backup/restore and plugin management |
| Plugin | PhoenixSwitcher, including local access-screen handling |
| Existing Vencord plugins | Unsupported on Phoenix unless explicitly ported |
| Updates | Native Updater tab and installer repair fetch the configured release; unsupported client builds require compatibility verification |
| Other platforms | Not implemented in this beta |

A user reported that the installed candidate works on their non-Nitro account. This is a single-account live result, not a complete account, messaging, voice, accessibility or regression test matrix.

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

Missing metadata or `phoenix: false` excludes a plugin from the Phoenix build. `phoenix: true` requires `phoenix/Cargo.toml`. This beta's native host and build currently support one plugin, PhoenixSwitcher; the metadata is not yet a general-purpose Phoenix plugin API.

Git preserves these tracked files. This branch also preserves the optional `phoenix` flag in the generated plugin list; existing website consumers may need their own change to display it. The regular Vencord bundler builds the TypeScript entry point and does not compile or distribute the Rust implementation. The native bundle is built separately with `buildPhoenix`. A plugin-only submission therefore cannot provide native Phoenix functionality on unmodified upstream Vencord: the framework, packaging and installer changes must also be accepted and released.

## First installation and account setup

The paired installer offers **Unlock Phoenix**, or CLI `--unlock-phoenix`, to automate the Windows x64 Discord Stable flow. It keeps the existing Discord root, uses PhoenixSwitcher and Discord's own updater when a native download is needed, installs the supported native bundle, selects Phoenix for ordinary Discord launches and starts the managed loader. An existing Phoenix installation skips the classic-client stage. Unsupported native builds are refused.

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

Only the client version and hash listed above are supported. A different installed version needs a compatibility update to this beta before native patching can proceed.

## Install and update

The testing fork provides a graphical installer; see its root beta guide for downloads. Choose **Phoenix** to install the native target. Reinstall / Repair downloads the latest compatible native bundle; Uninstall restores managed launch entries. The patcher closes and relaunches a running Phoenix client through its managed bootstrap.

Native **Vencord Settings → Updater** checks for updates in the background and offers Check for Updates and Update and Restart. The installed CLI helper uses the same validated download/install path as the GUI. Native archives are staged before replacement, and failed downloads leave the existing bundle untouched. New Discord client versions still require matching compatibility metadata and verified native signatures.

By default, at each managed startup, a compatible available update also raises a permanent native card in the bottom-right corner, after the window starts drawing and a ten-second settling delay. It offers **Update and Restart**, supports dismissal, and appears at most once per process session. It uses the pinned runtime's in-app notification overlay; it does not enable the runtime's own catalog or updater. If the overlay is unavailable, the update remains accessible from the Updater page and the limitation is logged.

Update checks have a 60-second deadline and a **Cancel Check** button. A timed-out, cancelled or invalid helper response returns to an error state with **Check for Updates** available. The read-only check helper is stopped on cancellation/timeout; update installation is not cancelled by that control. Logs include the helper PID and elapsed time. A historical check-start without a matching result exposed the previous unbounded process wait; the underlying reason that helper stalled was not recovered.

## Native settings parity

The General page contains the upstream donation sticker and Donate link (donations go to upstream Vencord), quick actions for the settings/log folders, source, relaunch and notification history, plus native notification position, timeout, test and history-limit controls. Update cards remain persistent. Image animation depends on the native image renderer; using the original animated asset does not establish live animation parity.

The Updater page exposes startup checks, update-notification preference, repository/channel, release notes, version results, cancellation and manual Update and Restart. Checks and notifications default on. Unlike classic Vencord's background download option, a native update closes/restarts the client and remains an explicit action.

Plugins has native search, enabled/disabled/favorites filters, persistent favorites, details with author/license/source, and a restart-required card. Only installed native implementations appear; PhoenixSwitcher is still the sole supported plugin.

Settings export writes a native JSON backup and reveals it in Explorer. Import takes a native backup path, validates it before applying it, and saves the prior settings to `backups/before-last-restore.json`. Existing plugin preferences and unknown fields survive ordinary setting changes. Classic and native settings remain separate. Notification history is capped at 200 entries; 0 disables and clears it.

QuickCSS and React DevTools use the web/Electron runtime and are not native features. Electron window switches, analytics blocking, donor/contributor account perks and desktop-notification style need separate native implementations; they are not represented by inactive switches. The settings bridge does not enable Sunbird's plugin catalog, themes or independent updater.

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
