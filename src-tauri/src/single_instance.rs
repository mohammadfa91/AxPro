use crate::settings::{app_data_dir, SettingsState};
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};

#[derive(Clone, Debug, Serialize, Deserialize)]
struct IpcEndpoint {
    port: u16,
    token: String,
    pid: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct IpcMessage {
    token: String,
    paths: Vec<String>,
}

pub struct PendingExternalPaths {
    frontend_ready: AtomicBool,
    paths: Mutex<Vec<String>>,
}

impl PendingExternalPaths {
    pub fn new(initial_extra_paths: Vec<String>) -> Self {
        Self {
            frontend_ready: AtomicBool::new(false),
            paths: Mutex::new(initial_extra_paths),
        }
    }

    pub fn push_or_emit<F>(&self, new_paths: Vec<String>, emit_fn: F)
    where
        F: FnOnce(Vec<String>),
    {
        if new_paths.is_empty() {
            return;
        }
        let mut guard = match self.paths.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if self.frontend_ready.load(Ordering::SeqCst) {
            drop(guard);
            emit_fn(new_paths);
        } else {
            guard.extend(new_paths);
        }
    }

    pub fn consume(&self) -> Vec<String> {
        let mut guard = match self.paths.lock() {
            Ok(g) => g,
            Err(_) => return Vec::new(),
        };
        self.frontend_ready.store(true, Ordering::SeqCst);
        std::mem::take(&mut *guard)
    }
}

struct LockFileGuard {
    path: PathBuf,
}

impl Drop for LockFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

pub struct InstanceIpcServer {
    listener: TcpListener,
    token: String,
    ipc_file: PathBuf,
    pid: u32,
}

impl InstanceIpcServer {
    pub fn spawn_accept_loop(
        self,
        app: tauri::AppHandle,
        settings_state: SettingsState,
        pending_paths: Arc<PendingExternalPaths>,
    ) -> IpcCleanupHandle {
        let cleanup = IpcCleanupHandle {
            ipc_file: self.ipc_file.clone(),
            pid: self.pid,
        };
        let token = self.token;
        let listener = self.listener;

        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let _ = stream.set_read_timeout(Some(Duration::from_millis(1200)));
                let _ = stream.set_write_timeout(Some(Duration::from_millis(1200)));
                let Ok(peer_clone) = stream.try_clone() else {
                    continue;
                };
                let mut reader = BufReader::new(stream);
                let mut line = String::new();
                if reader.read_line(&mut line).is_err() {
                    continue;
                }
                let Ok(msg) = serde_json::from_str::<IpcMessage>(line.trim()) else {
                    continue;
                };
                if msg.token != token {
                    continue;
                }

                let mut writer = peer_clone;
                let _ = writer.write_all(b"OK\n");
                let _ = writer.flush();

                let focus_window = settings_state
                    .0
                    .lock()
                    .map(|g| g.focus_window_on_external_open)
                    .unwrap_or(true);

                let target_win = pick_target_window(&app);
                if focus_window {
                    if let Some(ref win) = target_win {
                        focus_webview_window(win);
                    }
                }

                let supported = filter_supported_open_paths(&msg.paths);
                if !supported.is_empty() {
                    pending_paths.push_or_emit(supported, |emit_paths| {
                        if let Some(ref win) = target_win {
                            let _ = win.emit("axpro://open-external-paths", emit_paths);
                        } else {
                            let _ = app.emit("axpro://open-external-paths", emit_paths);
                        }
                    });
                }
            }
        });

        cleanup
    }
}

pub struct IpcCleanupHandle {
    ipc_file: PathBuf,
    pid: u32,
}

impl IpcCleanupHandle {
    pub fn cleanup(&self) {
        if let Ok(raw) = fs::read_to_string(&self.ipc_file) {
            if let Ok(ep) = serde_json::from_str::<IpcEndpoint>(&raw) {
                if ep.pid == self.pid {
                    let _ = fs::remove_file(&self.ipc_file);
                }
            }
        }
    }
}

