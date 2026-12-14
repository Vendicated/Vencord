// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later

use std::{
    ffi::{c_char, c_void},
    path::PathBuf,
    ptr::{null, null_mut},
};

mod compatibility;
mod recovery;

fn executable_name(config: &serde_json::Value) -> Result<&str, String> {
    match config["executable"].as_str().unwrap_or("Discord.exe") {
        name @ ("Discord.exe" | "DiscordPTB.exe" | "DiscordCanary.exe") => Ok(name),
        _ => Err("Invalid Phoenix executable name".into()),
    }
}

fn managed_config() -> Result<serde_json::Value, String> {
    let file = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name("launch.json");
    let mut config: serde_json::Value =
        serde_json::from_slice(&std::fs::read(file).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    if let Some(root) = config["discordRoot"].as_str() {
        if let Ok(state) =
            std::fs::read_to_string(PathBuf::from(root).join("install-state/phoenix.toml"))
        {
            if let Some(version) = state
                .lines()
                .filter_map(|line| line.split_once('='))
                .find(|(key, _)| key.trim() == "next")
                .map(|(_, value)| value.trim().trim_matches('"'))
            {
                if !version.is_empty()
                    && version
                        .bytes()
                        .all(|byte| byte.is_ascii_digit() || byte == b'.')
                {
                    config["version"] = version.into();
                }
            }
        }
    }
    Ok(config)
}

fn bootstrap_log(message: &str) {
    use std::io::Write;
    if let Ok(exe) = std::env::current_exe() {
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(exe.with_file_name("bootstrap.log"))
        {
            let _ = writeln!(
                file,
                "pid={} tick_ms={} {message}",
                std::process::id(),
                unsafe { GetTickCount64() }
            );
        }
    }
}

fn managed_supported(config: &serde_json::Value) -> Result<compatibility::Decision, String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let root = PathBuf::from(
        config["discordRoot"]
            .as_str()
            .ok_or("Missing Discord root")?,
    );
    let setting = std::fs::read_to_string(root.join("launcher_settings.toml")).unwrap_or_default();
    let state =
        std::fs::read_to_string(root.join("install-state/phoenix.toml")).unwrap_or_default();
    let version = config["version"]
        .as_str()
        .ok_or("Missing supported version")?;
    let value = |text: &str, key: &str| {
        text.lines()
            .filter_map(|line| line.split_once('='))
            .find(|(k, _)| k.trim() == key)
            .map(|(_, v)| v.trim().trim_matches('"').to_owned())
    };
    if value(&setting, "distribution").as_deref() != Some("phoenix")
        || value(&state, "next").as_deref() != Some(version)
    {
        return Ok(compatibility::Decision::Official);
    }
    let mut file = match std::fs::File::open(
        root.join(format!("phoenix-{version}"))
            .join(executable_name(config)?),
    ) {
        Ok(file) => file,
        Err(_) => return Ok(compatibility::Decision::Official),
    };
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 65536];
    loop {
        let size = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if size == 0 {
            break;
        }
        hash.update(&buffer[..size]);
    }
    let actual: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    let scanner = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name("phoenix_compatibility.exe");
    if scanner.is_file() || config["files"]["phoenix_compatibility.exe"].is_string() {
        return compatibility::check(config, &actual);
    }
    Ok(if config["exeSha256"].as_str() == Some(actual.as_str()) {
        compatibility::Decision::Load
    } else {
        compatibility::Decision::Official
    })
}

