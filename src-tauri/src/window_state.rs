use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WindowEvent};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SavedWindowState {
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

impl Default for SavedWindowState {
    fn default() -> Self {
        Self {
            x: None,
            y: None,
            width: 1360,
            height: 860,
            maximized: false,
        }
    }
}

#[derive(Clone)]
pub struct WindowStateTracker {
    state: Arc<Mutex<SavedWindowState>>,
    restoring: Arc<AtomicBool>,
}

fn state_file_path() -> PathBuf {
    #[cfg(windows)]
    if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        return PathBuf::from(local_app)
            .join("AxPro")
            .join("window-state.json");
    }
    std::env::temp_dir().join("axpro-window-state.json")
}

pub fn load_window_state() -> Option<SavedWindowState> {
    let raw = fs::read_to_string(state_file_path()).ok()?;
    serde_json::from_str::<SavedWindowState>(&raw).ok()
}

pub fn persist_window_state(state: &SavedWindowState) {
    let path = state_file_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(state) {
        let _ = fs::write(path, json);
    }
}

pub fn rect_visible_on_bounds(
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    monitors: &[(i32, i32, u32, u32)],
) -> bool {
    if w < 400 || h < 300 || x <= -30000 || y <= -30000 {
        return false;
    }
    let rx1 = x.saturating_add(w as i32);
    let ry1 = y.saturating_add(h as i32);
    monitors.iter().any(|&(mx, my, mw, mh)| {
        let mx1 = mx.saturating_add(mw as i32);
        let my1 = my.saturating_add(mh as i32);
        let overlap_w = rx1.min(mx1) - x.max(mx);
        let overlap_h = ry1.min(my1) - y.max(my);
        overlap_w >= 120 && overlap_h >= 80
    })
}

impl WindowStateTracker {
    pub fn new() -> Self {
        let initial = load_window_state().unwrap_or_default();
        Self {
            state: Arc::new(Mutex::new(initial)),
            restoring: Arc::new(AtomicBool::new(true)),
        }
    }

    pub fn restore_and_attach(&self, app: &AppHandle) {
        let Some(win) = app.get_webview_window("main") else {
            self.restoring.store(false, Ordering::SeqCst);
            return;
        };

        if let Some(saved) = load_window_state() {
            let monitors: Vec<(i32, i32, u32, u32)> = win
                .available_monitors()
                .unwrap_or_default()
                .into_iter()
                .map(|m| {
                    let p = m.position();
                    let s = m.size();
                    (p.x, p.y, s.width, s.height)
                })
                .collect();

            let safe_w = saved.width.clamp(800, 8192);
            let safe_h = saved.height.clamp(560, 8192);
            let _ = win.set_size(PhysicalSize::new(safe_w, safe_h));

            if let (Some(x), Some(y)) = (saved.x, saved.y) {
                if rect_visible_on_bounds(x, y, safe_w, safe_h, &monitors) {
                    let _ = win.set_position(PhysicalPosition::new(x, y));
                }
            }

            let _ = win.show();
            if saved.maximized {
                let _ = win.maximize();
            } else {
                let _ = win.unmaximize();
            }

            // Re-assert maximize on the live Win32 loop and release startup guard after initial layout settles
            let win_retry = win.clone();
            let tracker_latch = self.restoring.clone();
            let want_max = saved.maximized;
            std::thread::spawn(move || {
                if want_max {
                    std::thread::sleep(std::time::Duration::from_millis(80));
                    let win_main = win_retry.clone();
                    let _ = win_retry.run_on_main_thread(move || {
                        if !win_main.is_maximized().unwrap_or(false) {
                            let _ = win_main.maximize();
                        }
                    });
                }
                std::thread::sleep(std::time::Duration::from_millis(350));
                tracker_latch.store(false, Ordering::SeqCst);
            });
        } else {
            let _ = win.show();
            self.restoring.store(false, Ordering::SeqCst);
        }

        let tracker = self.clone();
        let win_clone = win.clone();
        win.on_window_event(move |event| match event {
            WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                if tracker.restoring.load(Ordering::Relaxed) {
                    return;
                }
                let prev_max = tracker.state.lock().map(|g| g.maximized).unwrap_or(false);
                tracker.capture_from_window(&win_clone);
                let cur_max = tracker.state.lock().map(|g| g.maximized).unwrap_or(false);
                if prev_max != cur_max {
                    tracker.flush();
                }
            }
            WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed => {
                tracker.capture_from_window(&win_clone);
                tracker.flush();
            }
            _ => {}
        });
    }

    fn capture_from_window(&self, win: &tauri::WebviewWindow) {
        if win.is_minimized().unwrap_or(false) {
            return;
        }
        let is_max = win.is_maximized().unwrap_or(false);
        if let Ok(mut guard) = self.state.lock() {
            guard.maximized = is_max;
            if !is_max {
                if let Ok(size) = win.inner_size() {
                    if size.width >= 800 && size.height >= 560 {
                        guard.width = size.width;
                        guard.height = size.height;
                    }
                }
                if let Ok(pos) = win.outer_position() {
                    if pos.x > -30000 && pos.y > -30000 {
                        guard.x = Some(pos.x);
                        guard.y = Some(pos.y);
                    }
                }
            }
        }
    }

    pub fn flush(&self) {
        if let Ok(guard) = self.state.lock() {
            persist_window_state(&guard);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn visible_rect_check_rejects_offscreen_and_minimized_coords() {
        let monitors = vec![(0, 0, 1920, 1080)];
        assert!(rect_visible_on_bounds(100, 100, 1360, 860, &monitors));
        assert!(!rect_visible_on_bounds(-32000, -32000, 160, 28, &monitors));
        assert!(!rect_visible_on_bounds(2200, 100, 1360, 860, &monitors));
    }

    #[test]
    fn saved_state_roundtrips_json() {
        let s = SavedWindowState {
            x: Some(120),
            y: Some(80),
            width: 1440,
            height: 900,
            maximized: true,
        };
        let raw = serde_json::to_string(&s).unwrap();
        let back: SavedWindowState = serde_json::from_str(&raw).unwrap();
        assert_eq!(back, s);
    }
}