fn pick_target_window(app: &tauri::AppHandle) -> Option<tauri::WebviewWindow> {
    let windows = app.webview_windows();
    if let Some(focused) = windows.values().find(|w| w.is_focused().unwrap_or(false)) {
        return Some(focused.clone());
    }
    if let Some(main_win) = app.get_webview_window("main") {
        return Some(main_win);
    }
    windows.values().next().cloned()
}

fn focus_webview_window(win: &tauri::WebviewWindow) {
    let win_main = win.clone();
    let _ = win.run_on_main_thread(move || {
        if win_main.is_minimized().unwrap_or(false) {
            let _ = win_main.unminimize();
        }
        let _ = win_main.show();
        let _ = win_main.set_focus();
    });
}

fn clean_path_string(path: &Path) -> String {
    let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let raw = canonical.to_string_lossy().to_string();
    raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_string()
}

pub fn collect_launch_paths<I, S>(args: I, cwd: Option<&Path>) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .skip(1)
        .filter_map(|raw| {
            let trimmed = raw.as_ref().trim();
            if trimmed.is_empty() || trimmed.starts_with('-') {
                return None;
            }
            let p = Path::new(trimmed);
            let resolved = if p.is_relative() {
                cwd.map(|base| base.join(p)).unwrap_or_else(|| p.to_path_buf())
            } else {
                p.to_path_buf()
            };
            Some(clean_path_string(&resolved))
        })
        .collect()
}

pub fn is_supported_external_target(raw_path: &str) -> bool {
    let p = Path::new(raw_path);
    if !p.exists() {
        return false;
    }
    if p.is_dir() {
        return true;
    }
    let ext = crate::ext_lower(p);
    crate::is_supported_ext(&ext)
}

pub fn filter_supported_open_paths(paths: &[String]) -> Vec<String> {
    paths
        .iter()
        .filter(|p| is_supported_external_target(p))
        .map(|p| clean_path_string(Path::new(p)))
        .collect()
}

fn acquire_lock_file(lock_path: &Path) -> Option<LockFileGuard> {
    for _ in 0..80 {
        match OpenOptions::new().write(true).create_new(true).open(lock_path) {
            Ok(mut file) => {
                let _ = writeln!(file, "{}", std::process::id());
                return Some(LockFileGuard {
                    path: lock_path.to_path_buf(),
                });
            }
            Err(_) => {
                if let Ok(meta) = fs::metadata(lock_path) {
                    if let Ok(modified) = meta.modified() {
                        if modified.elapsed().unwrap_or_default() > Duration::from_secs(10) {
                            let _ = fs::remove_file(lock_path);
                            continue;
                        }
                    }
                }
                std::thread::sleep(Duration::from_millis(25));
            }
        }
    }
    None
}

fn try_forward_to_existing(endpoint: &IpcEndpoint, paths: &[String]) -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], endpoint.port).into();
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(450)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(1200)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(1200)));

    let payload = IpcMessage {
        token: endpoint.token.clone(),
        paths: paths.to_vec(),
    };
    let Ok(json) = serde_json::to_string(&payload) else {
        return false;
    };
    if stream.write_all(format!("{json}\n").as_bytes()).is_err() {
        return false;
    }
    let _ = stream.flush();

    let mut reader = BufReader::new(stream);
    let mut ack = String::new();
    reader.read_line(&mut ack).is_ok() && ack.trim() == "OK"
}

fn generate_token(pid: u32) -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("axpro-{pid:x}-{nanos:x}")
}

