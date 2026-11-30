from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass, field
import io
import os
from pathlib import Path
import re
import threading
from typing import Any, Callable
import uuid

from PIL import Image, ImageOps

from core.codecs import EXPORT_FORMATS, _build_save_kwargs, _prepare_for_export, resize_image
from core.plugin_loader import ToolContext
from tools.ai_autoname import caption_pil_image
from tools.ai_upscale import ai_upscale_tool
from tools.bg_remove_ai import bg_remove_ai_tool
from tools.bg_remove_parametric import bg_remove_parametric_tool
from tools.trim_pad import trim_pad_tool

SUPPORTED_INPUT_EXTS = {
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".avif",
    ".heic",
    ".heif",
    ".jxl",
    ".tif",
    ".tiff",
    ".bmp",
    ".gif",
    ".ico",
    ".tga",
}


@dataclass
class BatchJobConfig:
    paths: list[str] = field(default_factory=list)
    input_dir: str | None = None
    recursive: bool = False
    output_dir: str = ""
    format: str = "webp"
    quality: int = 88
    lossless: bool = False
    matte_color: str = "#ffffff"
    strip_metadata: bool = False
    dpi: int | None = None
    resize_mode: str = "none"  # "none" | "max_dim" | "width" | "height" | "scale_pct"
    resize_value: int = 1024
    preset: str = "none"  # "none" | "trim_alpha" | "pad_square" | "pad_pow2" | "bg_remove_parametric" | "bg_remove_ai"
    ai_model_id: str = "isnet-general-use"
    caption_model_id: str | None = None
    gemini_model: str | None = None
    rename_template: str = "{stem}"


def _collect_input_files(cfg: BatchJobConfig) -> list[Path]:
    found: list[Path] = []
    seen: set[str] = set()

    for raw in cfg.paths:
        p = Path(raw)
        if p.is_file() and p.suffix.lower() in SUPPORTED_INPUT_EXTS:
            key = str(p.resolve()).lower()
            if key not in seen:
                seen.add(key)
                found.append(p)

    if cfg.input_dir:
        d = Path(cfg.input_dir)
        if d.is_dir():
            it = d.rglob("*") if cfg.recursive else d.iterdir()
            for p in sorted(it):
                if p.is_file() and p.suffix.lower() in SUPPORTED_INPUT_EXTS:
                    key = str(p.resolve()).lower()
                    if key not in seen:
                        seen.add(key)
                        found.append(p)

    return found


def _format_output_stem(
    template: str,
    src: Path,
    index: int,
    width: int,
    height: int,
    ext: str,
    ai_name: str | None = None,
) -> str:
    tpl = template.strip() or "{stem}"
    out = tpl.replace("{stem}", src.stem)
    out = out.replace("{ext}", ext)
    out = out.replace("{width}", str(width))
    out = out.replace("{height}", str(height))
    if ai_name is not None:
        out = out.replace("{ai_name}", ai_name)
    out = re.sub(
        r"\{index(?::0?(\d+)d)?\}",
        lambda m: f"{index:0{int(m.group(1))}d}" if m.group(1) else str(index),
        out,
    )
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", out).strip().strip(".")
    return cleaned or src.stem


def _apply_preset(img: Image.Image, src: Path, cfg: BatchJobConfig) -> Image.Image:
    if cfg.preset == "none":
        return img
    if cfg.preset in ("trim_alpha", "pad_square", "pad_pow2"):
        res = trim_pad_tool(
            ToolContext(
                image=img,
                source_path=src,
                params={"mode": cfg.preset, "trim_before_pad": True},
                preview=False,
            )
        )
        return res.image or img
    if cfg.preset == "bg_remove_parametric":
        res = bg_remove_parametric_tool(
            ToolContext(
                image=img,
                source_path=src,
                params={"bg_mode": "auto_border", "trim": False},
                preview=False,
            )
        )
        return res.image or img
    if cfg.preset == "bg_remove_ai":
        res = bg_remove_ai_tool(
            ToolContext(
                image=img,
                source_path=src,
                params={"model_id": cfg.ai_model_id, "decontaminate": True, "trim": False},
                preview=False,
            )
        )
        return res.image or img
    if cfg.preset in ("ai_upscale_2x", "ai_upscale_4x"):
        mid = "upscale-span-2x" if cfg.preset == "ai_upscale_2x" else "upscale-lite-4x"
        res = ai_upscale_tool(
            ToolContext(
                image=img,
                source_path=src,
                params={"model_id": mid, "tile_size": "256", "tile_overlap": 16, "preserve_alpha": True},
                preview=False,
            )
        )
        return res.image or img
    return img


