from __future__ import annotations

import math

import numpy as np
from PIL import Image

from core.plugin_loader import ToolContext, ToolParam, ToolResult, axpro_tool


def _next_pow2(n: int) -> int:
    if n <= 1:
        return 1
    return 1 << math.ceil(math.log2(n))


@axpro_tool(
    id="trim_pad",
    name="Smart Trim & Pad",
    category="Transform",
    description="Trim transparent or solid borders, then optionally pad to square or power-of-two dimensions.",
    supports_preview=False,
    modifies_canvas=True,
    params=[
        ToolParam(
            "mode",
            "Mode",
            "select",
            "trim_alpha",
            options=("trim_alpha", "trim_bg_color", "pad_square", "pad_pow2"),
        ),
        ToolParam("margin_px", "Outer Margin (px)", "int", 0, min=0, max=256, step=2),
        ToolParam("tolerance", "BG Trim Tolerance", "int", 18, min=0, max=80, step=2),
        ToolParam("trim_before_pad", "Trim Before Padding", "bool", True),
    ],
)
def trim_pad_tool(ctx: ToolContext) -> ToolResult:
    mode = str(ctx.params.get("mode", "trim_alpha"))
    margin = max(0, int(ctx.params.get("margin_px", 0)))
    tol = max(0, int(ctx.params.get("tolerance", 18)))
    trim_first = bool(ctx.params.get("trim_before_pad", True))

    rgba = ctx.image.convert("RGBA")
    arr = np.array(rgba)

    def _trim_alpha(img_arr: np.ndarray) -> np.ndarray:
        ys, xs = np.where(img_arr[:, :, 3] > 0)
        if len(ys) == 0:
            return img_arr
        return img_arr[int(ys.min()) : int(ys.max()) + 1, int(xs.min()) : int(xs.max()) + 1]

    def _trim_bg(img_arr: np.ndarray) -> np.ndarray:
        corners = np.array(
            [img_arr[0, 0, :3], img_arr[0, -1, :3], img_arr[-1, 0, :3], img_arr[-1, -1, :3]],
            dtype=np.float32,
        )
        bg = np.median(corners, axis=0)
        dist = np.linalg.norm(img_arr[:, :, :3].astype(np.float32) - bg, axis=2)
        fg = (dist > tol) & (img_arr[:, :, 3] > 0)
        ys, xs = np.where(fg)
        if len(ys) == 0:
            return img_arr
        return img_arr[int(ys.min()) : int(ys.max()) + 1, int(xs.min()) : int(xs.max()) + 1]

    if mode == "trim_alpha":
        arr = _trim_alpha(arr)
    elif mode == "trim_bg_color":
        arr = _trim_bg(arr)
    else:
        if trim_first:
            arr = _trim_alpha(arr)

    work = Image.fromarray(arr, mode="RGBA")
    w, h = work.size

    if mode == "pad_square":
        side = max(w, h) + margin * 2
        canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
        canvas.paste(work, ((side - w) // 2, (side - h) // 2), work)
        work = canvas
    elif mode == "pad_pow2":
        tw = _next_pow2(w + margin * 2)
        th = _next_pow2(h + margin * 2)
        canvas = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
        canvas.paste(work, ((tw - w) // 2, (th - h) // 2), work)
        work = canvas
    elif margin > 0:
        canvas = Image.new("RGBA", (w + margin * 2, h + margin * 2), (0, 0, 0, 0))
        canvas.paste(work, (margin, margin), work)
        work = canvas

    return ToolResult(
        summary=f"{mode}: {rgba.width}×{rgba.height} → {work.width}×{work.height}",
        image=work,
    )