fn official_launch(config: &serde_json::Value) -> Result<(), String> {
    let root = PathBuf::from(
        config["discordRoot"]
            .as_str()
            .ok_or("Missing Discord root")?,
    );
    std::process::Command::new(root.join(executable_name(config)?))
        .args(std::env::args().skip(2))
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn target_executable(config: Option<&serde_json::Value>) -> Result<PathBuf, String> {
    if let Some(config) = config {
        let root = config["discordRoot"]
            .as_str()
            .ok_or("Missing Phoenix installation path")?;
        let version = config["version"]
            .as_str()
            .ok_or("Missing supported Phoenix version")?;
        if version.is_empty()
            || !version
                .bytes()
                .all(|byte| byte.is_ascii_digit() || byte == b'.')
        {
            return Err("Invalid supported Phoenix version".into());
        }
        return Ok(PathBuf::from(root)
            .join(format!("phoenix-{version}"))
            .join(executable_name(config)?));
    }
    Ok(
        PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("LOCALAPPDATA missing")?)
            .join("Discord/phoenix-2.0.101321/Discord.exe"),
    )
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut c_void;
    fn QueryFullProcessImageNameW(
        process: *mut c_void,
        flags: u32,
        path: *mut u16,
        size: *mut u32,
    ) -> i32;
    fn VirtualAllocEx(
        process: *mut c_void,
        address: *mut c_void,
        size: usize,
        allocation: u32,
        protect: u32,
    ) -> *mut c_void;
    fn VirtualFreeEx(process: *mut c_void, address: *mut c_void, size: usize, kind: u32) -> i32;
    fn WriteProcessMemory(
        process: *mut c_void,
        address: *mut c_void,
        data: *const c_void,
        size: usize,
        written: *mut usize,
    ) -> i32;
    fn GetModuleHandleW(name: *const u16) -> *mut c_void;
    fn GetProcAddress(module: *mut c_void, name: *const c_char) -> *mut c_void;
    fn CreateRemoteThread(
        process: *mut c_void,
        attributes: *const c_void,
        stack_size: usize,
        start: unsafe extern "system" fn(*mut c_void) -> u32,
        parameter: *mut c_void,
        flags: u32,
        id: *mut u32,
    ) -> *mut c_void;
    fn WaitForSingleObject(handle: *mut c_void, timeout: u32) -> u32;
    fn CreateMutexW(attributes: *const c_void, owner: i32, name: *const u16) -> *mut c_void;
    fn ReleaseMutex(handle: *mut c_void) -> i32;
    fn GetExitCodeThread(thread: *mut c_void, code: *mut u32) -> i32;
    fn CloseHandle(handle: *mut c_void) -> i32;
    fn K32EnumProcessModules(
        process: *mut c_void,
        modules: *mut *mut c_void,
        size: u32,
        needed: *mut u32,
    ) -> i32;
    fn K32GetModuleBaseNameW(
        process: *mut c_void,
        module: *mut c_void,
        name: *mut u16,
        size: u32,
    ) -> u32;
    fn LoadLibraryExW(path: *const u16, file: *mut c_void, flags: u32) -> *mut c_void;
    fn FreeLibrary(module: *mut c_void) -> i32;
    fn CreateProcessW(
        application: *const u16,
        command: *mut u16,
        process_attributes: *const c_void,
        thread_attributes: *const c_void,
        inherit: i32,
        flags: u32,
        environment: *const c_void,
        directory: *const u16,
        startup: *const StartupInfo,
        information: *mut ProcessInfo,
    ) -> i32;
    fn ResumeThread(thread: *mut c_void) -> u32;
    fn TerminateProcess(process: *mut c_void, code: u32) -> i32;
    fn K32EnumProcesses(processes: *mut u32, size: u32, needed: *mut u32) -> i32;
    fn GetConsoleWindow() -> *mut c_void;
    fn GetTickCount64() -> u64;
}
#[link(name = "user32")]
unsafe extern "system" {
    fn ShowWindow(window: *mut c_void, show: i32) -> i32;
}

#[repr(C)]
struct StartupInfo {
    size: u32,
    reserved: *mut u16,
    desktop: *mut u16,
    title: *mut u16,
    x: u32,
    y: u32,
    x_size: u32,
    y_size: u32,
    x_chars: u32,
    y_chars: u32,
    fill: u32,
    flags: u32,
    show: u16,
    reserved_size: u16,
    reserved_bytes: *mut u8,
    stdin: *mut c_void,
    stdout: *mut c_void,
    stderr: *mut c_void,
}
#[repr(C)]
struct ProcessInfo {
    process: *mut c_void,
    thread: *mut c_void,
    pid: u32,
    tid: u32,
}

