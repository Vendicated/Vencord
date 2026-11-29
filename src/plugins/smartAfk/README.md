# SmartAFK

Automatically mutes, deafens, or disconnects you from voice channels after inactivity, with optional restoration on return.

## Features

- System-wide idle detection when supported by the desktop client.
- Inactivity timer: 5, 10, 15, 20, 25, or 30 minutes.
- Countdown reminder: 15–30 seconds, with faster sounds during the final 5 seconds.
- Adjustable sound volume (0–100%) and sound previews.
- Mute, deafen, or disconnect actions; unnecessary actions and their countdowns are skipped.
- Optional restore/rejoin on return, confirmation, and taskbar and audio alerts.
- Rejoin permission checks before return alerts and before reconnecting; inaccessible channels produce a local notice instead.

## Testing

The test branch includes a 10-second inactivity option for quick testing. This option is not intended for upstream submission.

## Credits

- tazo — plugin development and implementation.
- Dashno — functional testing, bug discovery, and UX feedback.

## AI assistance

AI tools assisted with development and revisions, including Google Gemini and ChatGPT (GPT-6.2). AI-assisted changes must be reviewed and understood by the contributors before submission. The full extent of assistance should be disclosed in the upstream pull request.
