from __future__ import annotations

import argparse
import asyncio
import base64
from contextlib import asynccontextmanager
from dataclasses import asdict
import io
import json
import os
import socket
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

from fastapi import FastAPI, HTTPException, Query, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image, ImageOps
from pydantic import BaseModel, Field
import uvicorn

from core.ai_models import ai_manager, set_gemini_api_key, set_gemini_model
from core.codecs import (
    SUPPORTED_PLUGINS,
    encode_export,
    inspect_image,
    list_export_formats,
    render_png_bytes,
)
from core.plugin_loader import ToolContext, ToolRegistry
from tools.ai_autoname import (
    ai_autoname_tool,
    autoname_regions,
    caption_pil_image,
    fetch_live_gemini_models,
)
from tools.ai_upscale import ai_upscale_tool
from tools.batch_convert import BatchJobConfig, batch_manager
from tools.bg_remove_ai import bg_remove_ai_tool
from tools.bg_remove_parametric import bg_remove_parametric_tool
from tools.separate_items import separate_items_tool
from tools.sheet_packer import sheet_packer_tool
from tools.trim_pad import trim_pad_tool

ENGINE_ROOT = Path(__file__).resolve().parent
registry = ToolRegistry(plugins_dir=ENGINE_ROOT / "plugins")
registry.register_builtin(bg_remove_parametric_tool)
registry.register_builtin(bg_remove_ai_tool)
registry.register_builtin(ai_upscale_tool)
registry.register_builtin(ai_autoname_tool)
registry.register_builtin(separate_items_tool)
registry.register_builtin(trim_pad_tool)
registry.register_builtin(sheet_packer_tool)
registry.reload_plugins()

_ws_clients: set[WebSocket] = set()
_main_loop: asyncio.AbstractEventLoop | None = None


