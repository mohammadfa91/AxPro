use serde::Serialize;
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::{AppHandle, Emitter, Manager};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const UV_WIN_ZIP_URL: &str =
    "https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip";

#[derive(Clone, Serialize)]
pub struct EngineInstallProgress {
    pub stage: String,
    pub percent: f64,
    pub message: String,
    pub error: Option<String>,
}

pub fn local_engine_data_dir() -> PathBuf {
    #[cfg(windows)]
    if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        return PathBuf::from(local_app).join("AxPro").join("engine");
    }
    std::env::temp_dir().join("axpro-engine")
}

pub fn find_engine_root(app: &AppHandle) -> Option<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd.clone());
        if let Some(parent) = cwd.parent() {
            roots.push(parent.to_path_buf());
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            roots.push(exe_dir.to_path_buf());
        }
    }
    if let Ok(res_dir) = app.path().resource_dir() {
        roots.push(res_dir);
    }
    roots
        .into_iter()
        .find(|root| root.join("engine").join("main.py").is_file())
}

fn is_windows_store_stub(path: &Path) -> bool {
    path.to_string_lossy()
        .to_ascii_lowercase()
        .contains("microsoft\\windowsapps")
}

fn find_system_python_without_stub() -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        if is_windows_store_stub(&dir) {
            continue;
        }
        #[cfg(windows)]
        let candidate = dir.join("python.exe");
        #[cfg(not(windows))]
        let candidate = dir.join("python3");
        if candidate.is_file() && !is_windows_store_stub(&candidate) {
            return Some(candidate);
        }
    }
    None
}

pub fn find_engine_paths(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let root = find_engine_root(app)
        .ok_or_else(|| "Could not locate engine/main.py in installation directory.".to_string())?;
    let script = root.join("engine").join("main.py");

    let dev_venv = root
        .join("engine")
        .join(".venv")
        .join("Scripts")
        .join("python.exe");
    if dev_venv.is_file() {
        return Ok((dev_venv, script));
    }

    let local_venv = local_engine_data_dir()
        .join(".venv")
        .join("Scripts")
        .join("python.exe");
    if local_venv.is_file() {
        return Ok((local_venv, script));
    }

    if let Some(sys_py) = find_system_python_without_stub() {
        return Ok((sys_py, script));
    }

    Err("Optional Python AI & Plugin runtime is not installed yet.".to_string())
}

fn emit_install(app: &AppHandle, stage: &str, percent: f64, message: &str, error: Option<String>) {
    let _ = app.emit(
        "axpro://engine-install-progress",
        EngineInstallProgress {
            stage: stage.to_string(),
            percent,
            message: message.to_string(),
            error,
        },
    );
}

fn is_allowed_uv_url(url: &str) -> bool {
    url.starts_with("https://github.com/astral-sh/uv/")
        || url.starts_with("https://objects.githubusercontent.com/")
        || url.starts_with("https://release-assets.githubusercontent.com/")
}

async fn ensure_uv_binary(app: &AppHandle, engine_data_dir: &Path) -> Result<PathBuf, String> {
    let bin_dir = engine_data_dir.join("bin");
    let uv_exe = bin_dir.join("uv.exe");
    if uv_exe.is_file() {
        return Ok(uv_exe);
    }

    fs::create_dir_all(&bin_dir).map_err(|e| format!("Failed creating bin folder: {e}"))?;
    emit_install(
        app,
        "downloading_uv",
        10.0,
        "Downloading standalone package bootstrapper (uv)...",
        None,
    );

    let client = reqwest::Client::builder()
        .user_agent("AxPro-Engine-Setup")
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| format!("Failed creating HTTP client: {e}"))?;

    let resp = client
        .get(UV_WIN_ZIP_URL)
        .send()
        .await
        .map_err(|e| format!("Failed downloading uv: {e}"))?;
    if !resp.status().is_success() || !is_allowed_uv_url(resp.url().as_str()) {
        return Err(format!("Unexpected uv download response: {}", resp.status()));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading uv download: {e}"))?;
    emit_install(app, "downloading_uv", 28.0, "Extracting uv binary...", None);

    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| format!("Invalid uv archive: {e}"))?;
    for idx in 0..archive.len() {
        let mut entry = archive
            .by_index(idx)
            .map_err(|e| format!("Failed reading archive entry: {e}"))?;
        let name = entry.name().replace('\\', "/");
        if name == "uv.exe" || name.ends_with("/uv.exe") {
            let mut out = Vec::new();
            entry
                .read_to_end(&mut out)
                .map_err(|e| format!("Failed reading uv.exe: {e}"))?;
            fs::write(&uv_exe, out).map_err(|e| format!("Failed writing uv.exe: {e}"))?;
            return Ok(uv_exe);
        }
    }

    Err("Downloaded archive did not contain uv.exe".to_string())
}

