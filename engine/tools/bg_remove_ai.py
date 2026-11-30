from __future__ import annotations

import cv2
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt

from core.ai_models import AI_MODELS, ai_manager, prepare_onnx_input
from core.plugin_loader import ToolContext, ToolParam, ToolResult, axpro_tool
from tools.separate_items import trim_transparent


def _postprocess_alpha_and_decontaminate(
    rgb: np.ndarray,
    alpha_f: np.ndarray,
    decontaminate: bool = True,
    alpha_cutoff: float = 0.04,
) -> np.ndarray:
    """Clean residual alpha noise and unmix edge halo colors using nearest solid interior pixels."""
    a = np.clip(alpha_f, 0.0, 1.0).astype(np.float32)
    a = np.where(a < alpha_cutoff, 0.0, a)
    out_rgb = rgb.astype(np.float32)

    if decontaminate and (a > 0.85).any() and ((a > 0.0) & (a < 0.92)).any():
        core_fg = a > 0.88
        edge_band = (a > 0.0) & (a < 0.92)
        bg_mask = a <= alpha_cutoff
        bg_color = (
            np.median(out_rgb[bg_mask], axis=0)
            if bg_mask.any()
            else np.array([255.0, 255.0, 255.0], dtype=np.float32)
        )
        _, nearest_idx = distance_transform_edt(~core_fg, return_indices=True)
        ny, nx = nearest_idx
        f_local = out_rgb[ny, nx]
        # Gently pull semi-transparent border RGB toward nearest solid foreground pixel
        # while suppressing background bleed.
        a_edge = a[edge_band, None]
        rec = (out_rgb[edge_band] - (1.0 - a_edge) * bg_color) / np.maximum(a_edge, 0.2)
        blended = 0.55 * np.clip(rec, 0.0, 255.0) + 0.45 * f_local[edge_band]
        out_rgb[edge_band] = blended

    out_rgb[a <= 0.0] = 0.0
    rgba = np.dstack(
        [
            np.clip(np.round(out_rgb), 0, 255).astype(np.uint8),
            np.clip(np.round(a * 255.0), 0, 255).astype(np.uint8),
        ]
    )
    return rgba


@axpro_tool(
    id="bg_remove_ai",
    name="BG Remove (AI ONNX)",
    category="Background",
    description="Local AI background removal (IS-Net / BiRefNet / U2-Net) with GPU DirectML/CUDA acceleration and edge decontamination.",
    supports_preview=False,
    modifies_canvas=True,
    params=[
        ToolParam(
            "model_id",
            "AI Model",
            "select",
            "isnet-general-use",
            options=tuple(k for k, v in AI_MODELS.items() if v.category == "bg_remove"),
        ),
        ToolParam("decontaminate", "Decontaminate Edge Halos", "bool", True),
        ToolParam("alpha_cutoff", "Low Alpha Cutoff", "float", 0.04, min=0.0, max=0.3, step=0.01),
        ToolParam("trim", "Trim Transparent Borders", "bool", False),
    ],
)
def bg_remove_ai_tool(ctx: ToolContext) -> ToolResult:
    model_id = str(ctx.params.get("model_id", "isnet-general-use"))
    decontaminate = bool(ctx.params.get("decontaminate", True))
    alpha_cutoff = float(ctx.params.get("alpha_cutoff", 0.04))
    trim = bool(ctx.params.get("trim", False))

    session, spec = ai_manager.get_session(model_id)
    rgb = np.array(ctx.image.convert("RGB"))
    orig_h, orig_w = rgb.shape[:2]

    inp = prepare_onnx_input(rgb, spec)
    input_name = session.get_inputs()[0].name
    outputs = session.run(None, {input_name: inp})

    pred = np.squeeze(outputs[0]).astype(np.float32)
    if spec.norm_type == "imagenet":
        # BiRefNet outputs logits; apply numerically stable sigmoid.
        pred = 1.0 / (1.0 + np.exp(-np.clip(pred, -30.0, 30.0)))
    else:
        p_min, p_max = float(pred.min()), float(pred.max())
        if p_max - p_min > 1e-6:
            pred = (pred - p_min) / (p_max - p_min)
        else:
            pred = np.zeros_like(pred)

    alpha_full = cv2.resize(pred, (orig_w, orig_h), interpolation=cv2.INTER_LINEAR)
    rgba = _postprocess_alpha_and_decontaminate(
        rgb,
        alpha_full,
        decontaminate=decontaminate,
        alpha_cutoff=alpha_cutoff,
    )
    if trim:
        bgra = cv2.cvtColor(rgba, cv2.COLOR_RGBA2BGRA)
        rgba = cv2.cvtColor(trim_transparent(bgra), cv2.COLOR_BGRA2RGBA)

    provider = session.get_providers()[0] if session.get_providers() else "CPU"
    out_im = Image.fromarray(rgba, mode="RGBA")
    return ToolResult(
        summary=f"AI BG removed ({spec.name} · {provider})",
        image=out_im,
    )
