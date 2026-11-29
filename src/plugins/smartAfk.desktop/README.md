# SmartAFK

Automatically mutes, deafens, or disconnects you from voice channels after inactivity, with optional restoration on return.

## Features

- System-wide idle detection using the desktop native helper (not available in the web build).
- Inactivity timer: 5, 10, 15, 20, 25, or 30 minutes.
- Countdown reminder: 15–30 seconds, with faster sounds during the final 5 seconds.
- Adjustable sound volume (0–100%) and sound previews.
- Mute, deafen, or disconnect actions; unnecessary actions and their countdowns are skipped.
- Optional restore/rejoin on return, confirmation, and taskbar and audio alerts.
- Rejoin permission checks before return alerts and before reconnecting; inaccessible channels produce a local notice instead. Automatic rejoin is limited to server voice channels. A previous manual mute requires manual undeafen to avoid opening the microphone.

## Testing

Use the standard 5–30 minute inactivity durations. The temporary 10-second test option is no longer available.

The maintainer reported 23/23 checks passing on the desktop-only refactor (`d65d310`), including TypeScript, lint, build and manual Windows runtime checks. The subsequent polling, voice-state and audio lifecycle changes require fresh build and runtime verification. Linux and macOS have not been verified.

## Credits

- tazo — plugin development and implementation.
- Dashno ([@Dashnooo](https://github.com/Dashnooo)) — functional testing of Mute, Deafen, Disconnect and return confirmation; audio feedback; identified unnecessary actions/countdowns when already muted, deafened or outside voice, and unnecessary return alerts when rejoin permissions are missing; proposed the final five-second fast countdown.

### Contribution record

The contributors confirmed the above attribution. Related implementation changes:

- [9b21de1](https://github.com/Vencord-Georgia/Vencord/commit/9b21de1138560f7baa40eb2bdf39c492e045b168) — check rejoin permissions before return alerts.
- [e4a2000](https://github.com/Vencord-Georgia/Vencord/commit/e4a2000cc6fc550105bf1359bf212dafd6aadf21) — skip unnecessary actions and countdowns.
- [2c1fc07](https://github.com/Vencord-Georgia/Vencord/commit/2c1fc071f596d710f3e959258c818c3df4b3e1d1) — final five-second fast countdown.

This record documents feedback and testing, not authorship of the earlier implementation commits. Later AI-assisted commits retain their original GitHub authorship.

## AI assistance

AI tools assisted extensively with implementation, refactoring, isolated tests, static review and documentation, including Google Gemini and ChatGPT (GPT-6.2). AI-assisted changes must be reviewed and understood by the contributors before submission. The full extent of assistance should be disclosed in the upstream pull request.
