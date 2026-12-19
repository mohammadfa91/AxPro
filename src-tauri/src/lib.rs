mod clipboard;
mod engine_setup;
mod native_images;
mod settings;
mod single_instance;
mod window_state;

use serde::Serialize;
use std::cmp::Ordering;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, RunEvent, State};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const BROWSER_NATIVE_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "webp", "bmp", "gif", "svg", "avif",
];

const ENGINE_DECODED_EXTS: &[&str] = &[
    "tif", "tiff", "ico", "heic", "heif", "jxl", "tga",
];

#[derive(Clone, Serialize)]
pub struct ImageEntry {
    pub path: String,
    pub name: String,
    pub ext: String,
    pub size_bytes: u64,
    pub browser_native: bool,
}

#[derive(Clone, Serialize)]
pub struct FolderListing {
    pub active_file: Option<String>,
    pub folder: String,
    pub files: Vec<ImageEntry>,
}

#[derive(Clone, Serialize)]
pub struct EngineStatus {
    pub ready: bool,
    pub port: Option<u16>,
    pub error: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_url: String,
    pub release_notes: String,
    pub published_at: String,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: Option<u64>,
}

#[derive(Clone, Serialize)]
pub struct UpdateDownloadProgress {
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: Option<f64>,
    pub status: String,
    pub saved_path: Option<String>,
    pub error: Option<String>,
}

struct EngineRuntime {
    status: EngineStatus,
    child: Option<Child>,
}

#[derive(Clone)]
struct EngineState(Arc<Mutex<EngineRuntime>>);

#[derive(Clone)]
struct EngineInstallLock(Arc<AtomicBool>);

#[derive(Clone)]
struct BatchCancelState(Arc<Mutex<Arc<AtomicBool>>>);

struct DetachedTabStore {
    next_id: std::sync::atomic::AtomicU64,
    payloads: Mutex<std::collections::HashMap<String, String>>,
}

impl DetachedTabStore {
    fn new() -> Self {
        Self {
            next_id: std::sync::atomic::AtomicU64::new(1),
            payloads: Mutex::new(std::collections::HashMap::new()),
        }
    }
}

pub(crate) fn ext_lower(path: &Path) -> String {
    path.extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default()
}

pub(crate) fn is_supported_ext(ext: &str) -> bool {
    BROWSER_NATIVE_EXTS.contains(&ext) || ENGINE_DECODED_EXTS.contains(&ext)
}

fn is_browser_native(ext: &str) -> bool {
    BROWSER_NATIVE_EXTS.contains(&ext)
}

fn natural_cmp(a: &str, b: &str) -> Ordering {
    let mut ai = a.chars().peekable();
    let mut bi = b.chars().peekable();

    loop {
        match (ai.peek().copied(), bi.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(ac), Some(bc)) if ac.is_ascii_digit() && bc.is_ascii_digit() => {
                let mut anum = String::new();
                while let Some(c) = ai.peek().copied() {
                    if c.is_ascii_digit() {
                        anum.push(c);
                        ai.next();
                    } else {
                        break;
                    }
                }
                let mut bnum = String::new();
                while let Some(c) = bi.peek().copied() {
                    if c.is_ascii_digit() {
                        bnum.push(c);
                        bi.next();
                    } else {
                        break;
                    }
                }
                let atrim = anum.trim_start_matches('0');
                let btrim = bnum.trim_start_matches('0');
                match atrim.len().cmp(&btrim.len()).then_with(|| atrim.cmp(btrim)) {
                    Ordering::Equal => match anum.len().cmp(&bnum.len()) {
                        Ordering::Equal => continue,
                        non_eq => return non_eq,
                    },
                    non_eq => return non_eq,
                }
            }
            (Some(ac), Some(bc)) => {
                ai.next();
                bi.next();
                let ord = ac
                    .to_ascii_lowercase()
                    .cmp(&bc.to_ascii_lowercase())
                    .then_with(|| ac.cmp(&bc));
                if ord != Ordering::Equal {
                    return ord;
                }
            }
        }
    }
}

fn scan_directory(dir: &Path) -> Vec<ImageEntry> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };

    let mut items: Vec<ImageEntry> = entries
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| {
            let path = entry.path();
            if !path.is_file() {
                return None;
            }
            let ext = ext_lower(&path);
            if !is_supported_ext(&ext) {
                return None;
            }
            let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
            let name = path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or_default()
                .to_string();
            Some(ImageEntry {
                path: path.to_string_lossy().to_string(),
                name,
                ext: ext.clone(),
                size_bytes,
                browser_native: is_browser_native(&ext),
            })
        })
        .collect();

    items.sort_by(|a, b| natural_cmp(&a.name, &b.name));
    items
}