class BatchJobManager:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._jobs: dict[str, dict[str, Any]] = {}
        self._cancel_flags: dict[str, threading.Event] = {}

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return dict(job) if job else None

    def cancel_job(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            flag = self._cancel_flags.get(job_id)
            if flag is not None:
                flag.set()
            job = self._jobs.get(job_id)
            if job and job["status"] == "running":
                job["status"] = "cancelling"
            return dict(job) if job else None

    def start_job(
        self,
        cfg: BatchJobConfig,
        progress_cb: Callable[[dict[str, Any]], None] | None = None,
    ) -> dict[str, Any]:
        files = _collect_input_files(cfg)
        if not files:
            raise ValueError("No supported image files found for batch processing.")

        fmt_key = cfg.format.lower()
        if fmt_key == "jpeg":
            fmt_key = "jpg"
        elif fmt_key == "heif":
            fmt_key = "heic"
        elif fmt_key == "tif":
            fmt_key = "tiff"
        spec = EXPORT_FORMATS.get(fmt_key)
        if spec is None:
            raise ValueError(f"Unsupported output format: {cfg.format}")

        if cfg.output_dir.strip():
            out_dir = Path(cfg.output_dir.strip())
        else:
            base_parent = Path(cfg.input_dir) if cfg.input_dir else files[0].parent
            out_dir = base_parent / f"axpro_batch_{spec.default_ext}"
        out_dir.mkdir(parents=True, exist_ok=True)

        job_id = uuid.uuid4().hex[:10]
        cancel_ev = threading.Event()
        job_state: dict[str, Any] = {
            "job_id": job_id,
            "status": "running",
            "total": len(files),
            "completed": 0,
            "succeeded": 0,
            "failed": 0,
            "progress": 0.0,
            "output_dir": str(out_dir),
            "current_file": "",
            "outputs": [],
            "errors": [],
        }

        with self._lock:
            self._jobs[job_id] = job_state
            self._cancel_flags[job_id] = cancel_ev

        def _emit() -> None:
            if progress_cb:
                with self._lock:
                    snap = dict(self._jobs[job_id])
                progress_cb(snap)

        def _worker() -> None:
            needs_onnx = (
                cfg.preset in ("bg_remove_ai", "ai_upscale_2x", "ai_upscale_4x")
                or "{ai_name}" in cfg.rename_template
            )
            workers = 1 if needs_onnx else min(4, max(2, os.cpu_count() or 2))
            used_names: set[str] = set()
            name_lock = threading.Lock()

            def _run_one(idx: int, src: Path) -> tuple[str | None, str | None]:
                if cancel_ev.is_set():
                    return None, None
                try:
                    with Image.open(src) as im:
                        source_info = dict(im.info)
                        work = ImageOps.exif_transpose(im)
                        if work is im:
                            work = im.copy()

                    work = _apply_preset(work, src, cfg)
                    work = resize_image(work, cfg.resize_mode, cfg.resize_value)
                    prepared = _prepare_for_export(work, spec, matte_color=cfg.matte_color)
                    save_kwargs = _build_save_kwargs(
                        spec=spec,
                        img_size=prepared.size,
                        source_info=source_info,
                        quality=cfg.quality,
                        lossless=cfg.lossless,
                        strip_metadata=cfg.strip_metadata,
                    )
                    if cfg.dpi and cfg.dpi > 0:
                        save_kwargs["dpi"] = (cfg.dpi, cfg.dpi)

                    buf = io.BytesIO()
                    try:
                        prepared.save(buf, format=spec.pillow_format, **save_kwargs)
                    except Exception:
                        save_kwargs.pop("exif", None)
                        save_kwargs.pop("icc_profile", None)
                        buf = io.BytesIO()
                        prepared.save(buf, format=spec.pillow_format, **save_kwargs)

                    ai_name = None
                    if "{ai_name}" in cfg.rename_template:
                        _, ai_name = caption_pil_image(
                            prepared,
                            model_id=cfg.caption_model_id,
                            gemini_model=cfg.gemini_model,
                        )

                    stem = _format_output_stem(
                        cfg.rename_template,
                        src,
                        index=idx + 1,
                        width=prepared.width,
                        height=prepared.height,
                        ext=spec.default_ext,
                        ai_name=ai_name,
                    )
                    with name_lock:
                        cand = stem
                        n = 2
                        while cand.lower() in used_names:
                            cand = f"{stem}_{n}"
                            n += 1
                        used_names.add(cand.lower())

                    out_path = out_dir / f"{cand}.{spec.default_ext}"
                    tmp_path = out_path.with_name(f".{out_path.name}.axpro_tmp")
                    tmp_path.write_bytes(buf.getvalue())
                    tmp_path.replace(out_path)
                    return str(out_path), None
                except Exception as exc:
                    return None, f"{src.name}: {exc}"

            try:
                with ThreadPoolExecutor(max_workers=workers) as pool:
                    futures = [pool.submit(_run_one, idx, src) for idx, src in enumerate(files)]
                    for idx, fut in enumerate(futures):
                        if cancel_ev.is_set():
                            break
                        out_p, err_msg = fut.result()
                        with self._lock:
                            j = self._jobs[job_id]
                            j["completed"] += 1
                            j["current_file"] = files[idx].name
                            j["progress"] = round(j["completed"] / max(1, j["total"]), 4)
                            if out_p:
                                j["succeeded"] += 1
                                j["outputs"].append(out_p)
                            elif err_msg:
                                j["failed"] += 1
                                j["errors"].append(err_msg)
                        _emit()

                with self._lock:
                    j = self._jobs[job_id]
                    j["status"] = "cancelled" if cancel_ev.is_set() else "completed"
                    j["current_file"] = ""
                _emit()
            except Exception as exc:
                with self._lock:
                    j = self._jobs[job_id]
                    j["status"] = "error"
                    j["errors"].append(str(exc))
                _emit()

        _emit()
        threading.Thread(target=_worker, daemon=True).start()
        return self.get_job(job_id) or job_state


batch_manager = BatchJobManager()