struct Launch {
    process: Handle,
    thread: Handle,
    pid: u32,
    resumed: bool,
}
impl Drop for Launch {
    fn drop(&mut self) {
        if !self.resumed {
            unsafe {
                TerminateProcess(self.process.0, 1);
            }
        }
    }
}

fn launch(path: &std::path::Path, inactive: bool) -> Result<Launch, String> {
    let mut pids = vec![0u32; 4096];
    let mut needed = 0;
    let capacity = std::mem::size_of_val(pids.as_slice()) as u32;
    if unsafe { K32EnumProcesses(pids.as_mut_ptr(), capacity, &mut needed) } == 0
        || needed >= capacity
    {
        return Err("Could not check for an existing Phoenix session".into());
    }
    for pid in pids
        .into_iter()
        .take(needed as usize / 4)
        .filter(|&pid| pid != 0)
    {
        let process = unsafe { OpenProcess(0x1000, 0, pid) };
        if process.is_null() {
            continue;
        }
        let process = Handle(process);
        let mut name = vec![0u16; 32768];
        let mut len = name.len() as u32;
        if unsafe { QueryFullProcessImageNameW(process.0, 0, name.as_mut_ptr(), &mut len) } == 0 {
            continue;
        }
        let existing = PathBuf::from(String::from_utf16_lossy(&name[..len as usize]));
        if existing.file_name().is_some_and(|name| {
            name.to_string_lossy()
                .eq_ignore_ascii_case(&path.file_name().unwrap_or_default().to_string_lossy())
        }) && existing.canonicalize().ok().as_deref() == Some(path)
        {
            return Err(format!(
                "Phoenix is already running (PID={pid}). Exit it completely from its system tray, then run this launcher again."
            ));
        }
    }
    let mut startup: StartupInfo = unsafe { std::mem::zeroed() };
    startup.size = std::mem::size_of::<StartupInfo>() as u32;
    let mut info: ProcessInfo = unsafe { std::mem::zeroed() };
    let application = wide(path.as_os_str());
    let mut command = wide(std::ffi::OsStr::new(&format!(
        "\"{}\"{}",
        path.display(),
        if inactive { " --start-inactive" } else { "" }
    )));
    let directory = wide(path.parent().ok_or("Client directory missing")?.as_os_str());
    if unsafe {
        CreateProcessW(
            application.as_ptr(),
            command.as_mut_ptr(),
            null(),
            null(),
            0,
            4,
            null(),
            directory.as_ptr(),
            &startup,
            &mut info,
        )
    } == 0
    {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(Launch {
        process: Handle(info.process),
        thread: Handle(info.thread),
        pid: info.pid,
        resumed: false,
    })
}

fn host_module(process: *mut c_void) -> Result<Option<*mut c_void>, String> {
    let mut modules = vec![null_mut(); 1024];
    let mut needed = 0;
    let capacity = std::mem::size_of_val(modules.as_slice()) as u32;
    if unsafe { K32EnumProcessModules(process, modules.as_mut_ptr(), capacity, &mut needed) } == 0
        || needed > capacity
    {
        return Err("Could not enumerate target modules".into());
    }
    for module in modules
        .into_iter()
        .take(needed as usize / std::mem::size_of::<*mut c_void>())
    {
        let mut name = [0u16; 260];
        let len =
            unsafe { K32GetModuleBaseNameW(process, module, name.as_mut_ptr(), name.len() as u32) };
        if len == 0 {
            return Err("Could not identify an existing module".into());
        }
        if String::from_utf16_lossy(&name[..len as usize])
            .eq_ignore_ascii_case("phoenix_mod_host.dll")
        {
            return Ok(Some(module));
        }
    }
    Ok(None)
}

fn prepare_settings(process: *mut c_void, dll: &std::path::Path) -> Result<(), String> {
    let module = host_module(process)?.ok_or("Native host did not appear in Phoenix")?;
    let path = wide(dll.as_os_str());
    // Map just the image locally to read the export RVA; never execute its DllMain here.
    let local = unsafe { LoadLibraryExW(path.as_ptr(), null_mut(), 1) };
    if local.is_null() {
        return Err(std::io::Error::last_os_error().to_string());
    }
    let export = unsafe { GetProcAddress(local, c"phoenix_prepare_startup".as_ptr()) };
    if export.is_null() {
        unsafe {
            FreeLibrary(local);
        }
        return Err("Settings initialization export missing".into());
    }
    let address = module as usize + (export as usize - local as usize);
    unsafe {
        FreeLibrary(local);
    }
    let start = unsafe {
        std::mem::transmute::<usize, unsafe extern "system" fn(*mut c_void) -> u32>(address)
    };
    let thread = unsafe { CreateRemoteThread(process, null(), 0, start, module, 0, null_mut()) };
    if thread.is_null() {
        return Err(std::io::Error::last_os_error().to_string());
    }
    let thread = Handle(thread);
    if unsafe { WaitForSingleObject(thread.0, 120000) } != 0 {
        return Err("Native settings preparation timed out".into());
    }
    let mut result = 1;
    if unsafe { GetExitCodeThread(thread.0, &mut result) } == 0 || result != 0 {
        return Err(format!(
            "Native settings preparation failed ({result}); see runtime.log"
        ));
    }
    Ok(())
}

struct Handle(*mut c_void);
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.0);
        }
    }
}

