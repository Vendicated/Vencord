# Try the unofficial Phoenix beta

This is a community testing fork, not an approved upstream Vencord release. **Only PhoenixSwitcher is supported inside Phoenix.** Other plugins and features need individual native ports.

## Download the installer

Download [VencordInstaller.exe from the beta installer release](https://github.com/Swagi-REDACTED/Vencord-Phoenix-Installer/releases/tag/phoenix-beta). This is the graphical installer; ordinary testers do not need Node, Rust, Go or a source checkout.

The installer offers the usual Install, Reinstall / Repair, and Uninstall actions. The native client is listed as **Phoenix**. This beta currently supports Windows x64 and the verified Phoenix 2.0.101321 executable.

## First use on a non-Nitro account

1. In the beta installer, select your normal **Discord** installation and choose **Install**. This installs the classic Vencord build from this fork.
2. Open classic Discord, enable **PhoenixSwitcher** in Vencord's plugin settings, and restart when prompted.
3. Use **Switch to Phoenix** to download/install Phoenix. This step must finish before Phoenix can be patched.
4. Reopen or refresh the beta installer, select **Phoenix**, and choose **Install**. It downloads the compatible native bundle and installs the plugin. If Phoenix is running, the installer closes and relaunches it through the managed startup path.
5. Open Discord normally if it was not already running. PhoenixSwitcher can now load before the local access screen.

An unpatched Phoenix installation may show No Access between steps 3 and 4. Enabling the classic plugin alone does not install the native patch.

## Nitro accounts

If Phoenix is already installed, select **Phoenix** in the beta installer and choose **Install**. You can skip the classic switch-control steps. If Phoenix is not installed, complete Discord's normal switch/install flow first, then install the native mod.

## Updates and repair

Inside Phoenix, open **Settings → Vencord Settings → Updater**. Use **Check for Updates**, then **Update and Restart** when an update is available. The update helper downloads and validates the compatible native release before closing Phoenix. Failed downloads preserve the existing installation.

Phoenix also checks the configured release channel at each managed Vencord startup. When a compatible update is available, a persistent card appears in the bottom-right corner after the client has started. It offers **Update and Restart** and can be dismissed. The card appears at most once per session; updates are installed only when requested. Unsupported client builds and failed checks do not offer an install button.

The graphical installer's **Reinstall / Repair** action also downloads the latest compatible build. Installer self-updates use the companion fork's release channel. Classic Vencord builds use this fork's configured beta channel as well.

A changed or unsupported Discord Phoenix executable still requires a compatibility update to this port. The mod will not apply signatures from a different supported build automatically. Other plugins remain unsupported in Phoenix until ported and tested.

## Uninstall

Select **Phoenix** and choose **Uninstall** in the beta installer. Managed launch entries are restored. Native plugin preferences are retained, as are normal Discord account data. Classic Vencord is a separate installation target and can be uninstalled separately.

## Developers

[Native build instructions, the plugin format and tests](native/phoenix/README.md) are available for contributors. The [companion installer fork](https://github.com/Swagi-REDACTED/Vencord-Phoenix-Installer) includes `build-phoenix.ps1` for reproducible CLI/GUI builds.

The reusable code retains official Vencord repositories as source defaults. Fork release builds select their repository/channel with build-time configuration. The fork-specific release workflows are separate from the code intended for future upstream review.

The port uses pinned Sunbird components; see [third-party notices](native/phoenix/THIRD_PARTY_NOTICES.md). Codex assisted with implementation, analysis, tests and documentation; the commits disclose that assistance.
