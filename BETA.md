# Try the unofficial Phoenix beta

This is a community testing fork, not an approved upstream Vencord release. **PhoenixSwitcher, FakeNitro, MessageLogger and ShowHiddenThings have native beta implementations, alongside NoTrack, Settings, SupportHelper and CrashHandler integrations.** Enable the three new plugins in Vencord Settings → Plugins. Review [feature coverage and differences](native/phoenix/README.md#native-plugin-coverage) before testing; the remaining plugin catalogue and themes still need native ports.

## Download the installer

Download [VencordInstaller.exe from the beta installer release](https://github.com/Swagi-REDACTED/Vencord-Phoenix-Installer/releases/tag/phoenix-beta). This is the graphical installer; ordinary testers do not need Node, Rust, Go or a source checkout.

The installer offers Install, Reinstall / Repair, and Uninstall. **Phoenix**, **Phoenix PTB** and **Phoenix Canary** appear independently when that channel has an installed native executable. Classic-only installations offer **Unlock Phoenix**; incomplete downloads and absent selected native versions are not listed as installed targets. Windows x64 compatibility is determined by structural locator/layout/ABI checks, not a fixed version list.

## First use on a non-Nitro account

Select your normal **Discord**, **Discord PTB** or **Discord Canary** installation and choose **Unlock Phoenix** in the beta installer. It installs/enables PhoenixSwitcher in classic Discord when needed, downloads Phoenix through Discord's updater, selects Phoenix for that same Discord installation, installs the compatible native patch, and launches it. If Phoenix is already installed, it skips the classic download stage.

Normal Discord shortcuts and existing startup entries then launch the managed Phoenix installation. This does not create a separate Discord root. Discord may close and reopen during setup. Progress and **Cancel Setup** are shown in the installer; cancellation finishes the current operation before cleanup.

The equivalent CLI command is:

```powershell
.\VencordInstallerCli.exe --unlock-phoenix
```

Use `--branch ptb` or `--branch canary` for those channels, or `--location "C:\path\to\Discord"` for an existing custom installation. New native versions undergo actual structural checks. Critical failures block loading and open compatibility recovery; optional failures identify the affected features and allow scoped continuation.

### Manual fallback

If automatic setup is unavailable in your Discord host, use this order:

1. In the beta installer, select your normal **Discord** installation and choose **Install**. This installs the classic Vencord build from this fork.
2. Open classic Discord, enable **PhoenixSwitcher** in Vencord's plugin settings, and restart when prompted.
3. Use **Switch to Phoenix** to download/install Phoenix. This step must finish before Phoenix can be patched.
4. Reopen or refresh the beta installer, select **Phoenix**, and choose **Install**. It downloads the compatible native bundle and installs the plugin. If Phoenix is running, the installer closes and relaunches it through the managed startup path.
5. Open Discord normally if it was not already running. PhoenixSwitcher can now load before the local access screen.

An unpatched Phoenix installation may show No Access between steps 3 and 4. Enabling the classic plugin alone does not install the native patch.

## Nitro accounts

If Phoenix is already installed, select **Phoenix** in the beta installer and choose **Install**. You can skip the classic switch-control steps. If Phoenix is not installed, complete Discord's normal switch/install flow first, then install the native mod.

**Unlock Phoenix** can also complete the whole setup and select Phoenix as your normal Discord client, regardless of whether the native client has already been downloaded.

## Updates and repair

Inside Phoenix, open **Settings → Vencord Settings → Updater**. Use **Check for Updates**, then **Update and Restart** when an update is available. The update helper downloads and validates the compatible native release before closing Phoenix. Failed downloads preserve the existing installation.

By default, Phoenix also checks the configured release channel at each managed Vencord startup. Startup checks and update cards can be toggled on the Updater page. Checks time out after 60 seconds; **Cancel Check** stops a stuck check and restores the retry button without restarting Phoenix. When a compatible update is available, a persistent card appears in the selected notification corner (bottom-right by default) after the client has started. Click the card itself to open the Updater modal. The close cross and right-click dismiss it; there is no separate action button on the card. The card appears at most once per session; updates are installed only when requested. An available compatibility update remains actionable even when the installed checker reports failures. The installer independently validates the new bundle before replacing the installed files.

The graphical installer's **Reinstall / Repair** action also downloads the latest compatible build. Installer self-updates use the companion fork's release channel. Classic Vencord builds use this fork's configured beta channel as well.

A changed executable triggers fresh structural validation. Reviewed locator/ABI variants can handle matching later builds automatically; unfamiliar or ambiguous layouts require a manual compatibility fix. Stable/PTB and multiple Canary samples pass the current checks, but future maintenance cost is not established. Additional plugins need explicit native integration and testing. See [compatibility maintenance](native/phoenix/COMPATIBILITY.md).

## Native settings

The Vencord page follows the upstream donation banner and grouped quick actions. Notification preferences open in their own dialog. Plugins offers search, status/tag filters, favorites and details in compact cards. The native catalogue includes the available beta ports and required core integrations; see each plugin and the coverage guide for remaining differences.

**Backup & Restore** has its own sidebar page with native Import/Export file dialogs. Backups use Vencord's `{ settings, quickCss }` format and preserve classic CSS, theme links and plugin settings; those classic assets are not applied to Phoenix. Native settings live in the export's Phoenix section. The previous settings are kept under `backups/before-last-restore.json`.

**Cloud** provides the existing backend protocol, manual transfer, device sync rules and cloud reset actions. Enable it only when you want to connect. The browser handles Discord OAuth; return to **Complete Authorization** and enter the cloud backend's returned secret in the secure native dialog. It does not need your Discord password or Discord token. Cloud credentials remain protected on this device and are excluded from backups. See [native settings and Cloud details](native/phoenix/README.md#native-settings-parity) for remaining native-flow differences.

Themes and QuickCSS-style editing were deferred because engine-specific styling and broad CSS compatibility would take substantial extra work. They are not forgotten or considered impossible; the current goal is the closest practical installation/settings/plugin experience and a useful base for further community work. Classic CSS and theme links remain preserved for future use.

## Uninstall

Select **Phoenix** and choose **Uninstall** in the beta installer. Managed launch entries are restored. Native plugin preferences are retained, as are normal Discord account data. Classic Vencord is a separate installation target and can be uninstalled separately.

## Developers

[Native build instructions, the plugin format and tests](native/phoenix/README.md) are available for contributors. The [companion installer fork](https://github.com/Swagi-REDACTED/Vencord-Phoenix-Installer) includes `build-phoenix.ps1` for reproducible CLI/GUI builds.

The reusable code retains official Vencord repositories as source defaults. Fork release builds select their repository/channel with build-time configuration. The fork-specific release workflows are separate from the code intended for future upstream review.

The port uses pinned Sunbird components; see [third-party notices](native/phoenix/THIRD_PARTY_NOTICES.md). Codex assisted with implementation, analysis, tests and documentation; the commits disclose that assistance.

Revisions use the normal short Git commit hash, which may contain only digits by chance. The release title ends with that revision for compatibility with Vencord's existing updater.

When upgrading a legacy bootstrap that omitted the compatibility checker, the new launcher performs a one-time repair through the checksum-verified paired helper already supplied in the release. It validates compatibility before loading the client; a failed repair opens recovery instead of bypassing checks.
