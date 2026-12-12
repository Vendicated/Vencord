# Native updater smoke test

The notification baseline is commit `48c2e19`. This subsequent documentation-only revision is a harmless update target: its native behavior is identical, while the packaged source revision changes so the normal release updater detects it.

The first live update reached notification-enabled build `bfff0c7`, including a successful restart and automatic up-to-date check. When this build is already installed, preserve it as the baseline and publish a subsequent documentation-only revision to test the startup card. Reinstalling the older preserved baseline is unnecessary.

Use a preserved, hash-verified bundle built from the baseline with the companion beta-configured CLI helper. Install it through the source-install path, then launch through the managed bootstrap. Do this after the newer beta release is published so the update check selects the intended target.

Expected behavior:

1. The native startup log records an automatic check of the configured beta channel and the installed/latest source revisions.
2. A permanent native update card appears in the bottom-right corner after the window starts drawing and a ten-second settling delay. Dismissing it does not repeat the card during that process session.
3. **Update and Restart** invokes the installed helper, downloads and verifies the compatible release, replaces the bootstrap, and relaunches Phoenix.
4. The installed `bootstrap/build.json` revision becomes the newer release revision. The next startup check reports no update, and no update card appears.

This exercises the ordinary installer/update path. Do not fake an installed revision or relax file/client compatibility checks for the test. The updater compares release revisions, so use the current fork beta channel and verify its manifest before installing an older baseline.

Native update checks and the update card do not install anything automatically. Other plugins remain unsupported until explicitly ported.