fn resolve_target(raw_path: &str) -> Result<FolderListing, String> {
    let target = PathBuf::from(raw_path);
    if !target.exists() {
        return Err(format!("Path does not exist: {raw_path}"));
    }
    let canonical = fs::canonicalize(&target).unwrap_or(target);
    // Strip Windows \\?\ verbatim prefix when safe for cleaner UI display & web paths.
    let clean_str = canonical.to_string_lossy().to_string();
    let normalized = PathBuf::from(clean_str.strip_prefix(r"\\?\").unwrap_or(&clean_str));

    if normalized.is_dir() {
        let files = scan_directory(&normalized);
        let active_file = files.first().map(|f| f.path.clone());
        return Ok(FolderListing {
            active_file,
            folder: normalized.to_string_lossy().to_string(),
            files,
        });
    }

    let parent = normalized
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."));
    let mut files = scan_directory(&parent);
    let target_str = normalized.to_string_lossy().to_string();

    if !files
        .iter()
        .any(|f| f.path.eq_ignore_ascii_case(&target_str))
    {
        let ext = ext_lower(&normalized);
        let size_bytes = fs::metadata(&normalized).map(|m| m.len()).unwrap_or(0);
        let name = normalized
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_string();
        files.insert(
            0,
            ImageEntry {
                path: target_str.clone(),
                name,
                ext: ext.clone(),
                size_bytes,
                browser_native: is_browser_native(&ext),
            },
        );
    }

    Ok(FolderListing {
        active_file: Some(target_str),
        folder: parent.to_string_lossy().to_string(),
        files,
    })
}

#[tauri::command]
fn get_launch_target() -> Option<FolderListing> {
    let arg = std::env::args().nth(1)?;
    if arg.starts_with('-') {
        return None;
    }
    resolve_target(&arg).ok()
}

#[tauri::command]
fn open_path(path: String) -> Result<FolderListing, String> {
    resolve_target(&path)
}

#[tauri::command]
fn pick_image_file() -> Option<String> {
    let mut all_exts: Vec<&str> = Vec::with_capacity(BROWSER_NATIVE_EXTS.len() + ENGINE_DECODED_EXTS.len());
    all_exts.extend_from_slice(BROWSER_NATIVE_EXTS);
    all_exts.extend_from_slice(ENGINE_DECODED_EXTS);

    rfd::FileDialog::new()
        .add_filter("Images", &all_exts)
        .pick_file()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn pick_image_files() -> Vec<ImageEntry> {
    let mut all_exts: Vec<&str> = Vec::with_capacity(BROWSER_NATIVE_EXTS.len() + ENGINE_DECODED_EXTS.len());
    all_exts.extend_from_slice(BROWSER_NATIVE_EXTS);
    all_exts.extend_from_slice(ENGINE_DECODED_EXTS);

    let Some(paths) = rfd::FileDialog::new()
        .add_filter("Images", &all_exts)
        .pick_files()
    else {
        return Vec::new();
    };

    paths
        .into_iter()
        .filter_map(|p| entry_from_path(&p))
        .collect()
}

fn entry_from_path(path: &Path) -> Option<ImageEntry> {
    if !path.is_file() {
        return None;
    }
    let ext = ext_lower(path);
    if !is_supported_ext(&ext) {
        return None;
    }
    let size_bytes = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_string();
    Some(ImageEntry {
        path: path.to_string_lossy().to_string(),
        name,
        ext: ext.clone(),
        size_bytes,
        browser_native: is_browser_native(&ext),
    })
}

#[tauri::command]
fn inspect_dropped_paths(paths: Vec<String>) -> Vec<ImageEntry> {
    paths
        .into_iter()
        .filter_map(|p| entry_from_path(Path::new(&p)))
        .collect()
}

#[tauri::command]
fn pick_save_file(
    default_dir: Option<String>,
    default_name: String,
    format_label: String,
    extensions: Vec<String>,
) -> Option<String> {
    let mut dialog = rfd::FileDialog::new().set_file_name(&default_name);
    if let Some(dir) = default_dir {
        let p = PathBuf::from(dir);
        if p.is_dir() {
            dialog = dialog.set_directory(p);
        }
    }
    let ext_refs: Vec<&str> = extensions.iter().map(|s| s.as_str()).collect();
    if !ext_refs.is_empty() {
        dialog = dialog.add_filter(&format_label, &ext_refs);
    }
    dialog.save_file().map(|mut p| {
        if p.extension().is_none() {
            if let Some(first_ext) = extensions.first() {
                p.set_extension(first_ext);
            }
        }
        p.to_string_lossy().to_string()
    })
}

#[tauri::command]
fn file_exists(path: String) -> bool {
    Path::new(&path).is_file()
}

#[tauri::command]
fn pick_folder() -> Option<String> {
    rfd::FileDialog::new()
        .pick_folder()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn get_engine_status(state: State<'_, EngineState>) -> EngineStatus {
    state
        .0
        .lock()
        .map(|guard| guard.status.clone())
        .unwrap_or(EngineStatus {
            ready: false,
            port: None,
            error: Some("Engine state lock poisoned".to_string()),
        })
}

fn spawn_python_engine(app: tauri::AppHandle, state: EngineState) {
    std::thread::spawn(move || {
        let (python_bin, script_path) = match engine_setup::find_engine_paths(&app) {
            Ok(paths) => paths,
            Err(reason) => {
                if let Ok(mut guard) = state.0.lock() {
                    guard.status = EngineStatus {
                        ready: false,
                        port: None,
                        error: Some(reason),
                    };
                    let _ = app.emit("axpro://engine-status", guard.status.clone());
                }
                return;
            }
        };

        fn report_engine_error(app: &tauri::AppHandle, state: &EngineState, error: String) {
            if let Ok(mut guard) = state.0.lock() {
                guard.status = EngineStatus {
                    ready: false,
                    port: None,
                    error: Some(error),
                };
                let _ = app.emit("axpro://engine-status", guard.status.clone());
            }
        }

        fn spawn_stderr_drain(
            stderr: Option<std::process::ChildStderr>,
        ) -> std::thread::JoinHandle<String> {
            std::thread::spawn(move || {
                let mut collected = String::new();
                let Some(mut err_pipe) = stderr else {
                    return collected;
                };
                let mut buf = [0u8; 1024];
                while let Ok(n) = std::io::Read::read(&mut err_pipe, &mut buf) {
                    if n == 0 {
                        break;
                    }
                    // Keep the first 4 KiB for startup error diagnostics while draining until EOF.
                    if collected.len() < 4096 {
                        collected.push_str(&String::from_utf8_lossy(&buf[..n]));
                    }
                }
                collected
            })
        }

        fn format_engine_exit_error(exit_code: Option<i32>, stderr_text: &str) -> String {
            let lower = stderr_text.to_lowercase();
            if lower.contains("python was not found") || lower.contains("microsoft store") {
                return "Python 3.11+ was not found. Viewer & Canvas2D edit mode work offline; install Python 3.11+ to enable AI tools.".to_string();
            }
            if let Some(last_line) = stderr_text
                .lines()
                .rev()
                .map(str::trim)
                .find(|line| !line.is_empty())
            {
                return format!("Python engine unavailable: {last_line}");
            }
            match exit_code {
                Some(code) => format!("Python engine exited with code {code} before becoming ready."),
                None => "Python engine stopped before becoming ready.".to_string(),
            }
        }

        let engine_dir = script_path.parent().unwrap_or_else(|| Path::new("."));
        let mut cmd = Command::new(&python_bin);
        cmd.arg(&script_path)
            .arg("--port")
            .arg("0")
            .current_dir(engine_dir)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(err) => {
                report_engine_error(&app, &state, format!("Failed to start Python engine: {err}"));
                return;
            }
        };

        let stdout = child.stdout.take();
        let stderr_handle = spawn_stderr_drain(child.stderr.take());
        if let Ok(mut guard) = state.0.lock() {
            guard.child = Some(child);
        }

        let mut became_ready = false;
        if let Some(out) = stdout {
            let reader = BufReader::new(out);
            for line in reader.lines().map_while(Result::ok) {
                if let Some(json_part) = line.strip_prefix("AXPRO_ENGINE_READY ") {
                    if let Ok(val) = serde_json::from_str::<serde_json::Value>(json_part) {
                        if let Some(port) = val.get("port").and_then(|p| p.as_u64()) {
                            let status = EngineStatus {
                                ready: true,
                                port: Some(port as u16),
                                error: None,
                            };
                            if let Ok(mut guard) = state.0.lock() {
                                guard.status = status.clone();
                            }
                            let _ = app.emit("axpro://engine-status", status);
                            became_ready = true;
                            break;
                        }
                    }
                }
            }
        }

        if !became_ready {
            let mut child_opt = state.0.lock().ok().and_then(|mut g| g.child.take());
            let exit_code = child_opt
                .as_mut()
                .and_then(|c| c.wait().ok())
                .and_then(|s| s.code());
            let stderr_text = stderr_handle.join().unwrap_or_default();
            report_engine_error(&app, &state, format_engine_exit_error(exit_code, &stderr_text));
        }
    });
}

fn shutdown_python_engine(state: &EngineState) {
    if let Ok(mut guard) = state.0.lock() {
        if let Some(mut child) = guard.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn parse_semver_triplet(raw: &str) -> Option<(u64, u64, u64)> {
    let clean = raw
        .trim()
        .trim_start_matches(['v', 'V'])
        .split(['-', '+'])
        .next()
        .unwrap_or("");
    let mut parts = clean.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    match (parse_semver_triplet(latest), parse_semver_triplet(current)) {
        (Some(l), Some(c)) => l > c,
        _ => false,
    }
}

fn is_allowed_external_url(url: &str) -> bool {
    let trimmed = url.trim();
    (trimmed == "https://github.com/mohammadfa91/AxPro"
        || trimmed.starts_with("https://github.com/mohammadfa91/AxPro/"))
        && trimmed.chars().all(|ch| {
            ch.is_ascii_alphanumeric() || matches!(ch, ':' | '/' | '.' | '-' | '_' | '#' | '?' | '=')
        })
}

#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Empty path".to_string());
    }
    let p = Path::new(trimmed);
    if !p.exists() {
        return Err(format!("Path does not exist: {trimmed}"));
    }

    #[cfg(windows)]
    {
        if p.is_file() {
            Command::new("explorer.exe")
                .args(["/select,", trimmed])
                .spawn()
                .map_err(|e| format!("Failed to open Explorer: {e}"))?;
        } else {
            Command::new("explorer.exe")
                .arg(trimmed)
                .spawn()
                .map_err(|e| format!("Failed to open Explorer: {e}"))?;
        }
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        let mut cmd = Command::new("open");
        if p.is_file() {
            cmd.arg("-R");
        }
        cmd.arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {e}"))?;
        return Ok(());
    }

    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        let target = if p.is_file() {
            p.parent().unwrap_or(p)
        } else {
            p
        };
        Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {e}"))?;
        return Ok(());
    }
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim().to_string();
    if !is_allowed_external_url(&trimmed) {
        return Err("Blocked untrusted external URL".to_string());
    }

    #[cfg(windows)]
    {
        let mut cmd = Command::new("cmd");
        cmd.args(["/C", "start", "", &trimmed]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
        return Ok(());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
        return Ok(());
    }
}

fn sanitize_exe_filename(name: &str) -> Option<String> {
    let base = Path::new(name).file_name()?.to_str()?;
    let clean: String = base
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_'))
        .collect();
    if clean.is_empty() || !clean.to_ascii_lowercase().ends_with(".exe") {
        return None;
    }
    Some(clean)
}

fn is_allowed_update_url(url: &str) -> bool {
    url.starts_with("https://github.com/mohammadfa91/AxPro/")
        || url.starts_with("https://objects.githubusercontent.com/")
        || url.starts_with("https://release-assets.githubusercontent.com/")
        || url.starts_with("https://github-releases.githubusercontent.com/")
}

#[tauri::command]
fn get_app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

async fn check_updates_via_web_redirect(
    client: &reqwest::Client,
    current_version: &str,
) -> Result<UpdateCheckResult, String> {
    let resp = client
        .get("https://github.com/mohammadfa91/AxPro/releases/latest")
        .send()
        .await
        .map_err(|e| format!("GitHub web fallback failed: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("GitHub releases page returned HTTP {}", resp.status()));
    }

    let final_url = resp.url().as_str().to_string();
    let tag_part = final_url
        .split("/releases/tag/")
        .nth(1)
        .and_then(|s| s.split(['?', '#', '/']).next())
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let Some(tag_name) = tag_part else {
        return Ok(UpdateCheckResult {
            current_version: current_version.to_string(),
            latest_version: current_version.to_string(),
            update_available: false,
            release_url: "https://github.com/mohammadfa91/AxPro/releases".to_string(),
            release_notes: String::new(),
            published_at: String::new(),
            asset_name: None,
            asset_url: None,
            asset_size: None,
        });
    };

    let latest_version = tag_name.trim_start_matches(['v', 'V']).to_string();
    let exe_name = format!("AxPro_{latest_version}_x64-setup.exe");
    let expected_asset_url = format!(
        "https://github.com/mohammadfa91/AxPro/releases/download/{tag_name}/{exe_name}"
    );
    let has_asset = match client.head(&expected_asset_url).send().await {
        Ok(r) => r.status().is_success(),
        Err(_) => false,
    };

    Ok(UpdateCheckResult {
        update_available: is_newer_version(&latest_version, current_version),
        current_version: current_version.to_string(),
        latest_version,
        release_url: final_url,
        release_notes: String::new(),
        published_at: String::new(),
        asset_name: if has_asset { Some(exe_name) } else { None },
        asset_url: if has_asset { Some(expected_asset_url) } else { None },
        asset_size: None,
    })
}

#[tauri::command]
async fn check_for_updates(app: tauri::AppHandle) -> Result<UpdateCheckResult, String> {
    let current_version = app.package_info().version.to_string();
    let client = reqwest::Client::builder()
        .user_agent(format!("AxPro/{current_version}"))
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("Failed to initialize updater client: {e}"))?;

    let api_res = client
        .get("https://api.github.com/repos/mohammadfa91/AxPro/releases/latest")
        .header("Accept", "application/vnd.github+json")
        .send()
        .await;

    let resp = match api_res {
        Ok(r) if r.status().is_success() => r,
        Ok(r) => {
            if let Ok(fallback) = check_updates_via_web_redirect(&client, &current_version).await {
                return Ok(fallback);
            }
            return Err(format!("GitHub update check returned HTTP {}", r.status()));
        }
        Err(api_err) => {
            if let Ok(fallback) = check_updates_via_web_redirect(&client, &current_version).await {
                return Ok(fallback);
            }
            return Err(format!("Network request failed: {api_err}"));
        }
    };

    let payload: serde_json::Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => {
            if let Ok(fallback) = check_updates_via_web_redirect(&client, &current_version).await {
                return Ok(fallback);
            }
            return Err(format!("Failed to parse release metadata: {e}"));
        }
    };

    let tag_name = payload
        .get("tag_name")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Release response missing tag_name".to_string())?;
    let latest_version = tag_name.trim_start_matches(['v', 'V']).to_string();
    let release_url = payload
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("https://github.com/mohammadfa91/AxPro/releases")
        .to_string();
    let release_notes = payload
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let published_at = payload
        .get("published_at")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let assets = payload
        .get("assets")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    // Prefer NSIS setup installer (`*setup.exe`), then any `.exe` asset.
    let picked_asset = assets
        .iter()
        .find(|a| {
            a.get("name")
                .and_then(|n| n.as_str())
                .map(|n| n.to_ascii_lowercase().ends_with("setup.exe"))
                .unwrap_or(false)
        })
        .or_else(|| {
            assets.iter().find(|a| {
                a.get("name")
                    .and_then(|n| n.as_str())
                    .map(|n| n.to_ascii_lowercase().ends_with(".exe"))
                    .unwrap_or(false)
            })
        });

    let asset_name = picked_asset
        .and_then(|a| a.get("name"))
        .and_then(|v| v.as_str())
        .map(ToString::to_string);
    let asset_url = picked_asset
        .and_then(|a| a.get("browser_download_url"))
        .and_then(|v| v.as_str())
        .map(ToString::to_string);
    let asset_size = picked_asset
        .and_then(|a| a.get("size"))
        .and_then(|v| v.as_u64());

    Ok(UpdateCheckResult {
        update_available: is_newer_version(&latest_version, &current_version),
        current_version,
        latest_version,
        release_url,
        release_notes,
        published_at,
        asset_name,
        asset_url,
        asset_size,
    })
}

fn update_download_dir() -> PathBuf {
    #[cfg(windows)]
    if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        return PathBuf::from(local_app).join("AxPro").join("updates");
    }
    std::env::temp_dir().join("axpro-updates")
}

#[tauri::command]
async fn download_and_launch_update(
    app: tauri::AppHandle,
    url: String,
    file_name: String,
    launch_after: bool,
) -> Result<String, String> {
    if !is_allowed_update_url(&url) {
        return Err("Untrusted update download URL blocked".to_string());
    }
    let clean_name =
        sanitize_exe_filename(&file_name).ok_or_else(|| "Invalid installer filename".to_string())?;
    let dir = update_download_dir();
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to prepare updates directory: {e}"))?;
    let dest_path = dir.join(&clean_name);

    let emit_progress = |downloaded: u64,
                         total: Option<u64>,
                         status: &str,
                         saved_path: Option<String>,
                         error: Option<String>| {
        let percent = total
            .filter(|&t| t > 0)
            .map(|t| ((downloaded as f64 / t as f64) * 100.0).min(100.0));
        let _ = app.emit(
            "axpro://update-progress",
            UpdateDownloadProgress {
                downloaded,
                total,
                percent,
                status: status.to_string(),
                saved_path,
                error,
            },
        );
    };

    let current_version = app.package_info().version.to_string();
    let client = reqwest::Client::builder()
        .user_agent(format!("AxPro/{current_version}"))
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| format!("Failed to initialize download client: {e}"))?;

    let mut resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| {
            let msg = format!("Download request failed: {e}");
            emit_progress(0, None, "error", None, Some(msg.clone()));
            msg
        })?;

    if !resp.status().is_success() {
        let msg = format!("Installer download returned HTTP {}", resp.status());
        emit_progress(0, None, "error", None, Some(msg.clone()));
        return Err(msg);
    }
    if !is_allowed_update_url(resp.url().as_str()) {
        let msg = "Update redirect target blocked".to_string();
        emit_progress(0, None, "error", None, Some(msg.clone()));
        return Err(msg);
    }

    let total = resp.content_length();
    let mut file = fs::File::create(&dest_path).map_err(|e| {
        let msg = format!("Failed to create installer file: {e}");
        emit_progress(0, total, "error", None, Some(msg.clone()));
        msg
    })?;

    let mut downloaded: u64 = 0;
    let mut last_emitted: u64 = 0;
    emit_progress(0, total, "downloading", None, None);

    while let Some(chunk) = resp.chunk().await.map_err(|e| {
        let msg = format!("Download interrupted: {e}");
        emit_progress(downloaded, total, "error", None, Some(msg.clone()));
        msg
    })? {
        file.write_all(&chunk).map_err(|e| {
            let msg = format!("Failed writing installer to disk: {e}");
            emit_progress(downloaded, total, "error", None, Some(msg.clone()));
            msg
        })?;
        downloaded += chunk.len() as u64;
        if downloaded - last_emitted >= 65536 || Some(downloaded) == total {
            last_emitted = downloaded;
            emit_progress(downloaded, total, "downloading", None, None);
        }
    }
    file.flush().map_err(|e| format!("Failed flushing installer file: {e}"))?;
    drop(file);

    let saved = dest_path.to_string_lossy().to_string();
    emit_progress(downloaded, total, "completed", Some(saved.clone()), None);

    if launch_after {
        Command::new(&dest_path)
            .spawn()
            .map_err(|e| format!("Downloaded to {saved}, but failed to launch installer: {e}"))?;
    }

    Ok(saved)
}

