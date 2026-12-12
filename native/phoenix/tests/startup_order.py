"""Check the production bootstrap with an owned, isolated client and host."""

import hashlib
import json
import os
import shutil
import subprocess
import time
from pathlib import Path

repo = Path(__file__).resolve().parents[3]
root = repo / 'native/phoenix/target/startup-order-fixture'
native = root / 'profile/Discord/phoenix-2.0.101321'
native.mkdir(parents=True, exist_ok=True)
bundle = root / 'bundle'
bundle.mkdir(exist_ok=True)
(root / 'client.rs').write_text(r'''
fn main() {
    let dir=std::env::current_exe().unwrap().parent().unwrap().to_owned();
    let ready=dir.join("plugin-ready.txt").is_file();
    std::fs::write(dir.join("result.txt"),if ready {"plugin-ready-before-main"} else {"plugin-missing-at-main"}).unwrap();
    if !ready {std::process::exit(1)}
}
''')
(root / 'host.rs').write_text(r'''
use std::ffi::c_void;
#[unsafe(no_mangle)]
pub extern "system" fn phoenix_prepare_settings(_: *mut c_void)->u32 {0}
#[unsafe(no_mangle)]
pub extern "system" fn phoenix_prepare_startup(module: *mut c_void)->u32 {
    if module.is_null(){return 10}
    if std::env::var_os("VENCORD_TEST_FAIL_STARTUP").is_some(){return 42}
    let dir=std::env::current_exe().unwrap().parent().unwrap().to_owned();
    std::fs::write(dir.join("plugin-ready.txt"),b"initialized").unwrap();
    0
}
''')
subprocess.run(
    [
        "rustc", "+1.100.1", "--edition", "2024", str(root / "client.rs"),
        "-o", str(native / "Discord.exe"),
    ],
    check=True,
)
subprocess.run(
    [
        "rustc", "+1.100.1", "--edition", "2024", "--crate-type", "cdylib",
        str(root / "host.rs"), "-o", str(bundle / "phoenix_mod_host.dll"),
    ],
    check=True,
)
shutil.copyfile(
    repo / "dist/phoenix/phoenix_mod_loader.exe",
    bundle / "phoenix_mod_loader.exe",
)
for name in ["result.txt", "plugin-ready.txt"]:
    (native / name).unlink(missing_ok=True)

env = dict(os.environ, LOCALAPPDATA=str(root / "profile"))
result = subprocess.run(
    [str(bundle / "phoenix_mod_loader.exe"), "--launch"],
    env=env, text=True, capture_output=True, timeout=20,
)
print(result.stdout)
assert result.returncode == 0, result.stderr

deadline = time.monotonic() + 5
while not (native / "result.txt").exists() and time.monotonic() < deadline:
    time.sleep(.02)
observed = (native / "result.txt").read_text()
assert observed == "plugin-ready-before-main", observed
print("PASS: plugin initialization completed before the owned client entered main")
for name in ["result.txt", "plugin-ready.txt"]:
    (native / name).unlink(missing_ok=True)
failure = subprocess.run(
    [str(bundle / "phoenix_mod_loader.exe"), "--launch"],
    env=dict(env, VENCORD_TEST_FAIL_STARTUP="1"),
    text=True, capture_output=True, timeout=20,
)
assert failure.returncode != 0, "Startup failure was ignored"
assert "42" in failure.stderr, failure.stderr
assert not (native / "result.txt").exists(), "Client main ran after startup failed"
print("PASS: failed plugin initialization prevented the owned client entering main")

custom_root = root / "custom/Discord"
custom_native = custom_root / "phoenix-2.0.101321"
custom_native.mkdir(parents=True, exist_ok=True)
shutil.copyfile(native / "Discord.exe", custom_native / "Discord.exe")
(custom_root / "install-state").mkdir(exist_ok=True)
(custom_root / "launcher_settings.toml").write_text('distribution = "phoenix"\n')
(custom_root / "install-state/phoenix.toml").write_text('next = "2.0.101321"\n')
for name in ["result.txt", "plugin-ready.txt"]:
    (custom_native / name).unlink(missing_ok=True)
config = {
    "discordRoot": str(custom_root.resolve()),
    "version": "2.0.101321",
    "exeSha256": hashlib.sha256((custom_native / "Discord.exe").read_bytes()).hexdigest(),
}
(bundle / "launch.json").write_text(json.dumps(config))
custom = subprocess.run(
    [str(bundle / "phoenix_mod_loader.exe"), "--installed"],
    env=env, text=True, capture_output=True, timeout=20,
)
assert custom.returncode == 0, custom.stderr
deadline = time.monotonic() + 5
while not (custom_native / "result.txt").exists() and time.monotonic() < deadline:
    time.sleep(.02)
assert (custom_native / "result.txt").read_text() == "plugin-ready-before-main"
print("PASS: managed startup honors a custom installed Phoenix location")