def _broadcast_ws(payload_dict: dict[str, Any]) -> None:
    if _main_loop is None or not _ws_clients:
        return
    payload = json.dumps(payload_dict)

    async def _broadcast() -> None:
        dead: list[WebSocket] = []
        for ws in list(_ws_clients):
            try:
                await ws.send_text(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            _ws_clients.discard(ws)

    asyncio.run_coroutine_threadsafe(_broadcast(), _main_loop)


def _on_plugins_changed(revision: int) -> None:
    _broadcast_ws({"type": "plugins_updated", "revision": revision})


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global _main_loop
    _main_loop = asyncio.get_running_loop()
    registry.add_listener(_on_plugins_changed)
    registry.start_watcher()
    try:
        yield
    finally:
        registry.remove_listener(_on_plugins_changed)
        registry.stop_watcher()


app = FastAPI(title="AxPro Engine", version="0.3.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class ExportPreviewRequest(BaseModel):
    path: str | None = None
    image_b64: str | None = None
    format: str = "png"
    quality: int = Field(default=88, ge=1, le=100)
    lossless: bool = False
    matte_color: str = "#ffffff"
    strip_metadata: bool = False
    resize_mode: str = "none"
    resize_value: int = Field(default=1024, ge=1, le=16384)
    preview_max_dim: int = Field(default=1600, ge=128, le=4096)


class ExportSaveRequest(ExportPreviewRequest):
    output_path: str


class RunToolRequest(BaseModel):
    tool_id: str
    path: str | None = None
    image_b64: str | None = None
    params: dict[str, Any] = Field(default_factory=dict)
    preview: bool = False


class CropRect(BaseModel):
    x: int = Field(ge=0)
    y: int = Field(ge=0)
    w: int = Field(ge=1)
    h: int = Field(ge=1)


class TransformRequest(BaseModel):
    path: str | None = None
    image_b64: str | None = None
    rotate_deg: int | None = None
    flip: str | None = None
    crop: CropRect | None = None


def _load_pil_source(path: str | None, image_b64: str | None) -> tuple[Image.Image, Path | None]:
    if image_b64:
        raw = base64.b64decode(image_b64.split(",", 1)[-1])
        img = Image.open(io.BytesIO(raw))
        return ImageOps.exif_transpose(img).convert("RGBA"), Path(path) if path else None
    if path:
        p = Path(path)
        if not p.is_file():
            raise FileNotFoundError(f"File not found: {path}")
        with Image.open(p) as im:
            rgba = ImageOps.exif_transpose(im).convert("RGBA")
        return rgba, p
    raise ValueError("Either 'path' or 'image_b64' is required")


def _pil_to_png_data_url(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.convert("RGBA").save(buf, format="PNG", compress_level=1)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{b64}"


@app.get("/health")
def health() -> dict:
    return {
        "status": "ok",
        "version": "0.3.0",
        "pid": os.getpid(),
        "codecs": SUPPORTED_PLUGINS,
    }


@app.get("/formats")
def get_formats() -> dict:
    return {"formats": list_export_formats()}


@app.get("/tools")
def get_tools() -> dict:
    return registry.list_tools()


@app.post("/tools/reload")
def reload_tools() -> dict:
    registry.reload_plugins()
    return registry.list_tools()


@app.post("/tools/run")
async def run_tool(req: RunToolRequest) -> dict:
    tool = registry.get(req.tool_id)
    if tool is None:
        raise HTTPException(status_code=404, detail=f"Unknown tool: {req.tool_id}")

    try:
        src_img, src_path = _load_pil_source(req.path, req.image_b64)
        ctx = ToolContext(
            image=src_img,
            source_path=src_path,
            params=req.params,
            preview=req.preview,
        )
        res = await asyncio.to_thread(tool.fn, ctx)
        result_data_url = _pil_to_png_data_url(res.image) if res.image is not None else None
        out_w = res.image.width if res.image is not None else src_img.width
        out_h = res.image.height if res.image is not None else src_img.height

        return {
            "tool_id": tool.id,
            "summary": res.summary,
            "result_data_url": result_data_url,
            "width": out_w,
            "height": out_h,
            "overlays": [asdict(o) for o in res.overlays],
            "output_paths": res.output_paths,
            "metadata": res.metadata,
        }
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Tool '{req.tool_id}' failed: {exc}") from exc


@app.post("/image/transform")
async def image_transform(req: TransformRequest) -> dict:
    try:
        img, _ = _load_pil_source(req.path, req.image_b64)

        def _apply() -> Image.Image:
            work = img
            if req.rotate_deg in (90, -90, 180, 270):
                # PIL rotate is counter-clockwise; negate for standard clockwise UI angles.
                work = work.rotate(-req.rotate_deg, expand=True)
            if req.flip == "h":
                work = ImageOps.mirror(work)
            elif req.flip == "v":
                work = ImageOps.flip(work)
            if req.crop is not None:
                x0 = max(0, min(work.width - 1, req.crop.x))
                y0 = max(0, min(work.height - 1, req.crop.y))
                x1 = max(x0 + 1, min(work.width, req.crop.x + req.crop.w))
                y1 = max(y0 + 1, min(work.height, req.crop.y + req.crop.h))
                work = work.crop((x0, y0, x1, y1))
            return work

        out = await asyncio.to_thread(_apply)
        return {
            "result_data_url": _pil_to_png_data_url(out),
            "width": out.width,
            "height": out.height,
        }
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Transform failed: {exc}") from exc


@app.get("/image/info")
def image_info(path: str = Query(..., description="Absolute path to the image file")) -> dict:
    file_path = Path(path)
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail=f"File not found: {path}")
    try:
        return inspect_image(file_path)
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Failed to inspect image: {exc}") from exc


@app.get("/image/render")
def image_render(
    path: str = Query(..., description="Absolute path to the image file"),
    max_dim: int | None = Query(default=None, ge=16, le=16384),
) -> Response:
    file_path = Path(path)
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail=f"File not found: {path}")
    try:
        png_bytes = render_png_bytes(file_path, max_dim=max_dim)
        return Response(
            content=png_bytes,
            media_type="image/png",
            headers={"Cache-Control": "private, max-age=300"},
        )
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Failed to decode image: {exc}") from exc


@app.post("/image/export/preview")
def image_export_preview(req: ExportPreviewRequest) -> dict:
    try:
        res = encode_export(
            path=Path(req.path) if req.path else None,
            image_b64=req.image_b64,
            format_id=req.format,
            quality=req.quality,
            lossless=req.lossless,
            matte_color=req.matte_color,
            strip_metadata=req.strip_metadata,
            resize_mode=req.resize_mode,
            resize_value=req.resize_value,
            include_preview_png=True,
            preview_max_dim=req.preview_max_dim,
        )
        return {
            "format": res["format"],
            "size_bytes": res["size_bytes"],
            "original_size_bytes": res["original_size_bytes"],
            "width": res["width"],
            "height": res["height"],
            "preview_data_url": res["preview_data_url"],
        }
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Preview export failed: {exc}") from exc


@app.post("/image/export/save")
def image_export_save(req: ExportSaveRequest) -> dict:
    try:
        res = encode_export(
            path=Path(req.path) if req.path else None,
            image_b64=req.image_b64,
            format_id=req.format,
            quality=req.quality,
            lossless=req.lossless,
            matte_color=req.matte_color,
            strip_metadata=req.strip_metadata,
            resize_mode=req.resize_mode,
            resize_value=req.resize_value,
            include_preview_png=False,
        )
        out_path = Path(req.output_path)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = out_path.with_name(f".{out_path.name}.axpro_tmp")
        tmp_path.write_bytes(res["encoded_bytes"])
        tmp_path.replace(out_path)

        return {
            "saved_path": str(out_path),
            "format": res["format"],
            "size_bytes": res["size_bytes"],
            "width": res["width"],
            "height": res["height"],
        }
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Save failed: {exc}") from exc


class AIModelActionRequest(BaseModel):
    model_id: str


class GeminiKeyRequest(BaseModel):
    api_key: str = ""


class GeminiModelRequest(BaseModel):
    model: str = "gemini-flash-latest"


class AIInstallRequest(BaseModel):
    prefer_gpu: bool = True


@app.get("/ai/status")
def get_ai_status() -> dict:
    return ai_manager.get_status()


@app.post("/ai/install_runtime")
def post_ai_install_runtime(req: AIInstallRequest) -> dict:
    last_sent = -1.0

    def _on_prog(info: dict[str, Any]) -> None:
        nonlocal last_sent
        pct = float(info.get("progress", 0.0))
        status = str(info.get("status", ""))
        if status != "downloading" or (pct - last_sent >= 0.01) or pct >= 1.0:
            last_sent = pct
            _broadcast_ws({"type": "ai_download_progress", **info})

    def _on_done() -> None:
        _broadcast_ws({"type": "ai_status_updated"})

    return ai_manager.start_runtime_install_async(
        req.prefer_gpu,
        progress_cb=_on_prog,
        done_cb=_on_done,
    )


@app.post("/ai/runtime/pause")
def post_ai_runtime_pause() -> dict:
    status = ai_manager.pause_runtime_install()
    _broadcast_ws({"type": "ai_status_updated"})
    return status


@app.post("/ai/runtime/cancel")
def post_ai_runtime_cancel() -> dict:
    status = ai_manager.cancel_runtime_install()
    _broadcast_ws({"type": "ai_status_updated"})
    return status


@app.post("/ai/download_model")
def post_ai_download_model(req: AIModelActionRequest) -> dict:
    last_sent = -1.0

    def _on_prog(info: dict[str, Any]) -> None:
        nonlocal last_sent
        pct = float(info.get("progress", 0.0))
        status = str(info.get("status", ""))
        if status != "downloading" or (pct - last_sent >= 0.01) or pct >= 1.0:
            last_sent = pct
            _broadcast_ws({"type": "ai_download_progress", **info})

    def _on_done() -> None:
        _broadcast_ws({"type": "ai_status_updated"})

    try:
        return ai_manager.start_download_async(
            req.model_id,
            progress_cb=_on_prog,
            done_cb=_on_done,
        )
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Model download failed: {exc}") from exc


@app.post("/ai/download/pause")
def post_ai_download_pause(req: AIModelActionRequest) -> dict:
    status = ai_manager.pause_download(req.model_id)
    _broadcast_ws({"type": "ai_status_updated"})
    return status


@app.post("/ai/download/cancel")
def post_ai_download_cancel(req: AIModelActionRequest) -> dict:
    status = ai_manager.cancel_download(req.model_id)
    _broadcast_ws({"type": "ai_status_updated"})
    return status


@app.post("/ai/unload")
def post_ai_unload() -> dict:
    ai_manager.unload_all()
    return ai_manager.get_status()


@app.post("/ai/delete_model")
def post_ai_delete_model(req: AIModelActionRequest) -> dict:
    try:
        status = ai_manager.delete_model(req.model_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Failed to delete model: {exc}") from exc
    _broadcast_ws({"type": "ai_status_updated"})
    return status


@app.post("/ai/gemini_key")
def post_ai_gemini_key(req: GeminiKeyRequest) -> dict:
    set_gemini_api_key(req.api_key)
    _broadcast_ws({"type": "ai_status_updated"})
    return ai_manager.get_status()


@app.post("/ai/gemini_model")
def post_ai_gemini_model(req: GeminiModelRequest) -> dict:
    set_gemini_model(req.model)
    _broadcast_ws({"type": "ai_status_updated"})
    return ai_manager.get_status()


@app.get("/ai/gemini_models")
def get_ai_gemini_models() -> dict:
    try:
        return {"models": fetch_live_gemini_models()}
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Failed to list Gemini models: {exc}") from exc


class AutoNameRegion(BaseModel):
    id: str
    x0: int
    y0: int
    x1: int
    y1: int


class AutoNameRequest(BaseModel):
    path: str | None = None
    image_b64: str | None = None
    regions: list[AutoNameRegion] = Field(default_factory=list)
    max_words: int = Field(default=4, ge=2, le=7)
    model_id: str | None = None
    gemini_model: str | None = None


@app.post("/ai/autoname")
async def post_ai_autoname(req: AutoNameRequest) -> dict:
    try:
        src_img, _ = _load_pil_source(req.path, req.image_b64)
        if req.regions:
            items = await asyncio.to_thread(
                autoname_regions,
                src_img,
                [r.model_dump() for r in req.regions],
                req.model_id,
                req.max_words,
                req.gemini_model,
            )
            return {"items": items}
        caption, stem = await asyncio.to_thread(
            caption_pil_image,
            src_img,
            24,
            req.max_words,
            req.model_id,
            req.gemini_model,
        )
        return {"caption": caption, "suggested_name": stem}
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"AI Auto-Name failed: {exc}") from exc


class BatchStartRequest(BaseModel):
    paths: list[str] = Field(default_factory=list)
    input_dir: str | None = None
    recursive: bool = False
    output_dir: str = ""
    format: str = "webp"
    quality: int = Field(default=88, ge=1, le=100)
    lossless: bool = False
    matte_color: str = "#ffffff"
    strip_metadata: bool = False
    dpi: int | None = None
    resize_mode: str = "none"
    resize_value: int = Field(default=1024, ge=1, le=16384)
    preset: str = "none"
    ai_model_id: str = "isnet-general-use"
    caption_model_id: str | None = None
    gemini_model: str | None = None
    rename_template: str = "{stem}"


@app.post("/batch/start")
def post_batch_start(req: BatchStartRequest) -> dict:
    cfg = BatchJobConfig(**req.model_dump())
    try:
        return batch_manager.start_job(
            cfg,
            progress_cb=lambda snap: _broadcast_ws({"type": "batch_progress", **snap}),
        )
    except Exception as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.get("/batch/status/{job_id}")
def get_batch_status(job_id: str) -> dict:
    job = batch_manager.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail=f"Batch job not found: {job_id}")
    return job