#[tauri::command]
async fn install_python_engine(
    app: tauri::AppHandle,
    state: State<'_, EngineState>,
    install_lock: State<'_, EngineInstallLock>,
) -> Result<(), String> {
    if install_lock.0.swap(true, AtomicOrdering::SeqCst) {
        return Err("Python engine installation is already in progress.".to_string());
    }
    let res = engine_setup::install_isolated_python_engine(app.clone()).await;
    install_lock.0.store(false, AtomicOrdering::SeqCst);
    res?;

    let engine_state = (*state).clone();
    shutdown_python_engine(&engine_state);
    if let Ok(mut guard) = engine_state.0.lock() {
        guard.status = EngineStatus {
            ready: false,
            port: None,
            error: None,
        };
        let _ = app.emit("axpro://engine-status", guard.status.clone());
    }
    spawn_python_engine(app, engine_state);
    Ok(())
}

#[tauri::command]
fn retry_start_engine(app: tauri::AppHandle, state: State<'_, EngineState>) {
    let engine_state = (*state).clone();
    shutdown_python_engine(&engine_state);
    if let Ok(mut guard) = engine_state.0.lock() {
        guard.status = EngineStatus {
            ready: false,
            port: None,
            error: None,
        };
        let _ = app.emit("axpro://engine-status", guard.status.clone());
    }
    spawn_python_engine(app, engine_state);
}