fn wide(value: &std::ffi::OsStr) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    value.encode_wide().chain(Some(0)).collect()
}

fn restart_target_matches(actual: &std::path::Path, expected: &std::path::Path) -> bool {
    if actual == expected {
        return true;
    }
    let Some(name) = expected.file_name().and_then(|name| name.to_str()) else {
        return false;
    };
    if !matches!(name, "Discord.exe" | "DiscordPTB.exe" | "DiscordCanary.exe")
        || actual.file_name() != expected.file_name()
    {
        return false;
    }
    let (Some(actual_dir), Some(expected_dir)) = (actual.parent(), expected.parent()) else {
        return false;
    };
    let version_dir = |path: &std::path::Path| {
        path.file_name()
            .and_then(|name| name.to_str())
            .and_then(|name| name.strip_prefix("phoenix-"))
            .is_some_and(|version| {
                !version.is_empty()
                    && version
                        .bytes()
                        .all(|byte| byte.is_ascii_digit() || byte == b'.')
            })
    };
    actual_dir.parent() == expected_dir.parent()
        && version_dir(actual_dir)
        && version_dir(expected_dir)
}

fn wait_for_restart(pid: u32, expected: &std::path::Path, timeout: u32) -> Result<(), String> {
    let process = unsafe { OpenProcess(0x00101000, 0, pid) };
    if process.is_null() {
        let error = std::io::Error::last_os_error();
        if error.raw_os_error() == Some(87) {
            return Ok(());
        }
        return Err(error.to_string());
    }
    let process = Handle(process);
    if unsafe { WaitForSingleObject(process.0, 0) } == 0 {
        return Ok(());
    }
    let mut path = vec![0u16; 32768];
    let mut len = path.len() as u32;
    if unsafe { QueryFullProcessImageNameW(process.0, 0, path.as_mut_ptr(), &mut len) } == 0 {
        let error = std::io::Error::last_os_error();
        if unsafe { WaitForSingleObject(process.0, 0) } == 0 {
            return Ok(());
        }
        return Err(error.to_string());
    }
    let actual = PathBuf::from(String::from_utf16_lossy(&path[..len as usize]))
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let expected = expected.canonicalize().map_err(|e| e.to_string())?;
    if !restart_target_matches(&actual, &expected) {
        return Err("Restart process does not match the configured Phoenix executable.".into());
    }
    match unsafe { WaitForSingleObject(process.0, timeout) } {
        0 => Ok(()),
        258 => Err("Phoenix is still running; close it before restarting.".into()),
        _ => Err(std::io::Error::last_os_error().to_string()),
    }
}

