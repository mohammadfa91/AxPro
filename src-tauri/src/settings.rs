use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

const VALID_BACKDROPS: &[&str] = &[
    "checker-dark",
    "checker-light",
    "solid-black",
    "solid-white",
];

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct AppSettings {
    pub prevent_multiple_windows: bool,
    pub focus_window_on_external_open: bool,
    pub default_backdrop: String,
    pub auto_check_updates: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            prevent_multiple_windows: true,
            focus_window_on_external_open: true,
            default_backdrop: "checker-dark".to_string(),
            auto_check_updates: true,
        }
    }
}

impl AppSettings {
    pub fn normalize(mut self) -> Self {
        if !VALID_BACKDROPS.contains(&self.default_backdrop.as_str()) {
            self.default_backdrop = "checker-dark".to_string();
        }
        self
    }
}

#[derive(Clone)]
pub struct SettingsState(pub Arc<Mutex<AppSettings>>);

pub fn app_data_dir() -> PathBuf {
    #[cfg(windows)]
    if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        return PathBuf::from(local_app).join("AxPro");
    }
    std::env::temp_dir().join("AxPro")
}

pub fn settings_file_path() -> PathBuf {
    app_data_dir().join("settings.json")
}

pub fn load_settings_from_path(path: &Path) -> AppSettings {
    let Ok(raw) = fs::read_to_string(path) else {
        return AppSettings::default();
    };
    serde_json::from_str::<AppSettings>(&raw)
        .map(AppSettings::normalize)
        .unwrap_or_default()
}

pub fn save_settings_to_path(path: &Path, settings: &AppSettings) -> Result<AppSettings, String> {
    let normalized = settings.clone().normalize();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create settings directory: {e}"))?;
    }
    let json = serde_json::to_string_pretty(&normalized)
        .map_err(|e| format!("Failed to serialize settings: {e}"))?;
    fs::write(path, json).map_err(|e| format!("Failed to write settings file: {e}"))?;
    Ok(normalized)
}

pub fn load_settings() -> AppSettings {
    load_settings_from_path(&settings_file_path())
}

pub fn save_settings(settings: &AppSettings) -> Result<AppSettings, String> {
    save_settings_to_path(&settings_file_path(), settings)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_settings_enable_single_instance_new_tab() {
        let s = AppSettings::default();
        assert!(s.prevent_multiple_windows);
        assert!(s.focus_window_on_external_open);
        assert_eq!(s.default_backdrop, "checker-dark");
        assert!(s.auto_check_updates);
    }

    #[test]
    fn normalize_rejects_invalid_backdrop() {
        let s = AppSettings {
            default_backdrop: "invalid-mode".to_string(),
            ..AppSettings::default()
        }
        .normalize();
        assert_eq!(s.default_backdrop, "checker-dark");
    }

    #[test]
    fn settings_roundtrip_and_partial_deserialization() {
        let dir = std::env::temp_dir().join(format!("axpro-settings-test-{}", std::process::id()));
        let path = dir.join("settings.json");
        let custom = AppSettings {
            prevent_multiple_windows: false,
            focus_window_on_external_open: false,
            default_backdrop: "solid-black".to_string(),
            auto_check_updates: false,
        };
        let saved = save_settings_to_path(&path, &custom).unwrap();
        assert_eq!(saved, custom);
        assert_eq!(load_settings_from_path(&path), custom);

        fs::write(&path, r#"{"prevent_multiple_windows": false}"#).unwrap();
        let partial = load_settings_from_path(&path);
        assert!(!partial.prevent_multiple_windows);
        assert!(partial.focus_window_on_external_open);
        assert_eq!(partial.default_backdrop, "checker-dark");
        assert!(partial.auto_check_updates);

        let _ = fs::remove_dir_all(&dir);
    }
}
