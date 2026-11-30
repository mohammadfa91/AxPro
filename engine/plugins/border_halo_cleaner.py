from __future__ import annotations

import cv2
import numpy as np
from PIL import Image

from core.plugin_loader import ToolContext, ToolParam, ToolResult, axpro_tool


@axpro_tool(
    id="border_halo_cleaner",
    name="Alpha Halo Cleaner",
    category="Plugins",
    description="Example hot-reloading plugin: erodes soft outer alpha fringes to remove residual light halos.",
    modifies_canvas=True,
    params=[
        ToolParam("strength", "Erode Strength (px)", "int", 1, min=1, max=5, step=1),
        ToolParam("alpha_cutoff", "Low Alpha Cutoff", "int", 24, min=0, max=128, step=4),
    ],
)
def clean_alpha_halo(ctx: ToolContext) -> ToolResult:
    strength = max(1, int(ctx.params.get("strength", 1)))
    cutoff = max(0, int(ctx.params.get("alpha_cutoff", 24)))

    rgba = np.array(ctx.image.convert("RGBA"))
    alpha = rgba[:, :, 3].copy()
    alpha[alpha < cutoff] = 0

    k = strength * 2 + 1
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
    eroded = cv2.erode(alpha, kernel)
    # Only soften semi-transparent edge pixels rather than shrinking solid interior.
    edge_band = (alpha > 0) & (alpha < 245)
    alpha[edge_band] = np.minimum(alpha[edge_band], eroded[edge_band])

    rgba[:, :, 3] = alpha
    rgba[alpha == 0, :3] = 0

    out = Image.fromarray(rgba, mode="RGBA")
    return ToolResult(
        summary=f"Cleaned alpha halo (strength={strength}px, cutoff={cutoff})",
        image=out,
    )