struct ManagedLaunchLock(Handle);
impl ManagedLaunchLock {
    fn acquire(name: &str, timeout: u32) -> Result<Self, String> {
        let name = wide(std::ffi::OsStr::new(name));
        let handle = unsafe { CreateMutexW(null(), 0, name.as_ptr()) };
        if handle.is_null() {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let handle = Handle(handle);
        match unsafe { WaitForSingleObject(handle.0, timeout) } {
            0 | 0x80 => Ok(Self(handle)),
            _ => Err("Another managed Phoenix startup is still in progress.".into()),
        }
    }
}
impl Drop for ManagedLaunchLock {
    fn drop(&mut self) {
        unsafe {
            ReleaseMutex(self.0.0);
        }
    }
}

fn run() -> Result<(), String> {
    let mut args: Vec<_> = std::env::args().collect();
    if args.get(1).is_some_and(|arg| arg == "--update-installed") {
        if args.len() != 3 {
            return Err("Update requires the previous Phoenix PID.".into());
        }
        let pid = args[2].parse::<u32>().map_err(|_| "Invalid update PID")?;
        let config = managed_config()?;
        bootstrap_log(&format!("update handoff accepted for client_pid={pid}"));
        wait_for_restart(pid, &target_executable(Some(&config))?, 30000)?;
        let bootstrap = std::env::current_exe().map_err(|e| e.to_string())?;
        let home = bootstrap
            .parent()
            .and_then(|path| path.parent())
            .ok_or("Missing update home")?;
        let helper = PathBuf::from(
            config["installerPath"]
                .as_str()
                .ok_or("Missing installed update helper")?,
        )
        .canonicalize()
        .map_err(|e| e.to_string())?;
        if !helper.starts_with(
            home.join("installers")
                .canonicalize()
                .map_err(|e| e.to_string())?,
        ) || helper.file_name().and_then(|name| name.to_str()) != Some("VencordInstallerCli.exe")
        {
            return Err(
                "Refusing an update helper outside the managed installer directory.".into(),
            );
        }
        let status = std::process::Command::new(helper)
            .env_remove("VENCORD_DEV_INSTALL")
            .env_remove("VENCORD_USER_DATA_DIR")
            .arg("--location")
            .arg(
                target_executable(Some(&config))?
                    .parent()
                    .ok_or("Missing native version directory")?,
            )
            .arg("--repair")
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Phoenix update repair failed; see updater.log.".into());
        }
        bootstrap_log("update repair completed; starting managed Phoenix");
        let status = std::process::Command::new(bootstrap)
            .arg("--installed")
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Updated Phoenix failed its managed startup; see bootstrap.log.".into());
        }
        bootstrap_log("update handoff completed after managed startup acknowledgement");
        return Ok(());
    }
    if args.get(1).is_some_and(|arg| arg == "--restart-installed") {
        if args.len() != 3 {
            return Err("Restart requires the previous Phoenix PID.".into());
        }
        let pid = args[2].parse::<u32>().map_err(|_| "Invalid restart PID")?;
        let config = managed_config()?;
        wait_for_restart(pid, &target_executable(Some(&config))?, 30000)?;
        args = vec![args[0].clone(), "--installed".into()];
    }
    if args.get(1).is_some_and(|arg| arg == "--inspect-installed") {
        let config = managed_config()?;
        println!(
            "managed Phoenix startup decision: {:?}",
            managed_supported(&config)?
        );
        return Ok(());
    }
    let inactive = args.iter().any(|arg| arg.contains("--start-inactive"));
    let installed = args.get(1).is_some_and(|arg| arg == "--installed");
    let _launch_lock = if installed {
        Some(ManagedLaunchLock::acquire(
            &format!(
                "Local\\VencordPhoenixManagedLaunch-{}",
                managed_config()?["channel"].as_str().unwrap_or("stable")
            ),
            30000,
        )?)
    } else {
        None
    };
    if installed {
        bootstrap_log("managed launch requested");
        unsafe {
            let window = GetConsoleWindow();
            if !window.is_null() {
                ShowWindow(window, 0);
            }
        }
        let config = managed_config()?;
        match managed_supported(&config)? {
            compatibility::Decision::Official => {
                bootstrap_log("native mod inactive; using official launcher");
                if args.iter().any(|arg| arg == "--require-native") {
                    return Err("Phoenix was not selected or its installed executable is missing. Unlock Phoenix did not complete; see bootstrap.log and the channel launcher settings.".into());
                }
                return official_launch(&config);
            }
            compatibility::Decision::Relaunch => {
                drop(_launch_lock);
                std::process::Command::new(std::env::current_exe().map_err(|e| e.to_string())?)
                    .arg("--installed")
                    .spawn()
                    .map_err(|e| e.to_string())?;
                return Ok(());
            }
            compatibility::Decision::Load => {}
        }
        bootstrap_log("supported Phoenix build selected; preparing native settings");
        args = vec![args[0].clone(), "--launch".into()];
    }
    if args.len() == 1 {
        args.push("--launch".into());
    }
    let launching = args.len() == 2 && args[1] == "--launch";
    if !launching && (args.len() != 3 || !["--check", "--load"].contains(&args[1].as_str())) {
        return Err("Usage: phoenix_mod_loader --launch | (--check|--load) <Phoenix PID>".into());
    }
    let config = if installed {
        Some(managed_config()?)
    } else {
        None
    };
    let expected = target_executable(config.as_ref())?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let mut launched = if launching {
        match launch(&expected, inactive) {
            Ok(client) => Some(client),
            Err(error) if installed && error.contains("already running") => {
                bootstrap_log(
                    "managed client already running; skipped duplicate launch without an unpatched fallback",
                );
                return Ok(());
            }
            Err(error) => return Err(error),
        }
    } else {
        None
    };
    let pid = match &launched {
        Some(client) => client.pid,
        None => args[2].parse::<u32>().map_err(|_| "Invalid PID")?,
    };
    let process =
        unsafe { OpenProcess(if args[1] == "--check" { 0x1000 } else { 0x043a }, 0, pid) };
    if process.is_null() {
        return Err(std::io::Error::last_os_error().to_string());
    }
    let process = Handle(process);
    let mut path = vec![0u16; 32768];
    let mut len = path.len() as u32;
    if unsafe { QueryFullProcessImageNameW(process.0, 0, path.as_mut_ptr(), &mut len) } == 0 {
        let error = std::io::Error::last_os_error();
        if unsafe { WaitForSingleObject(process.0, 0) } == 0 {
            return Ok(());
        }
        return Err(error.to_string());
    }
    let actual = PathBuf::from(String::from_utf16_lossy(&path[..len as usize]))
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if actual != expected {
        return Err("Refusing target: not the inspected Phoenix executable".into());
    }
    let dll = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name("phoenix_mod_host.dll");
    if !dll.is_file() {
        return Err(
            "Phoenix native files are missing. Reinstall or repair Vencord for Phoenix.".into(),
        );
    }
    println!("Verified Phoenix PID={pid}, host={}", dll.display());
    if args[1] == "--check" {
        return Ok(());
    }
    if !launching && host_module(process.0)?.is_some() {
        return Err("The native proof host is already loaded. Restart Phoenix before loading another build.".into());
    }
    let dll_path = dll.clone();
    let dll = wide(dll.as_os_str());
    let size = dll.len() * 2;
    let memory = unsafe { VirtualAllocEx(process.0, null_mut(), size, 0x3000, 0x04) };
    if memory.is_null() {
        return Err(std::io::Error::last_os_error().to_string());
    }
    let mut written = 0;
    let wrote =
        unsafe { WriteProcessMemory(process.0, memory, dll.as_ptr().cast(), size, &mut written) };
    if wrote == 0 || written != size {
        unsafe {
            VirtualFreeEx(process.0, memory, 0, 0x8000);
        }
        return Err("Could not pass host DLL path to Phoenix".into());
    }
    let kernel = wide(std::ffi::OsStr::new("kernel32.dll"));
    let load =
        unsafe { GetProcAddress(GetModuleHandleW(kernel.as_ptr()), c"LoadLibraryW".as_ptr()) };
    if load.is_null() {
        unsafe {
            VirtualFreeEx(process.0, memory, 0, 0x8000);
        }
        return Err("LoadLibraryW missing".into());
    }
    let start = unsafe {
        std::mem::transmute::<*mut c_void, unsafe extern "system" fn(*mut c_void) -> u32>(load)
    };
    let thread = unsafe { CreateRemoteThread(process.0, null(), 0, start, memory, 0, null_mut()) };
    if thread.is_null() {
        unsafe {
            VirtualFreeEx(process.0, memory, 0, 0x8000);
        }
        return Err(std::io::Error::last_os_error().to_string());
    }
    let thread = Handle(thread);
    if unsafe { WaitForSingleObject(thread.0, 10000) } != 0 {
        return Err("Load timed out; retaining the path buffer because the thread may still use it. Inspect runtime.log before retrying.".into());
    }
    let mut result = 0;
    let read_result = unsafe { GetExitCodeThread(thread.0, &mut result) };
    unsafe {
        VirtualFreeEx(process.0, memory, 0, 0x8000);
    }
    if read_result == 0 || result == 0 {
        return Err("Host DLL load failed; check runtime.log".into());
    }
    if let Some(client) = &mut launched {
        println!("Preparing native settings before Phoenix's main thread starts...");
        prepare_settings(process.0, &dll_path)?;
        bootstrap_log(&format!(
            "client_pid={pid}: native plugin startup completed before client main-thread resume"
        ));
        if unsafe { ResumeThread(client.thread.0) } == u32::MAX {
            return Err(std::io::Error::last_os_error().to_string());
        }
        client.resumed = true;
        bootstrap_log(&format!(
            "client_pid={pid}: client main thread resumed after native startup"
        ));
        println!("Phoenix launched with native Vencord settings. PID={pid}");
        return Ok(());
    }
    println!(
        "Host DLL load returned. Verify both DLLs in Phoenix and runtime.log for plugin startup."
    );
    Ok(())
}

