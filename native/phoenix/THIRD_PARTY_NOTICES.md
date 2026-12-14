# Third-party notices

The Phoenix beta builds against [Sunbird](https://github.com/sunbird-tools/sunbird) revision `45cdc6a2ecb9e0adf4d773c2c0f8f97695983559`. Sunbird is distributed under EUPL-1.2. Its license is reproduced in [SUNBIRD-LICENSE.txt](SUNBIRD-LICENSE.txt) and copied into the native distribution as `SUNBIRD-LICENSE.txt`.

The build fetches that exact revision into the ignored `vendor/sunbird` directory and applies [sunbird-settings.patch](sunbird-settings.patch). The patch exposes a Vencord settings renderer and an entry point for the existing local access-screen routine. The Sunbird-derived code retains its EUPL-1.2 notices and attribution. The source revision and the complete local patch are supplied so that the modifications can be reconstructed.

The surrounding Vencord and PhoenixSwitcher integration files use GPL-3.0-or-later. Rust dependencies and their pinned versions are recorded in `Cargo.lock`; their respective licenses continue to apply. This notice does not replace the required upstream review of the combined native distribution and its source/license obligations.
