# Try the unofficial Phoenix beta

This is a community testing fork, not an approved upstream Vencord release. **PhoenixSwitcher, FakeNitro, MessageLogger and ShowHiddenThings have native beta implementations.** Enable the three new plugins in Vencord Settings → Plugins. Review [feature coverage and differences](native/phoenix/README.md#native-plugin-coverage) before testing; the remaining plugin catalogue and themes still need native ports.

## Download the installer

Download [VencordInstaller.exe from the beta installer release](https://github.com/Swagi-REDACTED/Vencord-Phoenix-Installer/releases/tag/phoenix-beta). This is the graphical installer; ordinary testers do not need Node, Rust, Go or a source checkout.

The installer offers the usual Install, Reinstall / Repair, and Uninstall actions. The native client is listed as **Phoenix**. This beta currently supports Windows x64 and the verified Phoenix 2.0.101321 executable.

## First use on a non-Nitro account

Select your normal **Discord** installation and choose **Unlock Phoenix** in the beta installer. It installs/enables PhoenixSwitcher in classic Discord when needed, downloads Phoenix through Discord's updater, selects Phoenix for that same Discord installation, installs the compatible native patch, and launches it. If Phoenix is already installed, it skips the classic download stage.

Normal Discord shortcuts and existing startup entries then launch the managed Phoenix installation. This does not create a separate Discord root. Discord may close and reopen during setup. Progress and **Cancel Setup** are shown in the installer; cancellation finishes the current operation before cleanup.

The equivalent CLI command is:

```powershell
.\VencordInstallerCli.exe --unlock-phoenix
```

For a custom Discord Stable directory, add `--location "C:\path\to\Discord"`. Automatic setup currently supports Windows x64 and the verified native build only. If Discord downloads a newer unsupported Phoenix executable, the patcher refuses it and reports the compatibility issue.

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

By default, Phoenix also checks the configured release channel at each managed Vencord startup. Startup checks and update cards can be toggled on the Updater page. Checks time out after 60 seconds; **Cancel Check** stops a stuck check and restores the retry button without restarting Phoenix. When a compatible update is available, a persistent card appears in the selected notification corner (bottom-right by default) after the client has started. It offers **Update and Restart** and can be dismissed. The card appears at most once per session; updates are installed only when requested. Unsupported client builds and failed checks do not offer an install button.

The graphical installer's **Reinstall / Repair** action also downloads the latest compatible build. Installer self-updates use the companion fork's release channel. Classic Vencord builds use this fork's configured beta channel as well.

A changed or unsupported Discord Phoenix executable still requires a compatibility update to this port. The mod will not apply signatures from a different supported build automatically. Other plugins remain unsupported in Phoenix until ported and tested.

## Native settings

The Vencord page follows the upstream donation banner and grouped quick actions. Notification preferences open in their own dialog. Plugins offers search, status/tag filters, favorites and details in compact cards. Only PhoenixSwitcher is supported.

**Backup & Restore** has its own sidebar page with native Import/Export file dialogs. Backups use Vencord's `{ settings, quickCss }` format and preserve classic CSS, theme links and plugin settings; those classic assets are not applied to Phoenix. Native settings live in the export's Phoenix section. The previous settings are kept under `backups/before-last-restore.json`.

**Cloud** provides the existing backend protocol, manual transfer, device sync rules and cloud reset actions. Enable it only when you want to connect. The browser handles Discord OAuth; return to **Complete Authorization** and enter the cloud backend's returned secret in the secure native dialog. It does not need your Discord password or Discord token. Cloud credentials remain protected on this device and are excluded from backups. See [native settings and Cloud details](native/phoenix/README.md#native-settings-parity) for remaining native-flow differences.

Themes are deferred to the next phase. This pass does not add theme support or port other plugins.

## Uninstall

Select **Phoenix** and choose **Uninstall** in the beta installer. Managed launch entries are restored. Native plugin preferences are retained, as are normal Discord account data. Classic Vencord is a separate installation target and can be uninstalled separately.

## Developers

[Native build instructions, the plugin format and tests](native/phoenix/README.md) are available for contributors. The [companion installer fork](https://github.com/Swagi-REDACTED/Vencord-Phoenix-Installer) includes `build-phoenix.ps1` for reproducible CLI/GUI builds.

The reusable code retains official Vencord repositories as source defaults. Fork release builds select their repository/channel with build-time configuration. The fork-specific release workflows are separate from the code intended for future upstream review.

The port uses pinned Sunbird components; see [third-party notices](native/phoenix/THIRD_PARTY_NOTICES.md). Codex assisted with implementation, analysis, tests and documentation; the commits disclose that assistance.
