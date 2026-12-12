// Vencord, a Discord client mod
// Copyright (c) 2026 Vencord contributors
// SPDX-License-Identifier: GPL-3.0-or-later
use super::{backup, dialogs, preferences, settings};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::{
    io::{Read, Write},
    sync::{
        Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
const LIMIT: u64 = backup::MAX_BYTES;
static DEVICE: Mutex<()> = Mutex::new(());
static BUSY: Mutex<()> = Mutex::new(());
static STARTED: AtomicBool = AtomicBool::new(false);
static LAST_CHANGE: AtomicU64 = AtomicU64::new(0);
pub static AUTH_PENDING: AtomicBool = AtomicBool::new(false);
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn device() -> Value {
    std::fs::read(settings::home().join("cloud-device.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .filter(|value: &Value| value.is_object())
        .unwrap_or_else(|| json!({"direction":"both","dirty":0,"clean":0,"version":0}))
}
fn save_device(data: &Value) -> Result<(), String> {
    preferences::replace(
        &settings::home().join("cloud-device.json"),
        &serde_json::to_vec_pretty(data).map_err(|e| e.to_string())?,
    )
}
pub fn mark_dirty() {
    let result = (|| {
        let _lock = DEVICE.lock().map_err(|_| "Cloud device lock poisoned")?;
        let mut d = device();
        d["dirty"] = json!(d["dirty"].as_u64().unwrap_or(0) + 1);
        save_device(&d)
    })();
    if result.is_err() {
        super::log("Cloud: could not mark local settings dirty");
    }
    LAST_CHANGE.store(now(), Ordering::Release);
}
pub fn generation() -> u64 {
    device()["dirty"].as_u64().unwrap_or(0)
}
pub fn rule() -> String {
    device()["direction"].as_str().unwrap_or("both").into()
}
pub fn set_rule(rule: &str) -> Result<(), String> {
    if !matches!(rule, "both" | "push" | "pull" | "manual") {
        return Err("Invalid cloud sync direction".into());
    }
    let _lock = DEVICE.lock().map_err(|_| "Cloud lock poisoned")?;
    let mut d = device();
    d["direction"] = json!(rule);
    save_device(&d)
}
fn direction(rule: &str, dirty: bool) -> Option<&'static str> {
    match rule {
        "both" if dirty => Some("push"),
        "both" | "pull" => Some("pull"),
        "push" if dirty => Some("push"),
        _ => None,
    }
}
fn unpack(bytes: &[u8]) -> Result<Value, String> {
    let mut data = Vec::new();
    flate2::read::DeflateDecoder::new(bytes)
        .take(LIMIT + 1)
        .read_to_end(&mut data)
        .map_err(|_| "Invalid compressed cloud settings")?;
    if data.len() as u64 > LIMIT {
        return Err("Cloud settings exceed 2 MiB.".into());
    }
    serde_json::from_slice(&data).map_err(|_| "Invalid cloud settings JSON".into())
}
fn pack(value: &Value) -> Result<Vec<u8>, String> {
    let bytes = serde_json::to_vec(value).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > LIMIT {
        return Err("Cloud settings exceed 2 MiB.".into());
    }
    let mut writer = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
    writer.write_all(&bytes).map_err(|e| e.to_string())?;
    writer.finish().map_err(|e| e.to_string())
}
fn merge(mut remote: Value, local: Value) -> Result<Value, String> {
    backup::decode(remote.clone())?;
    if !remote["settings"].is_object() || !remote["quickCss"].is_string() {
        return Err("Cloud backup is not in the classic Vencord export format. Download or export it before replacing it.".into());
    }
    remote["settings"]["phoenix"] = backup::encode(local)["settings"]["phoenix"].clone();
    Ok(remote)
}
fn base_url(text: &str) -> Result<url::Url, String> {
    let mut url = url::Url::parse(text.trim()).map_err(|_| "Invalid backend URL")?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if (url.scheme() != "https" && !(url.scheme() == "http" && local))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.host_str().is_none()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Use an HTTPS backend URL, or HTTP for a local self-hosted backend.".into());
    }
    url.set_path("/");
    Ok(url)
}
fn backend() -> Result<url::Url, String> {
    base_url(
        settings::config()["cloud"]["url"]
            .as_str()
            .unwrap_or("https://api.vencord.dev/"),
    )
}
fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(30)))
        .max_redirects(0)
        .http_status_as_error(false)
        .build()
        .into()
}
fn account() -> Option<String> {
    let file = std::path::PathBuf::from(std::env::var_os("LOCALAPPDATA")?)
        .join("discord/phoenix/device_prefs.json");
    let value: Value = serde_json::from_slice(&std::fs::read(file).ok()?).ok()?;
    let id = value["desktop.main_account"].as_str()?;
    if !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()) {
        Some(id.into())
    } else {
        None
    }
}
fn credential_key(origin: &str, id: &str) -> String {
    format!("{origin}:{id}")
}
fn credential_record<'a>(data: &'a Value, origin: &str, id: &str) -> Option<&'a str> {
    data["credentials"]
        .get(credential_key(origin, id))
        .and_then(Value::as_str)
        .or_else(|| {
            if data["origin"] == origin && data["userId"] == id {
                data["credential"].as_str()
            } else {
                None
            }
        })
}
fn forget_credential(data: &mut Value, origin: &str, id: &str) {
    if let Some(entries) = data["credentials"].as_object_mut() {
        entries.remove(&credential_key(origin, id));
    }
    if data["origin"] == origin && data["userId"] == id {
        data.as_object_mut().unwrap().remove("credential");
    }
}
fn authorization(base: &url::Url) -> Result<(String, String), String> {
    let d = device();
    let id = account().ok_or("Sign in to Phoenix before using cloud sync.")?;
    let encrypted = STANDARD
        .decode(
            credential_record(&d, &base.origin().ascii_serialization(), &id)
                .ok_or("Authorize cloud integrations for the account currently open in Phoenix.")?,
        )
        .map_err(|_| "Reauthorize cloud integrations")?;
    let secret = String::from_utf8(dialogs::protect(&encrypted, true)?)
        .map_err(|_| "Invalid saved authorization")?;
    Ok((STANDARD.encode(format!("{secret}:{id}")), id))
}
pub fn authenticated() -> bool {
    if !settings::flag("cloud", "enabled") {
        return false;
    }
    backend()
        .ok()
        .is_some_and(|base| authorization(&base).is_ok())
        && settings::flag("cloud", "enabled")
}
pub fn connected_user() -> String {
    account().unwrap_or_else(|| "Not connected".into())
}
pub fn set_backend(text: &str) -> Result<String, String> {
    let base = base_url(text)?;
    settings::change("cloud", "enabled", json!(false))?;
    settings::change("cloud", "url", json!(base.as_str()))?;
    AUTH_PENDING.store(false, Ordering::Release);
    Ok("Backend changed. Authorize cloud integrations for this backend.".into())
}
pub fn begin_authorize(force: bool) -> Result<String, String> {
    let base = backend()?;
    if !force && authorization(&base).is_ok() {
        settings::change("cloud", "enabled", json!(true))?;
        return Ok("Cloud integrations enabled.".into());
    }
    if force {
        settings::change("cloud", "enabled", json!(false))?;
        let _lock = DEVICE.lock().map_err(|_| "Cloud lock poisoned")?;
        let mut data = device();
        let id = account().ok_or("Sign in to Phoenix first")?;
        forget_credential(&mut data, &base.origin().ascii_serialization(), &id);
        save_device(&data)?;
    }
    let _id = account().ok_or("Sign in to Phoenix before authorizing cloud integrations.")?;
    let mut response = agent()
        .get(base.join("v1/oauth/settings").unwrap().as_str())
        .call()
        .map_err(|_| "Could not retrieve OAuth configuration")?;
    if response.status() != 200 {
        return Err(format!(
            "OAuth configuration failed (HTTP {}).",
            response.status()
        ));
    }
    let data: Value = serde_json::from_slice(
        &response
            .body_mut()
            .with_config()
            .limit(65536)
            .read_to_vec()
            .map_err(|_| "Invalid OAuth response")?,
    )
    .map_err(|_| "Invalid OAuth configuration")?;
    let client = data["clientId"]
        .as_str()
        .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
        .ok_or("Invalid OAuth client ID")?;
    let redirect = url::Url::parse(
        data["redirectUri"]
            .as_str()
            .ok_or("Missing OAuth redirect URI")?,
    )
    .map_err(|_| "Invalid OAuth redirect URI")?;
    if redirect.origin() != base.origin() {
        return Err("OAuth redirect must belong to the configured backend.".into());
    }
    let mut oauth = url::Url::parse("https://discord.com/oauth2/authorize").unwrap();
    oauth
        .query_pairs_mut()
        .append_pair("client_id", client)
        .append_pair("redirect_uri", redirect.as_str())
        .append_pair("response_type", "code")
        .append_pair("scope", "identify");
    phoenix_runtime_desktop::vencord_bridge::open_url(oauth.as_str()).map_err(|e| e.to_string())?;
    AUTH_PENDING.store(true, Ordering::Release);
    Ok("Authorize in your browser, then select Complete Authorization and enter the cloud secret returned by the backend. Your Discord password or token is never needed.".into())
}
pub fn complete_authorize() -> Result<String, String> {
    let base = backend()?;
    let expected = account().ok_or("Sign in to Phoenix first")?;
    let Some((id, mut secret)) = dialogs::credentials(&expected)? else {
        return Ok("Cloud authorization cancelled.".into());
    };
    if id != expected {
        return Err("Use the Discord ID of the account currently open in Phoenix.".into());
    }
    if secret.starts_with('{') {
        let value: Value = serde_json::from_str(&secret).map_err(|_| "Invalid backend response")?;
        secret = value["secret"]
            .as_str()
            .ok_or("Missing cloud secret")?
            .to_owned();
    }
    if secret.is_empty() || secret.len() > 512 || secret.contains(['\r', '\n', ':']) {
        return Err("Invalid cloud secret".into());
    }
    let auth = STANDARD.encode(format!("{secret}:{id}"));
    let response = agent()
        .head(base.join("v1/settings").unwrap().as_str())
        .header("Authorization", &auth)
        .call()
        .map_err(|_| "Could not validate cloud authorization")?;
    if !matches!(response.status().as_u16(), 204 | 404) {
        return Err(format!(
            "Cloud authorization rejected (HTTP {}).",
            response.status()
        ));
    }
    if account().as_deref() != Some(expected.as_str()) || backend()?.origin() != base.origin() {
        return Err("Cloud account or backend changed; retry authorization.".into());
    }
    let encrypted = dialogs::protect(secret.as_bytes(), false)?;
    {
        let _lock = DEVICE.lock().map_err(|_| "Cloud lock poisoned")?;
        let mut d = device();
        d["origin"] = json!(base.origin().ascii_serialization());
        d["userId"] = json!(id);
        let key = credential_key(&base.origin().ascii_serialization(), &id);
        d["credentials"][&key] = json!(STANDARD.encode(encrypted));
        d.as_object_mut().unwrap().remove("credential");
        d["versions"][key] = json!(0);
        d["version"] = json!(0);
        save_device(&d)?;
    }
    settings::change("cloud", "enabled", json!(true))?;
    AUTH_PENDING.store(false, Ordering::Release);
    Ok("Cloud integrations enabled.".into())
}
fn finish_sync(version: u64, generation: u64, key: &str) -> Result<(), String> {
    let _lock = DEVICE.lock().map_err(|_| "Cloud lock poisoned")?;
    let mut d = device();
    d["version"] = json!(version);
    d["versions"][key] = json!(version);
    if d["dirty"].as_u64().unwrap_or(0) == generation {
        d["clean"] = json!(generation);
    }
    save_device(&d)
}
fn fetch(base: &url::Url, auth: &str, etag: Option<u64>) -> Result<(u16, u64, Value), String> {
    let client = agent();
    let mut request = client
        .get(base.join("v1/settings").unwrap().as_str())
        .header("Authorization", auth)
        .header("Accept", "application/octet-stream");
    if let Some(version) = etag {
        request = request.header("If-None-Match", version.to_string());
    }
    let mut response = request
        .call()
        .map_err(|_| "Could not synchronize settings from cloud")?;
    let status = response.status().as_u16();
    if matches!(status, 304 | 404) {
        return Ok((status, 0, json!({"settings":{},"quickCss":""})));
    }
    if status != 200 {
        return Err(format!("Cloud settings request failed (HTTP {status})."));
    }
    let written = response
        .headers()
        .get("etag")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim_matches('"').parse::<u64>().ok())
        .ok_or("Missing cloud timestamp")?;
    let remote = unpack(
        &response
            .body_mut()
            .with_config()
            .limit(LIMIT)
            .read_to_vec()
            .map_err(|_| "Could not read cloud settings")?,
    )?;
    Ok((status, written, remote))
}
fn upload(base: &url::Url, auth: &str, payload: &[u8]) -> Result<u64, String> {
    let mut response = agent()
        .put(base.join("v1/settings").unwrap().as_str())
        .header("Authorization", auth)
        .header("Content-Type", "application/octet-stream")
        .send(payload)
        .map_err(|_| "Could not synchronize settings to cloud")?;
    if !response.status().is_success() {
        return Err(format!("Cloud upload failed (HTTP {}).", response.status()));
    }
    let value: Value = serde_json::from_slice(
        &response
            .body_mut()
            .with_config()
            .limit(65536)
            .read_to_vec()
            .map_err(|_| "Invalid cloud upload response")?,
    )
    .map_err(|_| "Invalid cloud upload response")?;
    value["written"]
        .as_u64()
        .ok_or("Missing cloud timestamp".into())
}
pub fn sync(push: bool, force: bool) -> Result<String, String> {
    let _lock = BUSY
        .try_lock()
        .map_err(|_| "Cloud sync is already running.")?;
    if !authenticated() || !settings::flag("cloud", "settingsSync") {
        return Err("Enable Cloud Integrations and Settings Sync first.".into());
    }
    let base = backend()?;
    let (auth, _id) = authorization(&base)?;
    let before = device();
    let generation = before["dirty"].as_u64().unwrap_or(0);
    let key = credential_key(&base.origin().ascii_serialization(), &_id);
    let version = before["versions"][&key].as_u64().unwrap_or(0);
    let (status, written, remote) = fetch(
        &base,
        &auth,
        if !push && !force { Some(version) } else { None },
    )?;
    if status == 304 {
        return Ok("Your settings are up to date.".into());
    }
    if status == 404 && !push {
        return Ok("There are no settings in the cloud.".into());
    }
    if account().as_deref() != Some(_id.as_str())
        || backend()?.origin() != base.origin()
        || !settings::flag("cloud", "enabled")
    {
        return Err("Cloud connection changed during the request. Please retry.".into());
    }
    if push {
        let local = settings::config();
        let payload = pack(&merge(remote, local)?)?;
        let written = upload(&base, &auth, &payload)?;
        if account().as_deref() != Some(_id.as_str()) || backend()?.origin() != base.origin() {
            return Err("Cloud connection changed during the upload. Please retry.".into());
        }
        finish_sync(written, generation, &key)?;
        Ok("Synchronized settings to the cloud!".into())
    } else {
        if !force && (written < version || device()["dirty"].as_u64().unwrap_or(0) != generation) {
            return Ok(
                "Your local settings changed during the check; cloud settings were not applied."
                    .into(),
            );
        }
        let native = backup::decode(remote)?;
        let generation =
            settings::restore_cloud(native, if force { None } else { Some(generation) })?;
        finish_sync(written, generation, &key)?;
        Ok("Settings downloaded. Restart Phoenix to apply plugin changes.".into())
    }
}
pub fn delete(account: bool) -> Result<String, String> {
    let _lock = BUSY
        .try_lock()
        .map_err(|_| "Cloud sync is already running")?;
    if !authenticated() {
        return Err("Authorize Cloud Integrations first.".into());
    }
    let base = backend()?;
    let (auth, id) = authorization(&base)?;
    let response = agent()
        .delete(
            base.join(if account { "v1/" } else { "v1/settings" })
                .unwrap()
                .as_str(),
        )
        .header("Authorization", &auth)
        .call()
        .map_err(|_| "Could not delete cloud data")?;
    if !response.status().is_success() {
        return Err(format!(
            "Cloud deletion failed (HTTP {}).",
            response.status()
        ));
    }
    if account {
        settings::change("cloud", "enabled", json!(false))?;
        let _lock = DEVICE.lock().map_err(|_| "Cloud lock poisoned")?;
        let mut d = device();
        forget_credential(&mut d, &base.origin().ascii_serialization(), &id);
        save_device(&d)?;
    }
    Ok(if account {
        "Your Cloud account was deleted."
    } else {
        "Settings deleted from the cloud."
    }
    .into())
}
pub fn start() {
    if STARTED.swap(true, Ordering::AcqRel) {
        return;
    }
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(10));
        let mut last_connection = None;
        loop {
            let connection = if authenticated() && settings::flag("cloud", "settingsSync") {
                backend()
                    .ok()
                    .zip(account())
                    .map(|(base, id)| credential_key(&base.origin().ascii_serialization(), &id))
            } else {
                None
            };
            let startup = connection.is_some() && connection != last_connection;
            last_connection = connection.clone();
            if connection.is_some() {
                let d = device();
                let dirty = d["dirty"] != d["clean"];
                if startup
                    || now().saturating_sub(LAST_CHANGE.load(Ordering::Acquire)) >= 60000 && dirty
                {
                    if let Some(action) =
                        direction(d["direction"].as_str().unwrap_or("both"), dirty)
                    {
                        if let Err(error) = sync(action == "push", false) {
                            super::log(&format!("Cloud sync: {error}"));
                        }
                    }
                    LAST_CHANGE.store(now(), Ordering::Release);
                }
            }
            std::thread::sleep(Duration::from_secs(2));
        }
    });
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cloud_authorizations_remain_separate_for_each_account_and_backend() {
        let data = json!({"credentials":{"https://api.vencord.dev:123":"first-protected-key","https://api.vencord.dev:456":"second-protected-key"}});
        assert_eq!(
            credential_record(&data, "https://api.vencord.dev", "123"),
            Some("first-protected-key")
        );
        assert_eq!(
            credential_record(&data, "https://api.vencord.dev", "456"),
            Some("second-protected-key")
        );
        assert!(credential_record(&data, "https://other.example", "123").is_none());
        assert!(credential_record(&data, "https://api.vencord.dev", "789").is_none());
    }
    #[test]
    fn backend_redirects_do_not_forward_authorization() {
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = url::Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut header = [0u8; 4096];
            stream.read(&mut header).unwrap();
            stream.write_all(b"HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/steal\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
        });
        assert!(
            fetch(&base, "fixture authorization", None)
                .unwrap_err()
                .contains("HTTP 302")
        );
        server.join().unwrap();
    }
    #[test]
    fn oversized_compressed_settings_are_rejected_before_import() {
        let mut encoder =
            flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::fast());
        encoder.write_all(&vec![b' '; LIMIT as usize + 1]).unwrap();
        let bytes = encoder.finish().unwrap();
        assert!(unpack(&bytes).unwrap_err().contains("exceed"));
    }
    #[test]
    fn owned_backend_exercises_auth_headers_etags_and_compressed_uploads() {
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = url::Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
        listener.set_nonblocking(true).unwrap();
        let server = std::thread::spawn(move || {
            for index in 0..2 {
                let until = std::time::Instant::now() + Duration::from_secs(5);
                let mut stream = loop {
                    match listener.accept() {
                        Ok((s, _)) => break s,
                        Err(e)
                            if e.kind() == std::io::ErrorKind::WouldBlock
                                && std::time::Instant::now() < until =>
                        {
                            std::thread::sleep(Duration::from_millis(10))
                        }
                        Err(e) => panic!("fixture accept: {e}"),
                    }
                };
                stream
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut bytes = Vec::new();
                let mut chunk = [0u8; 4096];
                let header_end = loop {
                    let n = stream.read(&mut chunk).unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&chunk[..n]);
                    if let Some(at) = bytes.windows(4).position(|s| s == b"\r\n\r\n") {
                        break at + 4;
                    }
                };
                let header = String::from_utf8_lossy(&bytes[..header_end]).to_lowercase();
                assert!(header.contains("authorization: c2vjcmv0ojeymw=="));
                if index == 0 {
                    assert!(header.starts_with("get /v1/settings "));
                    assert!(header.contains("if-none-match: 7"));
                    let body = pack(&json!({"settings":{"other":42},"quickCss":"kept"})).unwrap();
                    write!(stream,"HTTP/1.1 200 OK\r\nETag: 42\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();
                    stream.write_all(&body).unwrap();
                } else {
                    assert!(header.starts_with("put /v1/settings "));
                    assert!(header.contains("content-type: application/octet-stream"));
                    let size = header
                        .lines()
                        .find_map(|l| l.strip_prefix("content-length: "))
                        .unwrap()
                        .trim()
                        .parse::<usize>()
                        .unwrap();
                    while bytes.len() - header_end < size {
                        let n = stream.read(&mut chunk).unwrap();
                        assert!(n > 0);
                        bytes.extend_from_slice(&chunk[..n]);
                    }
                    let body = unpack(&bytes[header_end..header_end + size]).unwrap();
                    assert_eq!(
                        body["settings"]["phoenix"]["plugins"]["PhoenixSwitcher"]["enabled"],
                        false
                    );
                    assert_eq!(body["quickCss"], "kept");
                    let body = b"{\"written\":43}";
                    write!(
                        stream,
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    )
                    .unwrap();
                    stream.write_all(body).unwrap();
                }
            }
        });
        let (status, version, data) = fetch(&base, "c2VjcmV0OjEyMw==", Some(7)).unwrap();
        assert_eq!((status, version), (200, 42));
        let merged = merge(
            data,
            json!({"plugins":{"PhoenixSwitcher":{"enabled":false}}}),
        )
        .unwrap();
        assert_eq!(
            upload(&base, "c2VjcmV0OjEyMw==", &pack(&merged).unwrap()).unwrap(),
            43
        );
        server.join().unwrap();
    }
    #[test]
    fn authorization_is_protected_on_this_device_and_backend_urls_reject_credentials() {
        let ciphertext = dialogs::protect(b"fixture cloud secret", false).unwrap();
        assert_ne!(ciphertext, b"fixture cloud secret");
        assert_eq!(
            dialogs::protect(&ciphertext, true).unwrap(),
            b"fixture cloud secret"
        );
        for url in [
            "http://example.com/",
            "https://user:password@example.com/",
            "file:///tmp/cloud",
            "https://example.com/?secret=1",
        ] {
            assert!(base_url(url).is_err());
        }
        assert!(base_url("https://api.vencord.dev/").is_ok());
        assert!(base_url("http://127.0.0.1:8485/").is_ok());
    }
    #[test]
    fn server_raw_deflate_is_compatible_with_classic_vencord() {
        let bytes = [
            0xab, 0x56, 0x2a, 0x4e, 0x2d, 0x29, 0xc9, 0xcc, 0x4b, 0x2f, 0x56, 0xb2, 0xaa, 0xae,
            0xd5, 0x51, 0x2a, 0x2c, 0xcd, 0x4c, 0xce, 0x76, 0x2e, 0x2e, 0x56, 0xb2, 0x52, 0x52,
            0xaa, 0x05, 0x00,
        ];
        assert_eq!(
            unpack(&bytes).unwrap(),
            json!({"settings":{},"quickCss":""})
        );
    }
    #[test]
    fn native_upload_preserves_the_existing_classic_cloud_backup() {
        let remote = json!({"quickCss":"custom css","settings":{"plugins":{"Other":{"enabled":true}},"themeLinks":["theme"],"unknown":42}});
        let merged = merge(
            remote.clone(),
            json!({"plugins":{"PhoenixSwitcher":{"enabled":false}}}),
        )
        .unwrap();
        assert_eq!(merged["quickCss"], "custom css");
        assert_eq!(merged["settings"]["unknown"], 42);
        assert_eq!(merged["settings"]["plugins"], remote["settings"]["plugins"]);
        assert_eq!(
            merged["settings"]["phoenix"]["plugins"]["PhoenixSwitcher"]["enabled"],
            false
        );
    }
    #[test]
    fn automatic_sync_respects_device_direction_and_dirty_state() {
        for (rule, dirty, want) in [
            ("both", true, Some("push")),
            ("both", false, Some("pull")),
            ("push", false, None),
            ("push", true, Some("push")),
            ("pull", true, Some("pull")),
            ("manual", true, None),
        ] {
            assert_eq!(direction(rule, dirty), want);
        }
    }
}