@app.post("/batch/cancel/{job_id}")
def post_batch_cancel(job_id: str) -> dict:
    job = batch_manager.cancel_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail=f"Batch job not found: {job_id}")
    _broadcast_ws({"type": "batch_progress", **job})
    return job


@app.websocket("/ws/events")
async def ws_events(ws: WebSocket) -> None:
    await ws.accept()
    _ws_clients.add(ws)
    try:
        await ws.send_text(json.dumps({"type": "hello", "revision": registry.revision}))
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        _ws_clients.discard(ws)


@app.post("/shutdown")
async def shutdown() -> dict:
    registry.stop_watcher()
    loop = asyncio.get_running_loop()
    loop.call_later(0.05, lambda: os._exit(0))
    return {"status": "shutting_down"}


def _bind_ephemeral_socket(host: str, port: int) -> socket.socket:
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind((host, port))
    sock.listen(128)
    return sock


def main() -> None:
    parser = argparse.ArgumentParser(description="AxPro local Python image engine")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=0, help="0 binds an ephemeral port")
    args = parser.parse_args()

    sock = _bind_ephemeral_socket(args.host, args.port)
    bound_port = int(sock.getsockname()[1])

    handshake = json.dumps({"port": bound_port, "pid": os.getpid()})
    print(f"AXPRO_ENGINE_READY {handshake}", flush=True)

    config = uvicorn.Config(
        app,
        host=args.host,
        port=bound_port,
        log_level="warning",
        access_log=False,
    )
    server = uvicorn.Server(config)
    asyncio.run(server.serve(sockets=[sock]))


if __name__ == "__main__":
    main()
