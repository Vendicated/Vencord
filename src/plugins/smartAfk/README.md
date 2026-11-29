# SmartAFK

Automatically mutes, deafens, or disconnects you from voice channels after a configurable period of system-wide inactivity, and seamlessly restores your state when you return.

## Features

- **System-Wide Idle Detection:** Monitors mouse and keyboard activity across the entire operating system, not just inside the Discord window.
- **Configurable Inactivity Timer:** Choose between 5, 10, 15, 20, 25, or 30 minutes of inactivity.
- **Two-Stage Audio Countdown:** Plays a calm reminder countdown before going AFK, speeding up during the final 10 seconds, with adjustable master volume (`0%` to `100%`) and live sound previews.
- **Flexible AFK Actions:** Automatically mute microphone, deafen audio, or disconnect from the voice channel.
- **Smart Return & Confirmation:** Flashes the taskbar, plays a return alert chime, and optionally asks for confirmation before unmuting, undeafening, or rejoining your previous voice channel (with ephemeral permission feedback if access was revoked).