#[tauri::command]
async fn native_export_preview(
    req: native_images::NativePreviewRequest,
) -> Result<native_images::NativeExportPreview, String> {
    tauri::async_runtime::spawn_blocking(move || native_images::run_native_export_preview(req))
        .await
        .map_err(|e| format!("Preview task failed: {e}"))?
}

#[tauri::command]
async fn native_save_image(
    req: native_images::NativeSaveRequest,
) -> Result<native_images::NativeExportSaveResult, String> {
    tauri::async_runtime::spawn_blocking(move || native_images::run_native_save_image(req))
        .await
        .map_err(|e| format!("Save task failed: {e}"))?
}

#[tauri::command]
async fn native_start_batch(
    app: tauri::AppHandle,
    req: native_images::NativeBatchRequest,
    cancel_state: State<'_, BatchCancelState>,
) -> Result<native_images::NativeBatchStatus, String> {
    let flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut guard) = cancel_state.0.lock() {
        *guard = flag.clone();
    }
    tauri::async_runtime::spawn_blocking(move || native_images::run_native_batch(&app, req, &flag))
        .await
        .map_err(|e| format!("Batch task failed: {e}"))?
}

#[tauri::command]
fn native_cancel_batch(cancel_state: State<'_, BatchCancelState>) {
    if let Ok(guard) = cancel_state.0.lock() {
        guard.store(true, AtomicOrdering::Relaxed);
    }
}

