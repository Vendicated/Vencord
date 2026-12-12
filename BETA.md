# Try the unofficial Phoenix beta

This is a community testing fork, not an approved upstream Vencord release. **Only PhoenixSwitcher is supported inside Phoenix.** Other Vencord plugins and features require individual native ports. See the [compatibility table](native/phoenix/README.md#current-scope).

This is currently a **source-build beta**. This fork does not provide a prebuilt, one-click Phoenix installer release. The standard upstream Vencord download does not contain this native port.

## Requirements

- Windows x64 and the supported Discord Phoenix 2.0.101321 executable. Other client builds need a compatibility update.
- Git, Node.js 22 or newer, and the pnpm version specified by `package.json`.
- Rust 1.100.1 with the Windows MSVC toolchain and Visual Studio C++ build tools.
- LLVM/libclang; the native build defaults to `C:\Program Files\LLVM\bin`. Set `LIBCLANG_PATH` if yours is elsewhere.
- Go 1.25 or newer for the companion installer, subject to its `go.mod` requirements.

## Get both forks

In a development folder of your choice:

```powershell
git clone --branch beta/phoenix https://github.com/Swagi-REDACTED/Vencord-Phoenix.git
git clone --branch beta/phoenix https://github.com/Swagi-REDACTED/Vencord-Phoenix-Installer.git
cd Vencord-Phoenix
pnpm install --frozen-lockfile
```

## Install Phoenix before applying its native patch

For **non-Nitro accounts**:

1. Build and install this fork's classic Vencord client with `pnpm build --dev` and `pnpm inject`. Select the classic Discord installation you use.
2. Open classic Discord, enable **PhoenixSwitcher** in Vencord's plugin settings, and restart when prompted.
3. Use Discord's **Switch to Phoenix** button to download/install Phoenix. Complete this installation before using the native patcher.
4. Fully close Discord, including its tray process. The unpatched client may show **No Access** until the native plugin is installed.

For **Nitro accounts with Phoenix already installed**, fully close Phoenix and continue below. If it is not installed, complete Discord's normal Phoenix switch/install flow first. Installing classic Vencord is not required merely to expose a switch button that the account already has.

## Build and apply the native beta

From the `Vencord-Phoenix` checkout:

```powershell
pnpm buildPhoenix --dev
New-Item -ItemType Directory -Force dist/Installer | Out-Null
cd ../Vencord-Phoenix-Installer
go build -tags cli -o ../Vencord-Phoenix/dist/Installer/VencordInstallerPhoenixCli.exe
cd ../Vencord-Phoenix
pnpm injectPhoenix
```

Now open Discord normally. The bootstrap loads the native plugin before Phoenix's main thread resumes. Keep PhoenixSwitcher enabled in native Vencord settings; enable/disable changes to its local screen handling take effect after a restart.

The patcher checks the installed client version and SHA-256. A mismatch means that client is unsupported by this beta; a source checkout does not make a different Phoenix version compatible automatically.

## Remove the native beta

Fully close Discord and run this from `Vencord-Phoenix`:

```powershell
pnpm uninjectPhoenix
```

This removes the managed native installation and restores owned launch entries. Classic Vencord has its separate `pnpm uninject` command.

## Development and attribution

The [native documentation](native/phoenix/README.md) describes the plugin format, tests and known limits. The [companion installer fork](https://github.com/Swagi-REDACTED/Vencord-Phoenix-Installer) supplies installation support. Broader compatibility is expected to require community plugin ports and testing over time.

This port uses pinned Sunbird components; see [third-party notices](native/phoenix/THIRD_PARTY_NOTICES.md). Codex assisted with implementation, analysis, tests and documentation, and the commits carry `Assisted-by` disclosure.