fn main() {
    let result = run();
    if matches!(
        std::env::args().nth(1).as_deref(),
        Some("--installed" | "--restart-installed")
    ) {
        bootstrap_log(&format!("launch result: {result:?}"));
    }
    if let Err(error) = result {
        eprintln!("{error}");
        if std::env::args().len() == 1 {
            eprintln!("Press Enter to close.");
            let _ = std::io::stdin().read_line(&mut String::new());
        }
        std::process::exit(1);
    }
}

#[cfg(test)]
mod managed_tests {
    use super::*;
    use sha2::{Digest, Sha256};
    #[test]
    fn managed_launch_waits_for_the_first_startup_and_releases_the_lock() {
        let name = format!("Local\\VencordPhoenixTest-{}", std::process::id());
        let held = ManagedLaunchLock::acquire(&name, 100).unwrap();
        let other = name.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        let competing = std::thread::spawn(move || {
            tx.send(ManagedLaunchLock::acquire(&other, 50).is_err())
                .unwrap();
        });
        assert!(rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap());
        competing.join().unwrap();
        drop(held);
        std::thread::spawn(move || ManagedLaunchLock::acquire(&name, 100).is_ok())
            .join()
            .unwrap()
            .then_some(())
            .expect("launch lock must be released");
    }
    fn fixture(label: &str) -> (PathBuf, serde_json::Value) {
        let root =
            std::env::temp_dir().join(format!("vencord-managed-{}-{label}", std::process::id()));
        std::fs::create_dir_all(root.join("phoenix-2.0.101321")).unwrap();
        std::fs::create_dir_all(root.join("install-state")).unwrap();
        std::fs::write(
            root.join("launcher_settings.toml"),
            "distribution = \"phoenix\"\n",
        )
        .unwrap();
        std::fs::write(
            root.join("install-state/phoenix.toml"),
            "next = \"2.0.101321\"\n",
        )
        .unwrap();
        std::fs::write(
            root.join("phoenix-2.0.101321/Discord.exe"),
            b"supported test executable",
        )
        .unwrap();
        let hash: String = Sha256::digest(b"supported test executable")
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        let config =
            serde_json::json!({"discordRoot":root,"version":"2.0.101321","exeSha256":hash});
        (root, config)
    }
    #[test]
    fn restart_wait_is_bounded_and_does_not_stop_a_running_client() {
        use std::os::windows::process::CommandExt;
        let exe = PathBuf::from(std::env::var_os("SystemRoot").unwrap())
            .join("System32/WindowsPowerShell/v1.0/powershell.exe");
        let mut child = std::process::Command::new(&exe)
            .args(["-NoProfile", "-Command", "Start-Sleep -Seconds 10"])
            .creation_flags(0x08000000)
            .spawn()
            .unwrap();
        let result = wait_for_restart(child.id(), &exe, 100);
        let still_running = child.try_wait().unwrap().is_none();
        let rejected = wait_for_restart(child.id(), &std::env::current_exe().unwrap(), 100);
        let _ = child.kill();
        let _ = child.wait();
        assert!(result.unwrap_err().contains("still running"));
        assert!(still_running);
        assert!(rejected.unwrap_err().contains("does not match"));
    }