#[tauri::command]
async fn open_detached_tab_window(
    app: tauri::AppHandle,
    store: State<'_, DetachedTabStore>,
    payload_json: String,
    screen_x: Option<f64>,
    screen_y: Option<f64>,
) -> Result<(), String> {
    let seq = store.next_id.fetch_add(1, AtomicOrdering::Relaxed);
    let token = format!("detach-{seq}");
    if let Ok(mut guard) = store.payloads.lock() {
        guard.insert(token.clone(), payload_json);
    }

    let label = format!("axpro-win-{seq}");
    let url = tauri::WebviewUrl::App(format!("index.html?detach={token}").into());
    let mut builder = tauri::WebviewWindowBuilder::new(&app, label, url)
        .title("AxPro")
        .inner_size(1200.0, 800.0)
        .min_inner_size(800.0, 560.0)
        .decorations(false)
        .resizable(true);

    if let (Some(x), Some(y)) = (screen_x, screen_y) {
        builder = builder.position((x - 160.0).max(0.0), (y - 24.0).max(0.0));
    }

    builder
        .build()
        .map_err(|e| format!("Failed to open detached window: {e}"))?;
    Ok(())
}

#[tauri::command]
fn take_detached_tab(store: State<'_, DetachedTabStore>, token: String) -> Option<String> {
    store
        .payloads
        .lock()
        .ok()
        .and_then(|mut guard| guard.remove(&token))
}

