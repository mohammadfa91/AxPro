from __future__ import annotations

from dataclasses import asdict, dataclass
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import threading
from typing import Any, Callable
import urllib.request

import numpy as np


@dataclass(frozen=True)
class AIModelSpec:
    id: str
    name: str
    filename: str
    url: str
    approx_mb: float
    input_size: int
    norm_type: str  # "u2net" | "imagenet" | "esrgan" | "vit"
    description: str
    category: str = "bg_remove"  # "bg_remove" | "upscale" | "caption"
    scale: int = 1
    prefer_cpu: bool = False
    online: bool = False
    extra_files: tuple[tuple[str, str, float], ...] = ()


AI_MODELS: dict[str, AIModelSpec] = {
    # --- Background Removal ---
    "isnet-general-use": AIModelSpec(
        id="isnet-general-use",
        name="IS-Net General",
        filename="isnet-general-use.onnx",
        url="https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx",
        approx_mb=176.0,
        input_size=1024,
        norm_type="u2net",
        description="Crisp general object/product segmentation (1024px).",
        category="bg_remove",
    ),
    "birefnet-lite": AIModelSpec(
        id="birefnet-lite",
        name="BiRefNet Lite",
        filename="birefnet-general-lite.onnx",
        url="https://github.com/danielgatis/rembg/releases/download/v0.0.0/BiRefNet-general-bb_swin_v1_tiny-epoch_232.onnx",
        approx_mb=224.0,
        input_size=1024,
        norm_type="imagenet",
        description="High-detail edges & hair with Swin-Tiny backbone (1024px).",
        category="bg_remove",
    ),
    "u2net": AIModelSpec(
        id="u2net",
        name="U2-Net Standard",
        filename="u2net.onnx",
        url="https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net.onnx",
        approx_mb=176.0,
        input_size=320,
        norm_type="u2net",
        description="Classic fast general segmentation (320px).",
        category="bg_remove",
    ),
    "u2netp": AIModelSpec(
        id="u2netp",
        name="U2-Net Portable (Tiny)",
        filename="u2netp.onnx",
        url="https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx",
        approx_mb=4.7,
        input_size=320,
        norm_type="u2net",
        description="Ultra-lightweight 4.7 MB model for quick tests or low RAM.",
        category="bg_remove",
    ),
    # --- Tiled AI Upscalers ---
    "upscale-span-2x": AIModelSpec(
        id="upscale-span-2x",
        name="SPAN 2× Fast",
        filename="2x-spanx2-ch48.onnx",
        url="https://huggingface.co/huggingworld/onnx-image-models/resolve/main/2x-spanx2-ch48.onnx",
        approx_mb=1.6,
        input_size=256,
        norm_type="esrgan",
        description="Ultra-fast 1.6 MB 2× upscaler for crisp photos & UI/sprites.",
        category="upscale",
        scale=2,
    ),
    "upscale-lite-4x": AIModelSpec(
        id="upscale-lite-4x",
        name="Upscayl Lite 4×",
        filename="upscayl-lite-4x.onnx",
        url="https://huggingface.co/huggingworld/onnx-image-models/resolve/main/upscayl-lite-4x.onnx",
        approx_mb=4.6,
        input_size=256,
        norm_type="esrgan",
        description="Compact 4.6 MB 4× super-resolution upscaler.",
        category="upscale",
        scale=4,
    ),
    "upscale-digital-art-4x": AIModelSpec(
        id="upscale-digital-art-4x",
        name="Digital Art / Sprites 4×",
        filename="upscayl-digital-art-4x.onnx",
        url="https://huggingface.co/huggingworld/onnx-image-models/resolve/main/upscayl-digital-art-4x.onnx",
        approx_mb=17.1,
        input_size=256,
        norm_type="esrgan",
        description="Clean 4× upscaler tuned for illustrations, icons & game sprites.",
        category="upscale",
        scale=4,
    ),
    "upscale-realesrgan-2x": AIModelSpec(
        id="upscale-realesrgan-2x",
        name="Real-ESRGAN x2plus",
        filename="2x-realesrgan-x2plus.onnx",
        url="https://huggingface.co/huggingworld/onnx-image-models/resolve/main/2x-realesrgan-x2plus.onnx",
        approx_mb=64.1,
        input_size=256,
        norm_type="esrgan",
        description="High-fidelity 2× RRDBNet photo upscaler.",
        category="upscale",
        scale=2,
    ),
    "upscale-realesrgan-4x": AIModelSpec(
        id="upscale-realesrgan-4x",
        name="Real-ESRGAN x4plus",
        filename="RealESRGAN_x4plus.onnx",
        url="https://huggingface.co/huggingworld/onnx-image-models/resolve/main/RealESRGAN_x4plus.onnx",
        approx_mb=64.1,
        input_size=256,
        norm_type="esrgan",
        description="High-fidelity 4× RRDBNet photo upscaler.",
        category="upscale",
        scale=4,
    ),
    # --- AI Auto-Name Captioners ---
    "gemini-flash-latest": AIModelSpec(
        id="gemini-flash-latest",
        name="Gemini AI (Online)",
        filename="",
        url="",
        approx_mb=0.0,
        input_size=0,
        norm_type="gemini",
        description="Google Gemini cloud vision API (saved API key + choosable Gemini models; single-grid item naming).",
        category="caption",
        online=True,
    ),
    "florence-2-base": AIModelSpec(
        id="florence-2-base",
        name="Florence-2 Base (Recommended)",
        filename="florence2-vision-int8.onnx",
        url="https://huggingface.co/onnx-community/Florence-2-base-ft/resolve/main/onnx/vision_encoder_int8.onnx",
        approx_mb=264.4,
        input_size=768,
        norm_type="imagenet",
        description="Microsoft Florence-2 Base (INT8 ONNX) — accurate object, style & scene captions.",
        category="caption",
        prefer_cpu=True,
        extra_files=(
            (
                "florence2-embed-int8.onnx",
                "https://huggingface.co/onnx-community/Florence-2-base-ft/resolve/main/onnx/embed_tokens_int8.onnx",
                37.6,
            ),
            (
                "florence2-encoder-int8.onnx",
                "https://huggingface.co/onnx-community/Florence-2-base-ft/resolve/main/onnx/encoder_model_int8.onnx",
                41.6,
            ),
            (
                "florence2-decoder-int8.onnx",
                "https://huggingface.co/onnx-community/Florence-2-base-ft/resolve/main/onnx/decoder_model_merged_int8.onnx",
                93.6,
            ),
            (
                "florence2-tokenizer.json",
                "https://huggingface.co/onnx-community/Florence-2-base-ft/resolve/main/tokenizer.json",
                2.2,
            ),
        ),
    ),
    "smolvlm-256m": AIModelSpec(
        id="smolvlm-256m",
        name="SmolVLM-256M Instruct (VLM)",
        filename="smolvlm-256m-vision-int8.onnx",
        url="https://huggingface.co/HuggingFaceTB/SmolVLM-256M-Instruct/resolve/main/onnx/vision_encoder_int8.onnx",
        approx_mb=251.3,
        input_size=512,
        norm_type="smolvlm",
        description="HuggingFace SmolVLM-256M Instruct (INT8 ONNX) — compact multimodal vision-language naming.",
        category="caption",
        prefer_cpu=True,
        extra_files=(
            (
                "smolvlm-256m-embed-int8.onnx",
                "https://huggingface.co/HuggingFaceTB/SmolVLM-256M-Instruct/resolve/main/onnx/embed_tokens_int8.onnx",
                27.1,
            ),
            (
                "smolvlm-256m-decoder-int8.onnx",
                "https://huggingface.co/HuggingFaceTB/SmolVLM-256M-Instruct/resolve/main/onnx/decoder_model_merged_int8.onnx",
                130.9,
            ),
            (
                "smolvlm-256m-tokenizer.json",
                "https://huggingface.co/HuggingFaceTB/SmolVLM-256M-Instruct/resolve/main/tokenizer.json",
                3.4,
            ),
        ),
    ),
    "vit-gpt2-captioner": AIModelSpec(
        id="vit-gpt2-captioner",
        name="ViT-GPT2 Auto-Namer (Legacy)",
        filename="vit-gpt2-encoder-q8.onnx",
        url="https://huggingface.co/Xenova/vit-gpt2-image-captioning/resolve/main/onnx/encoder_model_quantized.onnx",
        approx_mb=233.2,
        input_size=224,
        norm_type="vit",
        description="Legacy lightweight ViT-GPT2 captioner for basic offline naming.",
        category="caption",
        prefer_cpu=True,
        extra_files=(
            (
                "vit-gpt2-decoder-q8.onnx",
                "https://huggingface.co/Xenova/vit-gpt2-image-captioning/resolve/main/onnx/decoder_model_quantized.onnx",
                149.0,
            ),
            (
                "vit-gpt2-vocab.json",
                "https://huggingface.co/Xenova/vit-gpt2-image-captioning/resolve/main/vocab.json",
                0.8,
            ),
        ),
    ),
}


