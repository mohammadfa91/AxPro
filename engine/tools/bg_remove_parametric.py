from __future__ import annotations

import cv2
import numpy as np
from PIL import Image

from core.codecs import _parse_hex_rgb
from core.plugin_loader import ToolContext, ToolParam, ToolResult, axpro_tool
from tools.separate_items import (
    estimate_background_color,
    remove_background_and_decontaminate,
)


@axpro_tool(
    id="bg_remove_parametric",
    name="BG Remove (Parametric)",
    category="Background",
    description="Instant zero-ML background removal with flood-fill & edge color decontamination (best for white/solid backgrounds).",
    supports_preview=False,
    modifies_canvas=True,
    params=[
        ToolParam(
            "bg_mode",
            "Background Detection",
            "select",
            "auto_border",
            options=("auto_border", "white", "custom_color"),
        ),
        ToolParam("custom_hex", "Custom BG Color", "color", "#ffffff"),
        ToolParam(
            "bg_flood_thresh",
            "Tolerance (0 = Auto)",
            "float",
            0.0,
            min=0.0,
            max=90.0,
            step=1.0,
        ),
        ToolParam("min_alpha", "Min Alpha Cutoff", "float", 0.08, min=0.0, max=0.4, step=0.02),
        ToolParam("trim", "Trim Transparent Borders", "bool", False),
    ],
)
def bg_remove_parametric_tool(ctx: ToolContext) -> ToolResult:
    rgb = np.array(ctx.image.convert("RGB"))
    img_bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)

    bg_mode = str(ctx.params.get("bg_mode", "auto_border"))
    custom_hex = str(ctx.params.get("custom_hex", "#ffffff"))
    raw_thresh = float(ctx.params.get("bg_flood_thresh", 0.0))
    min_alpha = float(ctx.params.get("min_alpha", 0.08))
    trim = bool(ctx.params.get("trim", False))

    _, noise_floor = estimate_background_color(img_bgr)
    if bg_mode == "white":
        bg_color = np.array([255.0, 255.0, 255.0], dtype=np.float32)
    elif bg_mode == "custom_color":
        r, g, b = _parse_hex_rgb(custom_hex)
        bg_color = np.array([float(b), float(g), float(r)], dtype=np.float32)
    else:
        bg_color, noise_floor = estimate_background_color(img_bgr)

    thresh = max(20.0, 3.5 * noise_floor) if raw_thresh <= 0.0 else raw_thresh

    bgra = remove_background_and_decontaminate(
        img_bgr,
        bg_color=bg_color,
        bg_flood_thresh=thresh,
        min_alpha=min_alpha,
        trim=trim,
    )
    rgba = cv2.cvtColor(bgra, cv2.COLOR_BGRA2RGBA)
    out_im = Image.fromarray(rgba, mode="RGBA")

    return ToolResult(
        summary=f"Removed background (mode={bg_mode}, thresh={thresh:.1f})",
        image=out_im,
    )
