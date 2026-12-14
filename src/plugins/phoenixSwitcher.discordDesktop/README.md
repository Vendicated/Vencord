# PhoenixSwitcher

Shows Discord's Phoenix settings and switch controls on supported installations. On the experimental native Phoenix build, it requests local access-screen handling before the client starts.

**Phoenix support is an early beta.** The fork also includes initial native ports of FakeNitro, MessageLogger and ShowHiddenThings, plus native core integrations, with their coverage and differences documented in the native beta guide. Other plugins require individual Phoenix implementations and testing, with further community contributions expected over time.

See the [native beta documentation](../../../native/phoenix/README.md) for the supported client build, separate build/install steps and compatibility limits. The `phoenix/` directory is source for the experimental native build; the regular Vencord bundle does not compile it.

For a first installation on a **non-Nitro account**, enable PhoenixSwitcher in classic Vencord and restart when prompted, then use **Switch to Phoenix** to install Phoenix. Fully close Discord before running the native patcher. Only after that patch is installed can PhoenixSwitcher load inside Phoenix and handle the local access screen.

The paired beta installer's **Unlock Phoenix** button and CLI `--unlock-phoenix` automate this order. When the installer explicitly requests setup, this plugin uses Discord's native updater, verifies the download, flushes storage, selects Phoenix for normal Discord launches and hands back to the installer for native patching and launch. Ordinary plugin startup without a valid installer request does not download or switch anything. Other plugin preferences are preserved.

**Nitro users with Phoenix already installed** can go straight to closing Phoenix and applying the native patch. If Phoenix is not installed yet, install it through Discord's normal switch flow first. The patcher cannot patch a client that has not been installed.

Automatic setup and this verified native bundle currently target regular Discord Stable on Windows x64. Phoenix may exist on other Discord channels; that does not establish this port's compatibility with those executables.

After an explicit Switch to Phoenix action, PhoenixSwitcher verifies the matching channel launcher selection and repairs it only if necessary before Discord finishes the switch. This check does not run on plugin startup or alter Switch Back / classic selection. Automatic setup also verifies its selection.
