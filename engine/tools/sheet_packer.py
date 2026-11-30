from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
from PIL import Image

from core.plugin_loader import ToolContext, ToolParam, ToolResult, axpro_tool

SUPPORTED_PACK_EXTS = {".png", ".webp", ".jpg", ".jpeg", ".bmp", ".tga", ".tif", ".tiff"}


def _next_pow2(n: int) -> int:
    return 1 if n <= 1 else 1 << math.ceil(math.log2(n))


@axpro_tool(
    id="sheet_packer",
    name="Sprite Sheet Packer",
    category="Extraction",
    description="Pack all images in a folder into a tight RGBA sprite sheet PNG + JSON atlas.",
    supports_preview=False,
    modifies_canvas=True,
    params=[
        ToolParam("source_dir", "Source Folder (blank = Current Folder)", "str", ""),
        ToolParam("padding", "Padding (px)", "int", 4, min=0, max=64, step=1),
        ToolParam("max_width", "Max Sheet Width (px)", "int", 2048, min=256, max=8192, step=128),
        ToolParam("trim_alpha", "Trim Transparent Edges", "bool", True),
        ToolParam("power_of_two", "Pad Sheet to Power-of-2", "bool", False),
        ToolParam("sheet_name", "Output Base Name", "str", "packed_sheet"),
    ],
)
def sheet_packer_tool(ctx: ToolContext) -> ToolResult:
    src_param = str(ctx.params.get("source_dir", "")).strip()
    padding = max(0, int(ctx.params.get("padding", 4)))
    max_width = max(256, int(ctx.params.get("max_width", 2048)))
    trim_alpha = bool(ctx.params.get("trim_alpha", True))
    pow2 = bool(ctx.params.get("power_of_two", False))
    sheet_name = str(ctx.params.get("sheet_name", "packed_sheet")).strip() or "packed_sheet"

    if src_param:
        folder = Path(src_param)
    elif ctx.source_path is not None:
        folder = ctx.source_path.parent
    else:
        raise ValueError("Please provide a Source Folder when packing from a clipboard image.")

    if not folder.is_dir():
        raise FileNotFoundError(f"Folder not found: {folder}")

    image_files = [
        p
        for p in sorted(folder.iterdir())
        if p.is_file()
        and p.suffix.lower() in SUPPORTED_PACK_EXTS
        and p.stem != sheet_name
    ]
    if not image_files:
        raise ValueError(f"No packable images found in {folder}")

    sprites: list[tuple[str, Image.Image]] = []
    for p in image_files:
        with Image.open(p) as im:
            rgba = im.convert("RGBA")
            if trim_alpha:
                arr = np.array(rgba)
                ys, xs = np.where(arr[:, :, 3] > 0)
                if len(ys) > 0:
                    rgba = rgba.crop((int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1))
            sprites.append((p.name, rgba))

    # Shelf packing sorted by descending height for compact utilization.
    sprites.sort(key=lambda item: item[1].height, reverse=True)
    x = padding
    y = padding
    shelf_h = 0
    used_w = 0
    placements: list[tuple[str, Image.Image, int, int]] = []

    for name, sp in sprites:
        sw, sh = sp.size
        if x + sw + padding > max_width and x > padding:
            x = padding
            y += shelf_h + padding
            shelf_h = 0
        placements.append((name, sp, x, y))
        x += sw + padding
        shelf_h = max(shelf_h, sh)
        used_w = max(used_w, x)

    total_h = y + shelf_h + padding
    sheet_w = _next_pow2(used_w) if pow2 else max(1, used_w)
    sheet_h = _next_pow2(total_h) if pow2 else max(1, total_h)

    sheet = Image.new("RGBA", (sheet_w, sheet_h), (0, 0, 0, 0))
    atlas: dict[str, dict[str, int]] = {}
    for name, sp, px, py in placements:
        sheet.paste(sp, (px, py), sp)
        atlas[name] = {"x": px, "y": py, "w": sp.width, "h": sp.height}

    out_png = folder / f"{sheet_name}.png"
    out_json = folder / f"{sheet_name}.json"
    sheet.save(out_png, format="PNG")
    out_json.write_text(json.dumps({"width": sheet_w, "height": sheet_h, "frames": atlas}, indent=2), encoding="utf-8")

    return ToolResult(
        summary=f"Packed {len(sprites)} sprites into {sheet_w}×{sheet_h} ({out_png.name})",
        image=sheet,
        output_paths=[str(out_png), str(out_json)],
    )