def _spec_files(spec: AIModelSpec) -> list[tuple[str, str, float]]:
    if spec.online or not spec.filename:
        return []
    extra_mb = sum(ef[2] for ef in spec.extra_files)
    primary_mb = max(0.1, spec.approx_mb - extra_mb)
    return [(spec.filename, spec.url, primary_mb), *spec.extra_files]


def models_dir() -> Path:
    local_app = os.environ.get("LOCALAPPDATA")
    base = Path(local_app) / "AxPro" / "models" if local_app else Path.home() / ".axpro" / "models"
    base.mkdir(parents=True, exist_ok=True)
    return base


def model_path(model_id: str) -> Path:
    spec = AI_MODELS[model_id]
    return models_dir() / spec.filename


def wheel_cache_dir() -> Path:
    base = models_dir().parent / "wheel_cache"
    base.mkdir(parents=True, exist_ok=True)
    return base


def settings_path() -> Path:
    base = models_dir().parent
    base.mkdir(parents=True, exist_ok=True)
    return base / "settings.json"


def _read_settings() -> dict[str, Any]:
    path = settings_path()
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


DEFAULT_GEMINI_MODEL = "gemini-flash-latest"

CURATED_GEMINI_MODELS: tuple[dict[str, str], ...] = (
    {"id": "gemini-flash-latest", "name": "Gemini Flash Latest"},
    {"id": "gemini-flash-lite-latest", "name": "Gemini Flash-Lite Latest"},
    {"id": "gemini-2.5-flash", "name": "Gemini 2.5 Flash"},
    {"id": "gemini-2.5-flash-lite", "name": "Gemini 2.5 Flash-Lite"},
    {"id": "gemini-2.5-pro", "name": "Gemini 2.5 Pro"},
    {"id": "gemini-2.0-flash", "name": "Gemini 2.0 Flash"},
)