/// Attempts to forward `paths` to a running primary instance if `forward_if_running` is true.
/// Returns `Ok(None)` when forwarded to an existing instance (caller should exit),
/// or `Ok(Some(server))` if this process bound as the IPC host,
/// or `Ok(None)` if `forward_if_running` is false and an existing instance already owns IPC.
pub fn init_in_dir(
    dir: &Path,
    paths: &[String],
    forward_if_running: bool,
) -> Result<(bool, Option<InstanceIpcServer>), String> {
    fs::create_dir_all(dir).map_err(|e| format!("Failed to create IPC dir: {e}"))?;
    let lock_path = dir.join("instance-startup.lock");
    let ipc_file = dir.join("instance-ipc.json");
    let _lock = acquire_lock_file(&lock_path);

    if let Ok(raw) = fs::read_to_string(&ipc_file) {
        if let Ok(existing) = serde_json::from_str::<IpcEndpoint>(&raw) {
            if forward_if_running && try_forward_to_existing(&existing, paths) {
                return Ok((true, None));
            }
            // Check whether existing listener is still alive even when not forwarding
            if !forward_if_running {
                let addr: SocketAddr = ([127, 0, 0, 1], existing.port).into();
                if TcpStream::connect_timeout(&addr, Duration::from_millis(150)).is_ok() {
                    return Ok((false, None));
                }
            }
        }
    }

    let listener =
        TcpListener::bind("127.0.0.1:0").map_err(|e| format!("Failed to bind IPC listener: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to inspect IPC port: {e}"))?
        .port();
    let pid = std::process::id();
    let token = generate_token(pid);
    let endpoint = IpcEndpoint {
        port,
        token: token.clone(),
        pid,
    };
    let json = serde_json::to_string(&endpoint)
        .map_err(|e| format!("Failed to serialize IPC endpoint: {e}"))?;
    fs::write(&ipc_file, json).map_err(|e| format!("Failed to write IPC endpoint: {e}"))?;

    Ok((
        false,
        Some(InstanceIpcServer {
            listener,
            token,
            ipc_file,
            pid,
        }),
    ))
}

pub fn init_single_instance(
    paths: &[String],
    forward_if_running: bool,
) -> (bool, Option<InstanceIpcServer>) {
    match init_in_dir(&app_data_dir(), paths, forward_if_running) {
        Ok(res) => res,
        Err(_) => (false, None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collect_launch_paths_resolves_relative_and_skips_flags() {
        let cwd = PathBuf::from(if cfg!(windows) { r"C:\Work" } else { "/tmp/work" });
        let args = vec!["axpro.exe", "--debug", "photo.png", "", "-v"];
        let parsed = collect_launch_paths(args, Some(&cwd));
        assert_eq!(parsed.len(), 1);
        assert!(parsed[0].ends_with("photo.png"));
    }

    #[test]
    fn ipc_server_receives_forwarded_paths_and_rejects_bad_token() {
        let dir = std::env::temp_dir().join(format!("axpro-ipc-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);

        let (forwarded1, server_opt) = init_in_dir(&dir, &[], true).unwrap();
        assert!(!forwarded1);
        let server = server_opt.expect("primary should bind IPC listener");
        let port = server.listener.local_addr().unwrap().port();
        let expected_token = server.token.clone();

        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for stream in server.listener.incoming().flatten() {
                let Ok(peer) = stream.try_clone() else {
                    continue;
                };
                let mut reader = BufReader::new(stream);
                let mut line = String::new();
                if reader.read_line(&mut line).is_ok() {
                    if let Ok(msg) = serde_json::from_str::<IpcMessage>(line.trim()) {
                        if msg.token == expected_token {
                            let mut writer = peer;
                            let _ = writer.write_all(b"OK\n");
                            let _ = writer.flush();
                            let _ = tx.send(msg.paths);
                            break;
                        }
                    }
                }
            }
        });

        // Wrong token must be ignored
        let bad_ep = IpcEndpoint {
            port,
            token: "wrong-token".to_string(),
            pid: 999,
        };
        assert!(!try_forward_to_existing(
            &bad_ep,
            &["C:\\test\\a.png".to_string()]
        ));

        // Second instance with real IPC dir should forward and exit
        let (forwarded2, server2) =
            init_in_dir(&dir, &[r"C:\Pictures\hello.png".to_string()], true).unwrap();
        assert!(forwarded2);
        assert!(server2.is_none());

        let received = rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(received, vec![r"C:\Pictures\hello.png".to_string()]);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn pending_external_paths_queues_until_consumed() {
        let pending = PendingExternalPaths::new(vec!["first.png".to_string()]);
        let mut emitted = Vec::new();
        pending.push_or_emit(vec!["second.png".to_string()], |p| emitted.extend(p));
        assert!(emitted.is_empty());

        let drained = pending.consume();
        assert_eq!(drained, vec!["first.png", "second.png"]);

        pending.push_or_emit(vec!["third.png".to_string()], |p| emitted.extend(p));
        assert_eq!(emitted, vec!["third.png"]);
    }
}
