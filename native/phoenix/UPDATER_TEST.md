# Native updater notification smoke test

Use the installed `4034475` release as the baseline. The next cleanup release is also a notification test target: its real Git revision changes while preserving the notification behavior. Do not edit an installed manifest to fake an old version.

1. After the newer release is published, fully restart Phoenix normally on the installed baseline. Leave startup checks and update notifications enabled.
2. After the window starts drawing and the ten-second settling delay, a permanent card appears in the configured corner (bottom-right by default).
3. The card says **A Vencord update is available!** and **Click here to view the update**. There is no separate Update and Restart button. The background follows the native semantic palette. The close cross dismisses; right-click dismisses; clicking the card opens the Updater modal and dismisses the card. Dismissal does not repeat the card during the same process session.
4. In the Updater modal/page, choose **Update and Restart**. The helper validates the release, replaces the managed bootstrap and relaunches Phoenix. Existing settings remain.
5. The installed `bootstrap/build.json` revision matches the published short Git hash. The next startup check reports no update and shows no card.

Check the close/right-click cases in separate sessions before installing if desired. Reopening the Updater settings page alone does not test the startup card. A numeric-only short hash is valid hexadecimal and uses the same versioning format as other releases.

The updater installs only when requested. Keep the client version/hash guard and ordinary file verification enabled throughout the test.