def _write_settings(data: dict[str, Any]) -> None:
    path = settings_path()
    tmp = path.with_name(f".{path.name}.tmp")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    tmp.replace(path)


def get_gemini_api_key() -> str:
    saved = str(_read_settings().get("gemini_api_key") or "").strip()
    if saved:
        return saved
    return str(os.environ.get("GEMINI_API_KEY") or "").strip()


def set_gemini_api_key(api_key: str) -> str:
    clean = api_key.strip()
    data = _read_settings()
    if clean:
        data["gemini_api_key"] = clean
    else:
        data.pop("gemini_api_key", None)
    _write_settings(data)
    return clean


def get_gemini_model() -> str:
    saved = str(_read_settings().get("gemini_model") or "").strip()
    return saved or DEFAULT_GEMINI_MODEL


def set_gemini_model(model: str) -> str:
    clean = model.strip()
    if clean.startswith("models/"):
        clean = clean[len("models/") :]
    clean = clean or DEFAULT_GEMINI_MODEL
    data = _read_settings()
    data["gemini_model"] = clean
    _write_settings(data)
    return clean


def mask_api_key(key: str) -> str:
    clean = key.strip()
    if not clean:
        return ""
    if len(clean) <= 10:
        return "*" * len(clean)
    return f"{clean[:4]}...{clean[-4:]}"


RUNTIME_KEY = "__runtime__"


