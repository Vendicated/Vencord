"""Exercise the real plugin DLL with an owned host; no Discord process or account."""

import ctypes
import subprocess
import sys
from pathlib import Path

repo = Path(__file__).resolve().parents[3]
root = repo / "native/phoenix/target/access-plugin-fixture"
root.mkdir(parents=True, exist_ok=True)
plugin_source = repo / "src/plugins/phoenixSwitcher.discordDesktop/phoenix/src/lib.rs"

if len(sys.argv) == 1:
    (root / "host.rs").write_text(r'''
use std::sync::atomic::{AtomicU32, Ordering};
static REQUEST: AtomicU32 = AtomicU32::new(0);
#[unsafe(no_mangle)]
pub extern "system" fn phoenix_request_access_screen_override(value: u32) -> u32 {
    if value > 1 { return 2; }
    REQUEST.store(value, Ordering::Release);
    0
}
#[unsafe(no_mangle)]
pub extern "system" fn fixture_request() -> u32 { REQUEST.load(Ordering::Acquire) }
''')
    for source, name in [
        (root / "host.rs", "phoenix_mod_host.dll"),
        (plugin_source, "phoenix_switcher_test.dll"),
    ]:
        subprocess.run(
            [
                "rustc", "+1.100.1", "--edition", "2024", "--crate-type",
                "cdylib", str(source), "-o", str(root / name),
            ],
            check=True,
        )
    for mode in ["missing-host", "supported-host"]:
        subprocess.run([sys.executable, str(Path(__file__).resolve()), mode], check=True)
    sys.exit(0)

callback_type = ctypes.WINFUNCTYPE(None, ctypes.c_char_p)
messages = []
log = callback_type(lambda message: messages.append(message.decode()))
lifecycle_type = ctypes.WINFUNCTYPE(ctypes.c_uint32, callback_type)


class Plugin(ctypes.Structure):
    _fields_ = [
        ("abi_version", ctypes.c_uint32),
        ("platform_mask", ctypes.c_uint32),
        ("name", ctypes.c_char_p),
        ("start", lifecycle_type),
    ]


host = (
    ctypes.WinDLL(str(root / "phoenix_mod_host.dll"))
    if sys.argv[1] == "supported-host" else None
)
plugin = ctypes.WinDLL(str(root / "phoenix_switcher_test.dll"))
plugin.phoenix_plugin_v1.restype = ctypes.POINTER(Plugin)
descriptor = plugin.phoenix_plugin_v1().contents
assert descriptor.abi_version == 1 and descriptor.platform_mask == 2
assert descriptor.name == b"PhoenixSwitcher"
if host is None:
    assert descriptor.start(log) != 0, "Missing host silently accepted"
    print("PASS: plugin rejects a host without the required API")
else:
    host.fixture_request.restype = ctypes.c_uint32
    assert host.fixture_request() == 0
    assert descriptor.start(log) == 0 and host.fixture_request() == 1
    stop = lifecycle_type(("phoenix_plugin_stop", plugin))
    assert stop(log) == 0 and host.fixture_request() == 0
    assert descriptor.start(log) == 0 and host.fixture_request() == 1
    assert any("changes apply on restart" in message for message in messages)
    print("PASS: real plugin requests, clears and restores the override")