fn run_hidden_command(mut cmd: Command, context: &str) -> Result<(), String> {
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd
        .output()
        .map_err(|e| format!("{context}: failed launching command ({e})"))?;
    if out.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&out.stderr);
    let tail = stderr
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("unknown error");
    Err(format!("{context}: {tail}"))
}

pub async fn install_isolated_python_engine(app: AppHandle) -> Result<PathBuf, String> {
    let root = find_engine_root(&app)
        .ok_or_else(|| "Could not find bundled engine/requirements.txt.".to_string())?;
    let requirements_txt = root.join("engine").join("requirements.txt");
    if !requirements_txt.is_file() {
        return Err("engine/requirements.txt is missing.".to_string());
    }

    let data_dir = local_engine_data_dir();
    fs::create_dir_all(&data_dir).map_err(|e| format!("Failed creating engine directory: {e}"))?;

    let uv_exe = ensure_uv_binary(&app, &data_dir).await.map_err(|e| {
        emit_install(&app, "error", 0.0, &e, Some(e.clone()));
        e
    })?;

    let python_install_dir = data_dir.join("python");
    let venv_dir = data_dir.join(".venv");
    let venv_py = venv_dir.join("Scripts").join("python.exe");

    emit_install(
        &app,
        "installing_python",
        40.0,
        "Downloading portable Python 3.11 & creating virtual environment...",
        None,
    );

    let uv_clone = uv_exe.clone();
    let py_dir_clone = python_install_dir.clone();
    let venv_clone = venv_dir.clone();
    let venv_py_clone = venv_py.clone();
    let req_clone = requirements_txt.clone();
    let app_clone = app.clone();

    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        if !venv_py_clone.is_file() {
            let mut venv_cmd = Command::new(&uv_clone);
            venv_cmd
                .arg("venv")
                .arg("--python")
                .arg("3.11")
                .arg("--managed-python")
                .arg("--seed")
                .arg("--clear")
                .arg(&venv_clone)
                .env("UV_PYTHON_INSTALL_DIR", &py_dir_clone);
            run_hidden_command(venv_cmd, "Python 3.11 setup failed")?;
        }

        emit_install(
            &app_clone,
            "installing_packages",
            68.0,
            "Installing FastAPI, Pillow, OpenCV & NumPy packages...",
            None,
        );

        let mut pip_cmd = Command::new(&uv_clone);
        pip_cmd
            .arg("pip")
            .arg("install")
            .arg("--python")
            .arg(&venv_py_clone)
            .arg("-r")
            .arg(&req_clone)
            .env("UV_PYTHON_INSTALL_DIR", &py_dir_clone);
        run_hidden_command(pip_cmd, "Package installation failed")?;

        Ok(())
    })
    .await
    .map_err(|e| format!("Installer task panicked: {e}"))?
    .map_err(|e| {
        emit_install(&app, "error", 0.0, &e, Some(e.clone()));
        e
    })?;

    emit_install(
        &app,
        "starting",
        92.0,
        "Starting local AI & Plugin Engine...",
        None,
    );
    Ok(venv_py)
}