class AIModelManager:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._sessions: dict[str, Any] = {}
        self._download_state: dict[str, dict[str, Any]] = {}
        self._download_control: dict[str, str] = {}  # "run" | "pause" | "cancel"
        self._download_threads: dict[str, threading.Thread] = {}
        self._runtime_installing = False
        self._runtime_error: str | None = None

    def _detect_onnxruntime(self) -> tuple[bool, list[str], str | None]:
        try:
            import onnxruntime as ort

            providers = list(ort.get_available_providers())
            # Prefer GPU acceleration (DirectML on Windows or CUDA) before CPU.
            preferred = [
                p
                for p in ("DmlExecutionProvider", "CUDAExecutionProvider", "CPUExecutionProvider")
                if p in providers
            ] or providers
            return True, preferred, getattr(ort, "__version__", None)
        except ImportError:
            return False, [], None

    def get_status(self) -> dict[str, Any]:
        rt_ok, providers, rt_ver = self._detect_onnxruntime()
        mdir = models_dir()
        gemini_key = get_gemini_api_key()
        models_out = []
        for spec in AI_MODELS.values():
            if spec.online:
                models_out.append(
                    {
                        **asdict(spec),
                        "downloaded": bool(gemini_key),
                        "disk_bytes": 0,
                        "loaded": False,
                        "download": {},
                    }
                )
                continue
            files = _spec_files(spec)
            downloaded = all((mdir / fn).is_file() and (mdir / fn).stat().st_size > 100 for fn, _, _ in files)
            disk_bytes = sum((mdir / fn).stat().st_size for fn, _, _ in files if (mdir / fn).is_file())
            with self._lock:
                dl = dict(self._download_state.get(spec.id, {}))
                loaded = any(k == spec.id or k.startswith(f"{spec.id}:") for k in self._sessions)
            if not dl and not downloaded:
                partial_bytes = disk_bytes + sum(
                    (mdir / f".{fn}.part").stat().st_size
                    for fn, _, _ in files
                    if (mdir / f".{fn}.part").is_file()
                )
                if partial_bytes > 0:
                    est_total = int(spec.approx_mb * 1024 * 1024)
                    dl = {
                        "status": "paused",
                        "active": False,
                        "progress": round(min(0.99, partial_bytes / max(1, est_total)), 4),
                        "downloaded_bytes": partial_bytes,
                        "total_bytes": est_total,
                        "error": None,
                    }
            models_out.append(
                {
                    **asdict(spec),
                    "downloaded": downloaded,
                    "disk_bytes": disk_bytes if downloaded else 0,
                    "loaded": loaded,
                    "download": dl,
                }
            )
        with self._lock:
            rt_dl = dict(self._download_state.get(RUNTIME_KEY, {}))
        manifest_path = wheel_cache_dir() / "runtime_manifest.json"
        if not rt_dl and not rt_ok and manifest_path.is_file():
            try:
                manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
                wheels = manifest.get("wheels", [])
                total_b = sum(int(w.get("size") or 0) for w in wheels)
                dl_b = 0
                for w in wheels:
                    wf = wheel_cache_dir() / str(w["filename"])
                    wp = wheel_cache_dir() / f".{w['filename']}.part"
                    if wf.is_file():
                        dl_b += wf.stat().st_size
                    elif wp.is_file():
                        dl_b += wp.stat().st_size
                if dl_b > 0:
                    rt_dl = {
                        "status": "paused",
                        "active": False,
                        "progress": round(min(0.99, dl_b / max(1, total_b)), 4),
                        "downloaded_bytes": dl_b,
                        "total_bytes": total_b,
                        "stage": "Paused",
                        "error": None,
                    }
            except Exception:
                pass

        return {
            "runtime_installed": rt_ok,
            "runtime_version": rt_ver,
            "providers": providers,
            "active_provider": providers[0] if providers else None,
            "runtime_installing": self._runtime_installing,
            "runtime_error": self._runtime_error,
            "runtime_download": rt_dl,
            "models_dir": str(mdir),
            "gemini_configured": bool(gemini_key),
            "gemini_key_masked": mask_api_key(gemini_key),
            "gemini_model": get_gemini_model(),
            "gemini_models": list(CURATED_GEMINI_MODELS),
            "models": models_out,
        }

    def start_runtime_install_async(
        self,
        prefer_gpu: bool = True,
        progress_cb: Callable[[dict[str, Any]], None] | None = None,
        done_cb: Callable[[], None] | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            existing = self._download_threads.get(RUNTIME_KEY)
            if existing is not None and existing.is_alive():
                self._download_control[RUNTIME_KEY] = "run"
                return self.get_status()
            self._runtime_installing = True
            self._runtime_error = None
            self._download_control[RUNTIME_KEY] = "run"
            t = threading.Thread(
                target=self._run_runtime_install_worker,
                args=(prefer_gpu, progress_cb, done_cb),
                daemon=True,
            )
            self._download_threads[RUNTIME_KEY] = t
            t.start()
        return self.get_status()

    def pause_runtime_install(self) -> dict[str, Any]:
        with self._lock:
            self._download_control[RUNTIME_KEY] = "pause"
            cur = self._download_state.get(RUNTIME_KEY)
            if cur and cur.get("status") == "downloading":
                cur["status"] = "paused"
                cur["active"] = False
                cur["stage"] = "Paused"
        return self.get_status()

    def cancel_runtime_install(self) -> dict[str, Any]:
        with self._lock:
            self._download_control[RUNTIME_KEY] = "cancel"
            t = self._download_threads.get(RUNTIME_KEY)
            running = t is not None and t.is_alive()
            if not running:
                shutil.rmtree(wheel_cache_dir(), ignore_errors=True)
                self._runtime_installing = False
                self._runtime_error = None
                self._download_state[RUNTIME_KEY] = {
                    "status": "idle",
                    "active": False,
                    "progress": 0.0,
                    "downloaded_bytes": 0,
                    "total_bytes": 0,
                    "stage": "",
                    "error": None,
                }
        return self.get_status()

    def _emit_runtime_state(
        self,
        state: dict[str, Any],
        progress_cb: Callable[[dict[str, Any]], None] | None,
    ) -> None:
        with self._lock:
            self._download_state[RUNTIME_KEY] = state
        if progress_cb:
            progress_cb({"model_id": RUNTIME_KEY, **state})

    @staticmethod
    def _subprocess_flags() -> int:
        return int(getattr(subprocess, "CREATE_NO_WINDOW", 0)) if sys.platform == "win32" else 0

    @staticmethod
    def _parse_pip_report_json(raw: str) -> dict[str, Any]:
        text = raw.strip()
        start = text.find("{")
        if start < 0:
            raise ValueError("pip did not emit JSON report data")
        return json.loads(text[start:])

    @staticmethod
    def _ensure_pip_available() -> None:
        flags = int(getattr(subprocess, "CREATE_NO_WINDOW", 0)) if sys.platform == "win32" else 0
        probe = subprocess.run(
            [sys.executable, "-m", "pip", "--version"],
            capture_output=True,
            text=True,
            timeout=15,
            creationflags=flags,
        )
        if probe.returncode == 0:
            return
        local_uv = Path(sys.executable).resolve().parent.parent.parent / "bin" / "uv.exe"
        if local_uv.is_file():
            uv_res = subprocess.run(
                [str(local_uv), "pip", "install", "--python", sys.executable, "pip"],
                capture_output=True,
                text=True,
                timeout=120,
                creationflags=flags,
            )
            if uv_res.returncode == 0:
                return
        subprocess.run(
            [sys.executable, "-m", "ensurepip", "--upgrade"],
            capture_output=True,
            text=True,
            timeout=60,
            creationflags=flags,
        )

    def _resolve_runtime_wheels(self, prefer_gpu: bool) -> tuple[str, list[dict[str, Any]]]:
        wdir = wheel_cache_dir()
        manifest_path = wdir / "runtime_manifest.json"
        if manifest_path.is_file():
            try:
                cached = json.loads(manifest_path.read_text(encoding="utf-8"))
                if cached.get("wheels"):
                    return str(cached["pkg"]), list(cached["wheels"])
            except Exception:
                pass

        self._ensure_pip_available()
        flags = self._subprocess_flags()
        candidates = (
            ["onnxruntime-directml", "onnxruntime"]
            if (prefer_gpu and sys.platform == "win32")
            else ["onnxruntime"]
        )
        last_err = "Failed to resolve ONNX Runtime wheels"
        for pkg in candidates:
            report_file = wdir / f".pip_report_{pkg}.json"
            try:
                report_file.unlink(missing_ok=True)
                proc = subprocess.run(
                    [
                        sys.executable,
                        "-m",
                        "pip",
                        "install",
                        "--dry-run",
                        "--quiet",
                        "--no-input",
                        "--disable-pip-version-check",
                        "--report",
                        str(report_file),
                        pkg,
                    ],
                    capture_output=True,
                    text=True,
                    timeout=120,
                    creationflags=flags,
                )
                if proc.returncode != 0:
                    last_err = (proc.stderr or proc.stdout or last_err)[-500:]
                    continue
                raw_report = (
                    report_file.read_text(encoding="utf-8")
                    if report_file.is_file()
                    else (proc.stdout or "")
                )
                if not raw_report.strip():
                    last_err = f"pip returned an empty report for {pkg}: {(proc.stderr or '')[-300:]}"
                    continue
                report = self._parse_pip_report_json(raw_report)
            except Exception as exc:
                last_err = f"{pkg}: {exc}"
                continue
            finally:
                try:
                    report_file.unlink(missing_ok=True)
                except Exception:
                    pass

            wheels: list[dict[str, Any]] = []
            for item in report.get("install", []):
                dl_info = item.get("download_info", {})
                url = dl_info.get("url")
                if not url:
                    continue
                fname = url.rsplit("/", 1)[-1].split("?", 1)[0]
                size = int(dl_info.get("archive_info", {}).get("size") or 0)
                wheels.append({"url": url, "filename": fname, "size": size})
            if wheels:
                manifest_path.write_text(
                    json.dumps({"pkg": pkg, "wheels": wheels}, indent=2),
                    encoding="utf-8",
                )
                return pkg, wheels
        raise RuntimeError(last_err)

    def _run_runtime_install_worker(
        self,
        prefer_gpu: bool,
        progress_cb: Callable[[dict[str, Any]], None] | None,
        done_cb: Callable[[], None] | None,
    ) -> None:
        wdir = wheel_cache_dir()
        try:
            self._emit_runtime_state(
                {
                    "status": "downloading",
                    "active": True,
                    "progress": 0.02,
                    "downloaded_bytes": 0,
                    "total_bytes": 38 * 1024 * 1024,
                    "stage": "Resolving packages...",
                    "error": None,
                },
                progress_cb,
            )

            pkg, wheels = self._resolve_runtime_wheels(prefer_gpu)
            total_all = sum(int(w.get("size") or 0) for w in wheels) or (38 * 1024 * 1024)

            with self._lock:
                ctrl = self._download_control.get(RUNTIME_KEY, "run")
            if ctrl == "cancel":
                shutil.rmtree(wdir, ignore_errors=True)
                self._emit_runtime_state(
                    {
                        "status": "idle",
                        "active": False,
                        "progress": 0.0,
                        "downloaded_bytes": 0,
                        "total_bytes": 0,
                        "stage": "",
                        "error": None,
                    },
                    progress_cb,
                )
                return
            if ctrl == "pause":
                self._emit_runtime_state(
                    {
                        "status": "paused",
                        "active": False,
                        "progress": 0.02,
                        "downloaded_bytes": 0,
                        "total_bytes": total_all,
                        "stage": "Paused",
                        "error": None,
                    },
                    progress_cb,
                )
                return

            completed_before = 0
            for w in wheels:
                wname = str(w["filename"])
                wdest = wdir / wname
                est_w = int(w.get("size") or 0) or (1024 * 1024)
                if wdest.is_file():
                    completed_before += wdest.stat().st_size
                    continue

                def _on_wheel_prog(dl_bytes: int, _wtotal: int, name: str = wname, base_done: int = completed_before) -> None:
                    overall_dl = base_done + dl_bytes
                    pct = round(min(0.95, overall_dl / max(1, total_all)), 4)
                    self._emit_runtime_state(
                        {
                            "status": "downloading",
                            "active": True,
                            "progress": pct,
                            "downloaded_bytes": overall_dl,
                            "total_bytes": total_all,
                            "stage": f"Downloading {name.split('-')[0]}...",
                            "error": None,
                        },
                        progress_cb,
                    )

                outcome, last_bytes = self._download_file_resumable(
                    RUNTIME_KEY,
                    str(w["url"]),
                    wdest,
                    est_total=est_w,
                    on_progress=_on_wheel_prog,
                )
                if outcome == "paused":
                    overall_dl = completed_before + last_bytes
                    self._emit_runtime_state(
                        {
                            "status": "paused",
                            "active": False,
                            "progress": round(min(0.95, overall_dl / max(1, total_all)), 4),
                            "downloaded_bytes": overall_dl,
                            "total_bytes": total_all,
                            "stage": "Paused",
                            "error": None,
                        },
                        progress_cb,
                    )
                    return
                if outcome == "cancelled":
                    shutil.rmtree(wdir, ignore_errors=True)
                    self._emit_runtime_state(
                        {
                            "status": "idle",
                            "active": False,
                            "progress": 0.0,
                            "downloaded_bytes": 0,
                            "total_bytes": 0,
                            "stage": "",
                            "error": None,
                        },
                        progress_cb,
                    )
                    return
                completed_before += wdest.stat().st_size

            self._emit_runtime_state(
                {
                    "status": "downloading",
                    "active": True,
                    "progress": 0.97,
                    "downloaded_bytes": total_all,
                    "total_bytes": total_all,
                    "stage": f"Installing {pkg}...",
                    "error": None,
                },
                progress_cb,
            )

            proc = subprocess.run(
                [sys.executable, "-m", "pip", "install", "--no-index", "--find-links", str(wdir), pkg],
                capture_output=True,
                text=True,
                timeout=300,
                creationflags=self._subprocess_flags(),
            )
            if proc.returncode != 0:
                raise RuntimeError((proc.stderr or proc.stdout or "pip install failed")[-600:])

            shutil.rmtree(wdir, ignore_errors=True)
            self._emit_runtime_state(
                {
                    "status": "completed",
                    "active": False,
                    "progress": 1.0,
                    "downloaded_bytes": total_all,
                    "total_bytes": total_all,
                    "stage": "Ready",
                    "error": None,
                },
                progress_cb,
            )
        except Exception as exc:
            self._runtime_error = str(exc)
            self._emit_runtime_state(
                {
                    "status": "error",
                    "active": False,
                    "progress": 0.0,
                    "downloaded_bytes": 0,
                    "total_bytes": 0,
                    "stage": "Failed",
                    "error": str(exc),
                },
                progress_cb,
            )
        finally:
            with self._lock:
                self._runtime_installing = False
            if done_cb:
                done_cb()

    def install_runtime(self, prefer_gpu: bool = True) -> dict[str, Any]:
        self._run_runtime_install_worker(prefer_gpu, None, None)
        return self.get_status()

    def start_download_async(
        self,
        model_id: str,
        progress_cb: Callable[[dict[str, Any]], None] | None = None,
        done_cb: Callable[[], None] | None = None,
    ) -> dict[str, Any]:
        if model_id not in AI_MODELS:
            raise ValueError(f"Unknown AI model: {model_id}")
        if AI_MODELS[model_id].online:
            raise ValueError(f"Model '{model_id}' is an online API model and needs no local download.")
        with self._lock:
            existing = self._download_threads.get(model_id)
            if existing is not None and existing.is_alive():
                self._download_control[model_id] = "run"
                return self.get_status()

            self._download_control[model_id] = "run"
            t = threading.Thread(
                target=self._run_download_worker,
                args=(model_id, progress_cb, done_cb),
                daemon=True,
            )
            self._download_threads[model_id] = t
            t.start()
        return self.get_status()

    def pause_download(self, model_id: str) -> dict[str, Any]:
        with self._lock:
            self._download_control[model_id] = "pause"
            cur = self._download_state.get(model_id)
            if cur and cur.get("status") == "downloading":
                cur["status"] = "paused"
                cur["active"] = False
        return self.get_status()

    def cancel_download(self, model_id: str) -> dict[str, Any]:
        with self._lock:
            self._download_control[model_id] = "cancel"
            t = self._download_threads.get(model_id)
            running = t is not None and t.is_alive()
            if not running and model_id in AI_MODELS:
                mdir = models_dir()
                for fn, _, _ in _spec_files(AI_MODELS[model_id]):
                    part = mdir / f".{fn}.part"
                    if part.exists():
                        part.unlink(missing_ok=True)
                self._download_state[model_id] = {
                    "status": "idle",
                    "active": False,
                    "progress": 0.0,
                    "downloaded_bytes": 0,
                    "total_bytes": 0,
                    "error": None,
                }
        return self.get_status()

    def _run_download_worker(
        self,
        model_id: str,
        progress_cb: Callable[[dict[str, Any]], None] | None,
        done_cb: Callable[[], None] | None,
    ) -> None:
        try:
            self.download_model(model_id, progress_cb=progress_cb)
        except Exception:
            pass
        finally:
            if done_cb:
                done_cb()

    def _download_file_resumable(
        self,
        ctrl_key: str,
        url: str,
        dest: Path,
        est_total: int,
        on_progress: Callable[[int, int], None] | None = None,
    ) -> tuple[str, int]:
        """Download URL to dest with HTTP Range resume, pause, and cancel support."""
        tmp = dest.with_name(f".{dest.name}.part")
        existing_bytes = tmp.stat().st_size if tmp.is_file() else 0

        headers = {"User-Agent": "AxPro/0.4"}
        if existing_bytes > 0:
            headers["Range"] = f"bytes={existing_bytes}-"
        req = urllib.request.Request(url, headers=headers)

        with urllib.request.urlopen(req, timeout=60) as resp:
            status_code = getattr(resp, "status", 200)
            hdr_len = int(resp.headers.get("Content-Length") or 0)
            if status_code == 206 and existing_bytes > 0:
                mode = "ab"
                downloaded = existing_bytes
                content_range = resp.headers.get("Content-Range", "")
                if "/" in content_range and content_range.rsplit("/", 1)[-1].isdigit():
                    expected_total = int(content_range.rsplit("/", 1)[-1])
                else:
                    expected_total = (existing_bytes + hdr_len) if hdr_len > 0 else 0
                total = expected_total or est_total
            else:
                mode = "wb"
                downloaded = 0
                expected_total = hdr_len
                total = expected_total or est_total

            if on_progress:
                on_progress(downloaded, total)

            with tmp.open(mode) as f:
                while True:
                    with self._lock:
                        ctrl = self._download_control.get(ctrl_key, "run")
                    if ctrl == "pause":
                        return "paused", downloaded
                    if ctrl == "cancel":
                        f.close()
                        tmp.unlink(missing_ok=True)
                        return "cancelled", 0

                    chunk = resp.read(128 * 1024)
                    if not chunk:
                        break
                    f.write(chunk)
                    downloaded += len(chunk)
                    if on_progress:
                        on_progress(downloaded, total)

        if expected_total > 0 and downloaded < expected_total:
            raise IOError(
                f"Incomplete download for {dest.name}: received {downloaded} of {expected_total} bytes (click Resume)"
            )

        tmp.replace(dest)
        return "completed", dest.stat().st_size

    def download_model(
        self,
        model_id: str,
        progress_cb: Callable[[dict[str, Any]], None] | None = None,
    ) -> Path:
        if model_id not in AI_MODELS:
            raise ValueError(f"Unknown AI model: {model_id}")
        if AI_MODELS[model_id].online:
            raise ValueError(f"Model '{model_id}' is an online API model and needs no local download.")
        spec = AI_MODELS[model_id]
        mdir = models_dir()
        files = _spec_files(spec)
        primary_dest = mdir / spec.filename
        est_total = int(spec.approx_mb * 1024 * 1024)

        all_ready = all((mdir / fn).is_file() and (mdir / fn).stat().st_size > 100 for fn, _, _ in files)
        if all_ready:
            total_disk = sum((mdir / fn).stat().st_size for fn, _, _ in files)
            with self._lock:
                self._download_state[model_id] = {
                    "status": "completed",
                    "active": False,
                    "progress": 1.0,
                    "downloaded_bytes": total_disk,
                    "total_bytes": total_disk,
                    "error": None,
                }
            return primary_dest

        def _current_partial_bytes() -> int:
            total_b = 0
            for fn, _, _ in files:
                fp = mdir / fn
                pp = mdir / f".{fn}.part"
                if fp.is_file():
                    total_b += fp.stat().st_size
                elif pp.is_file():
                    total_b += pp.stat().st_size
            return total_b

        existing_bytes = _current_partial_bytes()
        with self._lock:
            self._download_control[model_id] = "run"
            self._download_state[model_id] = {
                "status": "downloading",
                "active": True,
                "progress": round(min(0.99, existing_bytes / max(1, est_total)), 4) if existing_bytes else 0.0,
                "downloaded_bytes": existing_bytes,
                "total_bytes": est_total,
                "error": None,
            }
        if progress_cb:
            progress_cb({"model_id": model_id, **self._download_state[model_id]})

        try:
            completed_before = 0
            for fn, url, f_mb in files:
                fdest = mdir / fn
                if fdest.is_file() and fdest.stat().st_size > 100:
                    completed_before += fdest.stat().st_size
                    continue

                f_est = max(1024, int(f_mb * 1024 * 1024))

                def _on_prog(downloaded: int, _ftotal: int, base_done: int = completed_before) -> None:
                    overall_dl = base_done + downloaded
                    pct = round(min(0.999, overall_dl / max(1, est_total)), 4)
                    state = {
                        "status": "downloading",
                        "active": True,
                        "progress": pct,
                        "downloaded_bytes": overall_dl,
                        "total_bytes": est_total,
                        "error": None,
                    }
                    with self._lock:
                        self._download_state[model_id] = state
                    if progress_cb:
                        progress_cb({"model_id": model_id, **state})

                outcome, dl_bytes = self._download_file_resumable(
                    model_id,
                    url,
                    fdest,
                    est_total=f_est,
                    on_progress=_on_prog,
                )
                if outcome == "paused":
                    overall_dl = completed_before + dl_bytes
                    state = {
                        "status": "paused",
                        "active": False,
                        "progress": round(min(0.999, overall_dl / max(1, est_total)), 4),
                        "downloaded_bytes": overall_dl,
                        "total_bytes": est_total,
                        "error": None,
                    }
                    with self._lock:
                        self._download_state[model_id] = state
                    if progress_cb:
                        progress_cb({"model_id": model_id, **state})
                    return fdest
                if outcome == "cancelled":
                    for cfn, _, _ in files:
                        (mdir / f".{cfn}.part").unlink(missing_ok=True)
                    state = {
                        "status": "idle",
                        "active": False,
                        "progress": 0.0,
                        "downloaded_bytes": 0,
                        "total_bytes": 0,
                        "error": None,
                    }
                    with self._lock:
                        self._download_state[model_id] = state
                    if progress_cb:
                        progress_cb({"model_id": model_id, **state})
                    return fdest
                completed_before += fdest.stat().st_size

            total_disk = sum((mdir / fn).stat().st_size for fn, _, _ in files if (mdir / fn).is_file())
            done_state = {
                "status": "completed",
                "active": False,
                "progress": 1.0,
                "downloaded_bytes": total_disk,
                "total_bytes": total_disk,
                "error": None,
            }
            with self._lock:
                self._download_state[model_id] = done_state
            if progress_cb:
                progress_cb({"model_id": model_id, **done_state})
            return primary_dest
        except Exception as exc:
            part_size = _current_partial_bytes()
            err_state = {
                "status": "error",
                "active": False,
                "progress": round(min(0.99, part_size / max(1, est_total)), 4) if part_size else 0.0,
                "downloaded_bytes": part_size,
                "total_bytes": est_total,
                "error": str(exc),
            }
            with self._lock:
                self._download_state[model_id] = err_state
            if progress_cb:
                progress_cb({"model_id": model_id, **err_state})
            raise

    def get_session(self, model_id: str, filename_override: str | None = None) -> tuple[Any, AIModelSpec]:
        if model_id not in AI_MODELS:
            raise ValueError(f"Unknown AI model: {model_id}")
        if AI_MODELS[model_id].online:
            raise ValueError(f"Model '{model_id}' is an online API model and needs no local download.")
        rt_ok, providers, _ = self._detect_onnxruntime()
        if not rt_ok:
            raise RuntimeError(
                "ONNX Runtime is not installed yet. Click 'Install AI Runtime' in the AI panel."
            )
        spec = AI_MODELS[model_id]
        target_name = filename_override or spec.filename
        dest = models_dir() / target_name
        if not dest.is_file():
            raise FileNotFoundError(
                f"Model '{model_id}' is not downloaded yet. Click 'Download' first (~{spec.approx_mb} MB)."
            )

        cache_key = f"{model_id}:{target_name}" if filename_override else model_id
        with self._lock:
            if cache_key in self._sessions:
                return self._sessions[cache_key], spec

            import onnxruntime as ort

            opts = ort.SessionOptions()
            opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
            target_providers = ["CPUExecutionProvider"] if spec.prefer_cpu else providers
            try:
                session = ort.InferenceSession(str(dest), sess_options=opts, providers=target_providers)
            except Exception:
                try:
                    session = ort.InferenceSession(
                        str(dest), sess_options=opts, providers=["CPUExecutionProvider"]
                    )
                except Exception as cpu_exc:
                    if "INVALID_PROTOBUF" in str(cpu_exc) or "Protobuf parsing failed" in str(cpu_exc):
                        dest.unlink(missing_ok=True)
                        self._download_state.pop(model_id, None)
                        raise RuntimeError(
                            f"Model file '{dest.name}' was incomplete/corrupted and was removed. Please click Download again."
                        ) from cpu_exc
                    raise
            self._sessions[cache_key] = session
            return session, spec

    def unload_all(self) -> None:
        with self._lock:
            self._sessions.clear()

    def delete_model(self, model_id: str) -> dict[str, Any]:
        """Unload cached sessions for model_id and delete its downloaded and partial files."""
        import gc

        if model_id not in AI_MODELS:
            raise ValueError(f"Unknown AI model: {model_id}")
        if AI_MODELS[model_id].online:
            raise ValueError(f"Model '{model_id}' is an online API model and needs no local download.")

        spec = AI_MODELS[model_id]
        if spec.online:
            raise ValueError(f"Model '{model_id}' is an online API model and cannot be deleted from disk.")
        with self._lock:
            self._download_control[model_id] = "cancel"
            for key in [k for k in self._sessions if k == model_id or k.startswith(f"{model_id}:")]:
                self._sessions.pop(key, None)
            self._download_state.pop(model_id, None)

        gc.collect()
        mdir = models_dir()
        for fn, _, _ in _spec_files(spec):
            for candidate in (mdir / fn, mdir / f".{fn}.part"):
                if candidate.exists():
                    candidate.unlink()

        return self.get_status()


def prepare_onnx_input(rgb_uint8: np.ndarray, spec: AIModelSpec) -> np.ndarray:
    """Resize and normalize an RGB uint8 image into NCHW float32 tensor for ONNX inference."""
    import cv2

    size = spec.input_size
    resized = cv2.resize(rgb_uint8, (size, size), interpolation=cv2.INTER_LINEAR).astype(np.float32)
    max_val = float(np.max(resized))
    resized = resized / (max_val if max_val > 0.0 else 255.0)
    if spec.id == "isnet-general-use":
        mean = np.array([0.5, 0.5, 0.5], dtype=np.float32)
        std = np.array([1.0, 1.0, 1.0], dtype=np.float32)
    else:
        mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
        std = np.array([0.229, 0.224, 0.225], dtype=np.float32)

    norm = (resized - mean) / std
    nchw = np.transpose(norm, (2, 0, 1))[None, :, :, :]
    return nchw.astype(np.float32)


ai_manager = AIModelManager()