#[derive(Clone)]
struct IpcHostState(Arc<Mutex<Option<single_instance::IpcCleanupHandle>>>);

#[tauri::command]
fn get_app_settings(state: State<'_, settings::SettingsState>) -> settings::AppSettings {
    state
        .0
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| settings::load_settings())
}

#[tauri::command]
fn save_app_settings(
    app: tauri::AppHandle,
    state: State<'_, settings::SettingsState>,
    ipc_host: State<'_, IpcHostState>,
    pending_paths: State<'_, Arc<single_instance::PendingExternalPaths>>,
    settings: settings::AppSettings,
) -> Result<settings::AppSettings, String> {
    let saved = settings::save_settings(&settings)?;
    if let Ok(mut guard) = state.0.lock() {
        *guard = saved.clone();
    }
    if saved.prevent_multiple_windows {
        let needs_host = ipc_host.0.lock().map(|g| g.is_none()).unwrap_or(false);
        if needs_host {
            let (_forwarded, maybe_server) = single_instance::init_single_instance(&[], false);
            if let Some(server) = maybe_server {
                let cleanup = server.spawn_accept_loop(
                    app.clone(),
                    (*state).clone(),
                    (*pending_paths).clone(),
                );
                if let Ok(mut guard) = ipc_host.0.lock() {
                    *guard = Some(cleanup);
                }
            }
        }
    }
    let _ = app.emit("axpro://settings-updated", saved.clone());
    Ok(saved)
}

