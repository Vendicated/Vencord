// SPDX-License-Identifier: GPL-3.0-or-later
use sha2::{Digest, Sha256};
use std::{
    ffi::{c_char, c_void},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::OnceLock,
};

#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetSystemDirectoryW(buffer: *mut u16, size: u32) -> u32;
    fn GetModuleFileNameW(module: *mut c_void, buffer: *mut u16, size: u32) -> u32;
    fn LoadLibraryExW(path: *const u16, file: *mut c_void, flags: u32) -> *mut c_void;
    fn GetProcAddress(module: *mut c_void, name: *const c_char) -> *mut c_void;
    fn DisableThreadLibraryCalls(module: *mut c_void) -> i32;
}
static REAL: OnceLock<usize> = OnceLock::new();

fn module_path(module: *mut c_void) -> Option<PathBuf> {
    let mut buffer = vec![0u16; 32768];
    let len = unsafe { GetModuleFileNameW(module, buffer.as_mut_ptr(), buffer.len() as u32) };
    if len == 0 || len as usize >= buffer.len() {
        return None;
    }
    Some(PathBuf::from(String::from_utf16_lossy(
        &buffer[..len as usize],
    )))
}
fn wide(path: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    path.as_os_str().encode_wide().chain(Some(0)).collect()
}
fn system_winmm() -> usize {
    *REAL.get_or_init(|| {
        let mut buffer = [0u16; 32768];
        let len = unsafe { GetSystemDirectoryW(buffer.as_mut_ptr(), buffer.len() as u32) };
        if len == 0 || len as usize >= buffer.len() {
            return 0;
        }
        let path =
            PathBuf::from(String::from_utf16_lossy(&buffer[..len as usize])).join("winmm.dll");
        unsafe { LoadLibraryExW(wide(&path).as_ptr(), std::ptr::null_mut(), 0x800) as usize }
    })
}
unsafe fn forward(name: *const c_char, period: u32) -> u32 {
    let module = system_winmm();
    if module == 0 {
        return 97;
    }
    let function = unsafe { GetProcAddress(module as *mut c_void, name) };
    if function.is_null() {
        return 97;
    }
    let function: unsafe extern "system" fn(u32) -> u32 = unsafe { std::mem::transmute(function) };
    unsafe { function(period) }
}
#[unsafe(no_mangle)]
pub extern "system" fn timeBeginPeriod(period: u32) -> u32 {
    unsafe { forward(c"timeBeginPeriod".as_ptr(), period) }
}
#[unsafe(no_mangle)]
pub extern "system" fn timeEndPeriod(period: u32) -> u32 {
    unsafe { forward(c"timeEndPeriod".as_ptr(), period) }
}

fn hash(path: &Path) -> Result<String, String> {
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 65536];
    loop {
        let size = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if size == 0 {
            break;
        }
        hasher.update(&buffer[..size]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}
fn boot(root: &Path) -> Result<(), String> {
    let config: serde_json::Value = serde_json::from_slice(
        &std::fs::read(root.join(".vencord/install.json")).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let exe = module_path(std::ptr::null_mut()).ok_or("Executable path unavailable")?;
    if exe.parent() != Some(root)
        || config["schemaVersion"].as_u64() != Some(1)
        || config["exeSha256"].as_str() != Some(hash(&exe)?.as_str())
    {
        return Err(
            "Phoenix build changed or install manifest invalid; native mod disabled".into(),
        );
    }
    for name in [
        "phoenix_mod_host.dll",
        "phoenix_switcher_test.dll",
        "plugin.json",
    ] {
        let expected = config["files"][name]
            .as_str()
            .ok_or("Missing bundle checksum")?;
        if hash(&root.join(".vencord").join(name))? != expected {
            return Err(format!("Bundle checksum mismatch: {name}"));
        }
    }
    let host = unsafe {
        LoadLibraryExW(
            wide(&root.join(".vencord/phoenix_mod_host.dll")).as_ptr(),
            std::ptr::null_mut(),
            8,
        )
    };
    if host.is_null() {
        return Err("Could not load native Vencord host".into());
    }
    let prepare = unsafe { GetProcAddress(host, c"phoenix_prepare_persistent".as_ptr()) };
    if prepare.is_null() {
        return Err("Persistent initialization export missing".into());
    }
    let prepare: unsafe extern "system" fn(*mut c_void) -> u32 =
        unsafe { std::mem::transmute(prepare) };
    let result = unsafe { prepare(host) };
    if result != 0 {
        return Err(format!("Native Vencord preparation failed: {result}"));
    }
    Ok(())
}
#[unsafe(no_mangle)]
pub unsafe extern "system" fn DllMain(module: *mut c_void, reason: u32, _: *mut c_void) -> i32 {
    if reason == 1 {
        unsafe {
            DisableThreadLibraryCalls(module);
        }
        if system_winmm() == 0 {
            return 0;
        }
        if let Some(path) = module_path(module) {
            if let Some(root) = path.parent() {
                let result = std::panic::catch_unwind(|| boot(root));
                if let Ok(mut log) = std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(root.join(".vencord/boot.log"))
                {
                    let _ = writeln!(log, "persistent startup: {result:?}");
                }
            }
        }
    }
    1
}