    #[test]
    fn restart_accepts_staged_version_only_within_the_same_channel_root() {
        let old = PathBuf::from(r"C:\DiscordCanary\phoenix-2.0.101590\DiscordCanary.exe");
        let next = PathBuf::from(r"C:\DiscordCanary\phoenix-2.0.101591\DiscordCanary.exe");
        assert!(restart_target_matches(&old, &next));
        assert!(!restart_target_matches(
            &PathBuf::from(r"C:\DiscordPTB\phoenix-2.0.101590\DiscordCanary.exe"),
            &next
        ));
        assert!(!restart_target_matches(
            &PathBuf::from(r"C:\DiscordCanarypp-1.0.0\DiscordCanary.exe"),
            &next
        ));
        assert!(!restart_target_matches(
            &PathBuf::from(r"C:\DiscordCanary\phoenix-2.0.101590\DiscordPTB.exe"),
            &next
        ));
    }

    #[test]
    fn matching_native_build_is_selected() {
        let (_, config) = fixture("native");
        assert_eq!(
            managed_supported(&config).unwrap(),
            compatibility::Decision::Load
        );
    }
    #[test]
    fn changed_executable_disables_native_mod() {
        let (root, config) = fixture("changed");
        std::fs::write(root.join("phoenix-2.0.101321/Discord.exe"), b"updated").unwrap();
        assert_eq!(
            managed_supported(&config).unwrap(),
            compatibility::Decision::Official
        );
    }
    #[test]
    fn new_version_disables_native_mod() {
        let (root, config) = fixture("version");
        std::fs::write(
            root.join("install-state/phoenix.toml"),
            "next = \"2.0.999999\"\n",
        )
        .unwrap();
        assert_eq!(
            managed_supported(&config).unwrap(),
            compatibility::Decision::Official
        );
    }
    #[test]
    fn switch_back_keeps_classic_distribution() {
        let (root, config) = fixture("classic");
        std::fs::write(
            root.join("launcher_settings.toml"),
            "distribution = \"app\"\n",
        )
        .unwrap();
        assert_eq!(
            managed_supported(&config).unwrap(),
            compatibility::Decision::Official
        );
    }
}