#[tauri::command]
fn get_clipboard_image_dimensions() -> Option<clipboard::ClipboardImageSize> {
    clipboard::read_clipboard_image_dimensions()
}

#[tauri::command]
fn consume_pending_external_paths(
    pending: State<'_, Arc<single_instance::PendingExternalPaths>>,
) -> Vec<String> {
    pending.consume()
}

pub fn run() {
    let initial_settings = settings::load_settings();
    let raw_args: Vec<String> = std::env::args().collect();
    let cwd = std::env::current_dir().ok();
    let launch_paths = single_instance::collect_launch_paths(&raw_args, cwd.as_deref());
    let (forwarded, ipc_server) = single_instance::init_single_instance(
        &launch_paths,
        initial_settings.prevent_multiple_windows,
    );
    if forwarded {
        return;
    }

    let extra_launch_paths = if launch_paths.len() > 1 {
        single_instance::filter_supported_open_paths(&launch_paths[1..])
    } else {
        Vec::new()
    };
    let pending_external_paths = Arc::new(single_instance::PendingExternalPaths::new(
        extra_launch_paths,
    ));
    let settings_state = settings::SettingsState(Arc::new(Mutex::new(initial_settings)));
    let ipc_host = IpcHostState(Arc::new(Mutex::new(None)));

    let engine_state = EngineState(Arc::new(Mutex::new(EngineRuntime {
        status: EngineStatus {
            ready: false,
            port: None,
            error: None,
        },
        child: None,
    })));
    let install_lock = EngineInstallLock(Arc::new(AtomicBool::new(false)));
    let batch_cancel = BatchCancelState(Arc::new(Mutex::new(Arc::new(AtomicBool::new(false)))));
    let detached_tabs = DetachedTabStore::new();
    let win_tracker = window_state::WindowStateTracker::new();
    let setup_win_tracker = win_tracker.clone();

    let setup_state = engine_state.clone();
    let setup_settings = settings_state.clone();
    let setup_pending = pending_external_paths.clone();
    let setup_ipc_host = ipc_host.clone();
    let exit_ipc_host = ipc_host.clone();

    let app = tauri::Builder::default()
        .manage(engine_state.clone())
        .manage(install_lock)
        .manage(batch_cancel)
        .manage(detached_tabs)
        .manage(settings_state)
        .manage(pending_external_paths)
        .manage(ipc_host)
        .invoke_handler(tauri::generate_handler![
            get_launch_target,
            open_path,
            pick_image_file,
            pick_image_files,
            inspect_dropped_paths,
            pick_save_file,
            file_exists,
            pick_folder,
            get_engine_status,
            get_app_version,
            open_external_url,
            reveal_in_explorer,
            check_for_updates,
            download_and_launch_update,
            install_python_engine,
            retry_start_engine,
            native_export_preview,
            native_save_image,
            native_start_batch,
            native_cancel_batch,
            open_detached_tab_window,
            take_detached_tab,
            get_app_settings,
            save_app_settings,
            consume_pending_external_paths,
            get_clipboard_image_dimensions
        ])
        .setup(move |app| {
            setup_win_tracker.restore_and_attach(app.handle());
            if let Some(server) = ipc_server {
                let cleanup = server.spawn_accept_loop(
                    app.handle().clone(),
                    setup_settings,
                    setup_pending,
                );
                if let Ok(mut guard) = setup_ipc_host.0.lock() {
                    *guard = Some(cleanup);
                }
            }
            spawn_python_engine(app.handle().clone(), setup_state);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building AxPro application");

    app.run(move |_app_handle, event| {
        if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
            win_tracker.flush();
            if let Ok(guard) = exit_ipc_host.0.lock() {
                if let Some(ref cleanup) = *guard {
                    cleanup.cleanup();
                }
            }
            shutdown_python_engine(&engine_state);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn natural_sort_orders_numbers_numerically() {
        let mut names = vec!["item_10.png", "item_2.png", "item_1.png", "item_20.png"];
        names.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(names, vec!["item_1.png", "item_2.png", "item_10.png", "item_20.png"]);
    }

    #[test]
    fn extension_classification_matches_plan() {
        assert!(is_browser_native("png"));
        assert!(is_browser_native("avif"));
        assert!(is_supported_ext("heic"));
        assert!(is_supported_ext("jxl"));
        assert!(!is_browser_native("heic"));
        assert!(!is_supported_ext("txt"));
    }

    #[test]
    fn semver_and_update_filename_validation() {
        assert!(is_newer_version("0.1.2", "0.1.1"));
        assert!(is_newer_version("v0.2.0", "0.1.9"));
        assert!(!is_newer_version("0.1.1", "0.1.1"));
        assert!(!is_newer_version("0.1.0", "0.1.1"));
        assert_eq!(
            sanitize_exe_filename("AxPro_0.1.2_x64-setup.exe"),
            Some("AxPro_0.1.2_x64-setup.exe".to_string())
        );
        assert_eq!(sanitize_exe_filename("../evil.ps1"), None);
        assert!(is_allowed_update_url(
            "https://github.com/mohammadfa91/AxPro/releases/download/v0.1.1/AxPro_0.1.1_x64-setup.exe"
        ));
        assert!(!is_allowed_update_url("https://example.com/setup.exe"));
    }
}

