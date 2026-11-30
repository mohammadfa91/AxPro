from __future__ import annotations

from typing import Callable

import numpy as np
from PIL import Image

from core.ai_models import AI_MODELS, ai_manager
from core.plugin_loader import ToolContext, ToolParam, ToolResult, axpro_tool


def _tile_starts(length: int, tile_size: int, overlap: int) -> list[int]:
    if length <= tile_size:
        return [0]
    stride = max(16, tile_size - overlap)
    starts = list(range(0, max(1, length - tile_size), stride))
    last = length - tile_size
    if not starts or starts[-1] != last:
        starts.append(last)
    return starts


def _make_blend_mask(h: int, w: int, has_top: bool, has_bottom: bool, has_left: bool, has_right: bool, overlap: int) -> np.ndarray:
    wy = np.ones(h, dtype=np.float32)
    wx = np.ones(w, dtype=np.float32)
    ov_y = min(overlap, h // 2)
    ov_x = min(overlap, w // 2)

    if ov_y > 0:
        ramp_y = np.linspace(0.05, 1.0, ov_y, dtype=np.float32)
        if has_top:
            wy[:ov_y] = np.minimum(wy[:ov_y], ramp_y)
        if has_bottom:
            wy[-ov_y:] = np.minimum(wy[-ov_y:], ramp_y[::-1])

    if ov_x > 0:
        ramp_x = np.linspace(0.05, 1.0, ov_x, dtype=np.float32)
        if has_left:
            wx[:ov_x] = np.minimum(wx[:ov_x], ramp_x)
        if has_right:
            wx[-ov_x:] = np.minimum(wx[-ov_x:], ramp_x[::-1])

    return wy[:, None] * wx[None, :]


def upscale_rgb_tiled(
    rgb_u8: np.ndarray,
    run_tile_fn: Callable[[np.ndarray], np.ndarray],
    scale: int,
    tile_size: int = 256,
    overlap: int = 16,
) -> np.ndarray:
    """Upscale an RGB uint8 image in overlapping tiles and feather-blend seams."""
    h, w, _ = rgb_u8.shape
    out_h, out_w = h * scale, w * scale
    accum = np.zeros((out_h, out_w, 3), dtype=np.float32)
    weights = np.zeros((out_h, out_w, 1), dtype=np.float32)

    ys = _tile_starts(h, tile_size, overlap)
    xs = _tile_starts(w, tile_size, overlap)

    for y0 in ys:
        y1 = min(h, y0 + tile_size)
        for x0 in xs:
            x1 = min(w, x0 + tile_size)
            tile_f = rgb_u8[y0:y1, x0:x1].astype(np.float32) / 255.0
            nchw = np.transpose(tile_f, (2, 0, 1))[None, :, :, :].astype(np.float32)

            pred = run_tile_fn(nchw)
            pred_hwc = np.transpose(np.squeeze(pred, axis=0), (1, 2, 0))
            pred_hwc = np.clip(pred_hwc, 0.0, 1.0).astype(np.float32)

            th, tw = pred_hwc.shape[:2]
            oy0, ox0 = y0 * scale, x0 * scale
            oy1, ox1 = oy0 + th, ox0 + tw
            bmask = _make_blend_mask(
                th,
                tw,
                has_top=(y0 > 0),
                has_bottom=(y1 < h),
                has_left=(x0 > 0),
                has_right=(x1 < w),
                overlap=overlap * scale,
            )[:, :, None]

            accum[oy0:oy1, ox0:ox1] += pred_hwc * bmask
            weights[oy0:oy1, ox0:ox1] += bmask

    out = accum / np.maximum(weights, 1e-6)
    return np.clip(np.round(out * 255.0), 0, 255).astype(np.uint8)


@axpro_tool(
    id="ai_upscale",
    name="AI Upscaler (Tiled 2×/4×)",
    category="AI",
    description="Super-resolution upscaling with overlapping tiles (supports transparent RGBA sprites & large photos).",
    supports_preview=False,
    modifies_canvas=True,
    params=[
        ToolParam(
            "model_id",
            "Upscaler Model",
            "select",
            "upscale-span-2x",
            options=tuple(k for k, v in AI_MODELS.items() if v.category == "upscale"),
        ),
        ToolParam("tile_size", "Tile Size (px)", "select", "256", options=("128", "256", "384", "512")),
        ToolParam("tile_overlap", "Tile Overlap (px)", "int", 16, min=4, max=64, step=4),
        ToolParam("preserve_alpha", "Preserve Alpha Channel", "bool", True),
    ],
)
def ai_upscale_tool(ctx: ToolContext) -> ToolResult:
    model_id = str(ctx.params.get("model_id", "upscale-span-2x"))
    tile_size = int(ctx.params.get("tile_size", 256))
    overlap = int(ctx.params.get("tile_overlap", 16))
    preserve_alpha = bool(ctx.params.get("preserve_alpha", True))

    session, spec = ai_manager.get_session(model_id)
    input_name = session.get_inputs()[0].name
    output_name = session.get_outputs()[0].name

    rgba = ctx.image.convert("RGBA")
    arr = np.array(rgba)
    has_alpha = preserve_alpha and bool((arr[:, :, 3] < 255).any())

    if has_alpha:
        # Composite semi-transparent borders onto neutral/nearest color or white to avoid black bleed.
        rgb_src = arr[:, :, :3].copy()
        alpha_ch = arr[:, :, 3]
        if (alpha_ch == 0).any() and (alpha_ch > 0).any():
            from scipy.ndimage import distance_transform_edt

            _, nearest = distance_transform_edt(alpha_ch == 0, return_indices=True)
            rgb_src[alpha_ch == 0] = rgb_src[nearest[0][alpha_ch == 0], nearest[1][alpha_ch == 0]]
    else:
        rgb_src = arr[:, :, :3]

    def _infer(tile_nchw: np.ndarray) -> np.ndarray:
        return session.run([output_name], {input_name: tile_nchw})[0]

    up_rgb = upscale_rgb_tiled(
        rgb_src,
        run_tile_fn=_infer,
        scale=spec.scale,
        tile_size=tile_size,
        overlap=overlap,
    )
    out_h, out_w = up_rgb.shape[:2]

    if has_alpha:
        alpha_pil = Image.fromarray(arr[:, :, 3], mode="L").resize(
            (out_w, out_h), Image.Resampling.LANCZOS
        )
        out_rgba = np.dstack([up_rgb, np.array(alpha_pil, dtype=np.uint8)])
        out_im = Image.fromarray(out_rgba, mode="RGBA")
    else:
        out_im = Image.fromarray(up_rgb, mode="RGB").convert("RGBA")

    provider = session.get_providers()[0] if session.get_providers() else "CPU"
    return ToolResult(
        summary=f"Upscaled {rgba.width}×{rgba.height} → {out_w}×{out_h} ({spec.name} · {provider})",
        image=out_im,
    )
