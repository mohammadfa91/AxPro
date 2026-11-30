from __future__ import annotations

from dataclasses import dataclass
import io
import json
from pathlib import Path
import re

import cv2
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt

from core.codecs import EXPORT_FORMATS, encode_export
from core.plugin_loader import OverlayBox, ToolContext, ToolParam, ToolResult, axpro_tool


@dataclass
class ItemRegion:
    index: int
    row: int
    col: int
    x0: int
    y0: int
    x1: int
    y1: int
    mask: np.ndarray


def estimate_background_color(img_bgr: np.ndarray) -> tuple[np.ndarray, float]:
    """Estimate background BGR color and background JPEG noise floor from borders."""
    border = np.concatenate(
        [
            img_bgr[:3, :, :].reshape(-1, 3),
            img_bgr[-3:, :, :].reshape(-1, 3),
            img_bgr[:, :3, :].reshape(-1, 3),
            img_bgr[:, -3:, :].reshape(-1, 3),
        ],
        axis=0,
    ).astype(np.float32)

    lum = border.mean(axis=1)
    bright = border[lum >= np.percentile(lum, 60)]
    if len(bright) == 0:
        bright = border
    bg_color = np.median(bright, axis=0).astype(np.float32)

    dists = np.linalg.norm(bright - bg_color, axis=1)
    quiet = dists[dists < 15.0]
    noise_floor = float(np.percentile(quiet, 99)) if len(quiet) > 10 else 5.0
    noise_floor = float(np.clip(noise_floor, 4.0, 9.0))
    return bg_color, noise_floor


def find_active_bands(active: np.ndarray, min_gap: int) -> list[tuple[int, int]]:
    bands: list[tuple[int, int]] = []
    in_band = False
    start = 0
    for idx, val in enumerate(active):
        if val and not in_band:
            start = idx
            in_band = True
        elif not val and in_band:
            bands.append((start, idx))
            in_band = False
    if in_band:
        bands.append((start, len(active)))

    merged: list[tuple[int, int]] = []
    for a, b in bands:
        if merged and (a - merged[-1][1]) < min_gap:
            merged[-1] = (merged[-1][0], b)
        else:
            merged.append((a, b))
    return merged


def _bbox_from_mask(mask: np.ndarray) -> tuple[int, int, int, int] | None:
    ys, xs = np.where(mask)
    if len(ys) == 0:
        return None
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def _recursive_xy_split(
    mask: np.ndarray,
    x_offset: int,
    y_offset: int,
    min_gap: int = 1,
    min_area: int = 120,
) -> list[tuple[int, int, int, int, np.ndarray]]:
    bbox = _bbox_from_mask(mask)
    if bbox is None:
        return []
    lx0, ly0, lx1, ly1 = bbox
    sub = mask[ly0:ly1, lx0:lx1]
    if int(sub.sum()) < min_area:
        return []

    gx0, gy0 = x_offset + lx0, y_offset + ly0

    row_bands = find_active_bands(sub.sum(axis=1) > 0, min_gap=min_gap)
    valid_rows = [(ry0, ry1) for ry0, ry1 in row_bands if int(sub[ry0:ry1, :].sum()) >= min_area]
    if len(valid_rows) > 1:
        parts: list[tuple[int, int, int, int, np.ndarray]] = []
        for ry0, ry1 in valid_rows:
            parts.extend(
                _recursive_xy_split(sub[ry0:ry1, :], gx0, gy0 + ry0, min_gap=min_gap, min_area=min_area)
            )
        return parts

    col_bands = find_active_bands(sub.sum(axis=0) > 0, min_gap=min_gap)
    valid_cols = [(cx0, cx1) for cx0, cx1 in col_bands if int(sub[:, cx0:cx1].sum()) >= min_area]
    if len(valid_cols) > 1:
        parts = []
        for cx0, cx1 in valid_cols:
            parts.extend(
                _recursive_xy_split(sub[:, cx0:cx1], gx0 + cx0, gy0, min_gap=min_gap, min_area=min_area)
            )
        return parts

    return [(gx0, gy0, gx0 + (lx1 - lx0), gy0 + (ly1 - ly0), sub.copy())]


def _split_bridged_multi_items(
    sub_mask: np.ndarray,
    sub_dist: np.ndarray | None,
    x_offset: int,
    y_offset: int,
    med_w: float | None = None,
    med_h: float | None = None,
    med_area: float | None = None,
    sub_alpha: np.ndarray | None = None,
    min_area: int = 120,
) -> list[tuple[int, int, int, int, np.ndarray]]:
    h, w = sub_mask.shape
    fg_area = int(sub_mask.sum())
    if med_w is not None and med_h is not None and med_area is not None:
        is_oversized = w > 1.50 * med_w or h > 1.50 * med_h or fg_area > 1.85 * med_area
        if not is_oversized:
            return [(x_offset, y_offset, x_offset + w, y_offset + h, sub_mask)]
        min_core_area = max(900, int(0.28 * med_area))
        max_overlap_ratio = 0.15
    else:
        if fg_area < 2400:
            return [(x_offset, y_offset, x_offset + w, y_offset + h, sub_mask)]
        min_core_area = 1200
        max_overlap_ratio = 0.05

    core_candidates: list[np.ndarray] = []
    if sub_dist is not None:
        core_candidates.append((sub_dist > 28.0) & sub_mask)
        core_candidates.append((sub_dist > 38.0) & sub_mask)
    if sub_alpha is not None:
        core_candidates.append((sub_alpha > 180) & sub_mask)
    eroded = (
        cv2.erode(
            sub_mask.astype(np.uint8),
            np.array([[0, 1, 0], [1, 1, 1], [0, 1, 0]], np.uint8),
        )
        > 0
    )
    core_candidates.append(eroded)

    best_cores: list[int] = []
    best_labels: np.ndarray | None = None

    for cand in core_candidates:
        n_cc, labels, stats, _ = cv2.connectedComponentsWithStats(cand.astype(np.uint8), connectivity=8)
        major = [cid for cid in range(1, n_cc) if int(stats[cid, cv2.CC_STAT_AREA]) >= min_core_area]
        if len(major) >= 2:
            boxes = []
            for cid in major:
                bx = int(stats[cid, cv2.CC_STAT_LEFT])
                by = int(stats[cid, cv2.CC_STAT_TOP])
                bw = int(stats[cid, cv2.CC_STAT_WIDTH])
                bh = int(stats[cid, cv2.CC_STAT_HEIGHT])
                boxes.append((bx, by, bx + bw, by + bh, bw * bh))

            deep_overlap = False
            for i in range(len(boxes)):
                ax0, ay0, ax1, ay1, aa = boxes[i]
                for j in range(i + 1, len(boxes)):
                    bx0, by0, bx1, by1, ba = boxes[j]
                    ox = max(0, min(ax1, bx1) - max(ax0, bx0))
                    oy = max(0, min(ay1, by1) - max(ay0, by0))
                    if (ox * oy) > max_overlap_ratio * min(aa, ba):
                        deep_overlap = True
                        break
                if deep_overlap:
                    break

            if not deep_overlap:
                best_cores = major
                best_labels = labels
                break

    if len(best_cores) < 2 or best_labels is None:
        return [(x_offset, y_offset, x_offset + w, y_offset + h, sub_mask)]

    dist_maps = [distance_transform_edt(~(best_labels == cid)) for cid in best_cores]
    nearest_idx = np.argmin(np.stack(dist_maps, axis=0), axis=0)

    results: list[tuple[int, int, int, int, np.ndarray]] = []
    for k in range(len(best_cores)):
        part_mask = sub_mask & (nearest_idx == k)
        results.extend(
            _recursive_xy_split(part_mask, x_offset, y_offset, min_gap=1, min_area=min_area)
        )
    return results if results else [(x_offset, y_offset, x_offset + w, y_offset + h, sub_mask)]


def _cluster_2d_components(
    clean_seed: np.ndarray,
    min_item_area: int = 120,
) -> list[tuple[int, int, int, int, np.ndarray]]:
    n_cc, labels, stats, _ = cv2.connectedComponentsWithStats(clean_seed, connectivity=8)
    major_ids = [cid for cid in range(1, n_cc) if int(stats[cid, cv2.CC_STAT_AREA]) >= 30]
    if not major_ids:
        return []

    major_masks: list[np.ndarray] = []
    for cid in major_ids:
        major_masks.append(labels == cid)

    small_mask = (clean_seed > 0).copy()
    for m in major_masks:
        small_mask &= ~m
    if small_mask.any():
        dist_stack = np.stack([distance_transform_edt(~m) for m in major_masks], axis=0)
        nearest = np.argmin(dist_stack, axis=0)
        sy, sx = np.where(small_mask)
        for py, px in zip(sy, sx):
            major_masks[int(nearest[py, px])][py, px] = True

    comp_boxes: list[tuple[int, int, int, int, int]] = []
    valid_masks: list[np.ndarray] = []
    for m in major_masks:
        b = _bbox_from_mask(m)
        if b is None:
            continue
        x0, y0, x1, y1 = b
        area = int(m[y0:y1, x0:x1].sum())
        comp_boxes.append((x0, y0, x1, y1, area))
        valid_masks.append(m)

    n = len(comp_boxes)
    parent = list(range(n))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(i: int, j: int) -> None:
        ri, rj = find(i), find(j)
        if ri != rj:
            parent[rj] = ri

    ws = [b[2] - b[0] for b in comp_boxes if b[4] >= 1000] or [b[2] - b[0] for b in comp_boxes]
    hs = [b[3] - b[1] for b in comp_boxes if b[4] >= 1000] or [b[3] - b[1] for b in comp_boxes]
    med_w = float(np.median(ws))
    med_h = float(np.median(hs))

    for i in range(n):
        ax0, ay0, ax1, ay1, _ = comp_boxes[i]
        for j in range(i + 1, n):
            bx0, by0, bx1, by1, _ = comp_boxes[j]
            ox = min(ax1, bx1) - max(ax0, bx0)
            oy = min(ay1, by1) - max(ay0, by0)
            if ox >= 6 and oy >= 6:
                mw = max(ax1, bx1) - min(ax0, bx0)
                mh = max(ay1, by1) - min(ay0, by0)
                overlap_ratio = (ox * oy) / max(
                    1, min((ax1 - ax0) * (ay1 - ay0), (bx1 - bx0) * (by1 - by0))
                )
                if overlap_ratio >= 0.03 or (mw <= 1.45 * med_w and mh <= 1.45 * med_h):
                    union(i, j)

    groups: dict[int, list[int]] = {}
    for i in range(n):
        groups.setdefault(find(i), []).append(i)

    clusters: list[tuple[int, int, int, int, np.ndarray]] = []
    for idxs in groups.values():
        gx0 = min(comp_boxes[i][0] for i in idxs)
        gy0 = min(comp_boxes[i][1] for i in idxs)
        gx1 = max(comp_boxes[i][2] for i in idxs)
        gy1 = max(comp_boxes[i][3] for i in idxs)
        sub_mask = np.zeros((gy1 - gy0, gx1 - gx0), dtype=bool)
        for i in idxs:
            sub_mask |= valid_masks[i][gy0:gy1, gx0:gx1]
        if int(sub_mask.sum()) >= min_item_area:
            clusters.append((gx0, gy0, gx1, gy1, sub_mask))
    return clusters


def _assign_reading_order(
    parts: list[tuple[int, int, int, int, np.ndarray]],
) -> list[ItemRegion]:
    if not parts:
        return []
    hs = [y1 - y0 for _, y0, _, y1, _ in parts]
    med_h = float(np.median(hs))
    row_tol = max(20.0, 0.45 * med_h)

    sorted_y = sorted(parts, key=lambda p: 0.5 * (p[1] + p[3]))
    visual_rows: list[list[tuple[int, int, int, int, np.ndarray]]] = []
    row_anchor_cy = 0.0
    for p in sorted_y:
        cy = 0.5 * (p[1] + p[3])
        if not visual_rows or (cy - row_anchor_cy) > row_tol:
            visual_rows.append([p])
            row_anchor_cy = cy
        else:
            visual_rows[-1].append(p)
            row_anchor_cy = float(np.mean([0.5 * (q[1] + q[3]) for q in visual_rows[-1]]))

    items: list[ItemRegion] = []
    idx = 1
    for r_idx, row_parts in enumerate(visual_rows):
        row_parts.sort(key=lambda p: 0.5 * (p[0] + p[2]))
        for c_idx, (x0, y0, x1, y1, mask) in enumerate(row_parts):
            items.append(ItemRegion(idx, r_idx, c_idx, x0, y0, x1, y1, mask))
            idx += 1
    return items


def detect_item_regions(
    dist: np.ndarray,
    fg_seed_thresh: float = 18.0,
    min_item_area: int = 120,
) -> list[ItemRegion]:
    fg_seed = (dist > fg_seed_thresh).astype(np.uint8)
    n_cc, labels, stats, _ = cv2.connectedComponentsWithStats(fg_seed, connectivity=8)
    large_mask = np.zeros_like(fg_seed)
    for cid in range(1, n_cc):
        if int(stats[cid, cv2.CC_STAT_AREA]) >= 30:
            large_mask[labels == cid] = 1
    near_large = cv2.dilate(large_mask, np.ones((15, 15), np.uint8)) > 0
    clean_seed = fg_seed & ((large_mask > 0) | near_large)

    clusters = _cluster_2d_components(clean_seed, min_item_area=min_item_area)
    if not clusters:
        return []

    xy_parts: list[tuple[int, int, int, int, np.ndarray]] = []
    for x0, y0, _, _, mask in clusters:
        xy_parts.extend(_recursive_xy_split(mask, x0, y0, min_gap=1, min_area=min_item_area))

    if len(xy_parts) >= 3:
        med_w = float(np.median([p[2] - p[0] for p in xy_parts]))
        med_h = float(np.median([p[3] - p[1] for p in xy_parts]))
        med_area = float(np.median([int(p[4].sum()) for p in xy_parts]))
    else:
        med_w = med_h = med_area = None

    final_parts: list[tuple[int, int, int, int, np.ndarray]] = []
    for x0, y0, x1, y1, mask in xy_parts:
        final_parts.extend(
            _split_bridged_multi_items(
                mask, dist[y0:y1, x0:x1], x0, y0, med_w, med_h, med_area, min_area=min_item_area
            )
        )

    return _assign_reading_order(final_parts)


def build_background_mask(sub_dist: np.ndarray, bg_flood_thresh: float) -> np.ndarray:
    padded = np.pad(sub_dist, 1, mode="constant", constant_values=0.0)
    cand_ext = (padded < bg_flood_thresh).astype(np.uint8)
    _, ext_labels, _, _ = cv2.connectedComponentsWithStats(cand_ext, connectivity=4)

    ext_label = int(ext_labels[0, 0])
    ext_mask = (ext_labels == ext_label)[1:-1, 1:-1]
    bg_mask = ext_mask.copy()

    hole_thresh = max(bg_flood_thresh, 32.0)
    cand_holes = ((sub_dist < hole_thresh) & (~ext_mask)).astype(np.uint8)
    n_h, hole_labels, hole_stats, _ = cv2.connectedComponentsWithStats(cand_holes, connectivity=4)

    ring_kernel = np.ones((5, 5), np.uint8)
    for cid in range(1, n_h):
        bw = int(hole_stats[cid, cv2.CC_STAT_WIDTH])
        bh = int(hole_stats[cid, cv2.CC_STAT_HEIGHT])
        area = int(hole_stats[cid, cv2.CC_STAT_AREA])
        if bw < 2 or bh < 2 or area < 4:
            continue

        comp = hole_labels == cid
        d_vals = sub_dist[comp]
        core_pure = int((d_vals < 6.5).sum())
        min_d = float(d_vals.min())
        max_d = float(d_vals.max())

        dil = cv2.dilate(comp.astype(np.uint8), ring_kernel) > 0
        ring = dil & (~comp) & (~ext_mask)
        ring_med = float(np.median(sub_dist[ring])) if ring.any() else 0.0

        is_true_hole = (core_pure >= 4 and ring_med > 80.0) or (
            min_d < 16.0 and ring_med > 110.0 and max_d < 0.45 * ring_med
        )
        if is_true_hole:
            bg_mask |= comp

    return bg_mask


def trim_transparent(bgra: np.ndarray) -> np.ndarray:
    alpha = bgra[:, :, 3]
    ys, xs = np.where(alpha > 0)
    if len(ys) == 0:
        return bgra
    return bgra[int(ys.min()) : int(ys.max()) + 1, int(xs.min()) : int(xs.max()) + 1]


def remove_background_and_decontaminate(
    crop_bgr: np.ndarray,
    bg_color: np.ndarray,
    bg_flood_thresh: float = 20.0,
    min_alpha: float = 0.08,
    trim: bool = True,
) -> np.ndarray:
    img_f = crop_bgr.astype(np.float32)
    dist = np.linalg.norm(img_f - bg_color, axis=2)

    bg_mask = build_background_mask(dist, bg_flood_thresh=bg_flood_thresh)
    fg_mask = ~bg_mask
    if not fg_mask.any():
        h, w = crop_bgr.shape[:2]
        return np.zeros((h, w, 4), dtype=np.uint8)

    n_fg, fg_labels, fg_stats, _ = cv2.connectedComponentsWithStats(
        fg_mask.astype(np.uint8), connectivity=8
    )
    for cid in range(1, n_fg):
        if fg_stats[cid, cv2.CC_STAT_AREA] < 15:
            fg_mask[fg_labels == cid] = False
            bg_mask[fg_labels == cid] = True

    bg_dil1 = cv2.dilate(bg_mask.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    bg_dil2 = cv2.dilate(bg_mask.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    ring1 = fg_mask & bg_dil1
    ring2 = fg_mask & bg_dil2 & (~bg_dil1) & (dist < 65.0)
    trans_band = ring1 | ring2
    core_fg = fg_mask & (~trans_band)

    dist_dil = cv2.dilate(dist, np.ones((3, 3), np.uint8))
    thin_ridge = fg_mask & (dist >= dist_dil - 1e-3) & (dist > 45.0)
    core_fg = core_fg | thin_ridge
    if not core_fg.any():
        core_fg = fg_mask

    _, nearest_idx = distance_transform_edt(~core_fg, return_indices=True)
    ny, nx = nearest_idx
    f_local = img_f[ny, nx]
    dist_local = dist[ny, nx]

    alpha = np.where(fg_mask, 1.0, 0.0).astype(np.float32)
    out_bgr = img_f.copy()

    trans_mask = trans_band & (dist < 0.88 * dist_local) & (dist_local > 1e-3)
    if trans_mask.any():
        bg_to_obs = bg_color - img_f[trans_mask]
        bg_to_fg = bg_color - f_local[trans_mask]
        denom = np.sum(bg_to_fg * bg_to_fg, axis=1) + 1e-6
        a_est = np.clip(np.sum(bg_to_obs * bg_to_fg, axis=1) / denom, 0.0, 1.0)
        a_est = np.where(a_est < min_alpha, 0.0, a_est)
        alpha[trans_mask] = a_est

        nonzero = a_est > 0.0
        unmixed = np.zeros_like(img_f[trans_mask])
        if nonzero.any():
            a_nz = a_est[nonzero, None]
            obs_nz = img_f[trans_mask][nonzero]
            rec = (obs_nz - (1.0 - a_nz) * bg_color) / np.maximum(a_nz, 0.15)
            unmixed[nonzero] = np.clip(rec, 0.0, 255.0)
        out_bgr[trans_mask] = unmixed

    out_bgr[alpha <= 0.0] = 0.0
    bgra = np.dstack(
        [
            np.clip(np.round(out_bgr), 0, 255).astype(np.uint8),
            np.clip(np.round(alpha * 255.0), 0, 255).astype(np.uint8),
        ]
    )
    return trim_transparent(bgra) if trim else bgra


def _recheck_and_split_if_needed(
    extracted: list[tuple[ItemRegion, np.ndarray]],
    min_item_area: int,
) -> list[tuple[str, np.ndarray]]:
    if len(extracted) >= 3:
        med_w: float | None = float(np.median([im.shape[1] for _, im in extracted]))
        med_h: float | None = float(np.median([im.shape[0] for _, im in extracted]))
        med_area: float | None = float(
            np.median([int((im[:, :, 3] > 20).sum()) for _, im in extracted])
        )
    else:
        med_w = med_h = med_area = None

    final_files: list[tuple[str, np.ndarray]] = []
    for reg, im in extracted:
        base_name = f"item_{reg.index:02d}_r{reg.row + 1}c{reg.col + 1}"
        mask = im[:, :, 3] > 20
        parts = _recursive_xy_split(mask, 0, 0, min_gap=1, min_area=min_item_area)
        if len(parts) <= 1:
            parts = _split_bridged_multi_items(
                mask,
                None,
                0,
                0,
                med_w,
                med_h,
                med_area,
                sub_alpha=im[:, :, 3],
                min_area=min_item_area,
            )

        if len(parts) > 1:
            ordered = _assign_reading_order(parts)
            for sub in ordered:
                sub_rgba = im[sub.y0 : sub.y1, sub.x0 : sub.x1].copy()
                sub_rgba[~sub.mask] = 0
                sub_rgba = trim_transparent(sub_rgba)
                final_files.append((f"{base_name}_part{sub.index}.png", sub_rgba))
        else:
            final_files.append((f"{base_name}.png", im))

    return final_files


def _sanitize_stem(name: str, fallback: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip().strip(".")
    return cleaned or fallback


def _encode_bgra_to_file(
    bgra: np.ndarray,
    out_dir: Path,
    stem: str,
    output_format: str,
    output_quality: int,
) -> Path:
    rgba = cv2.cvtColor(bgra, cv2.COLOR_BGRA2RGBA)
    pil_im = Image.fromarray(rgba, mode="RGBA")
    fmt_key = output_format.lower()
    spec = EXPORT_FORMATS.get(fmt_key, EXPORT_FORMATS["png"])

    buf = io.BytesIO()
    pil_im.save(buf, format="PNG", compress_level=1)
    import base64

    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    encoded = encode_export(
        image_b64=b64,
        format_id=spec.id,
        quality=output_quality,
        lossless=False,
        matte_color="#ffffff",
        strip_metadata=False,
        include_preview_png=False,
    )
    out_path = out_dir / f"{stem}.{spec.default_ext}"
    out_path.write_bytes(encoded["encoded_bytes"])
    return out_path


@axpro_tool(
    id="separate_items",
    name="Sprite / Item Separator",
    category="Extraction",
    description="Detect & slice grid/sheet items into clean transparent images with alpha decontamination.",
    supports_preview=True,
    modifies_canvas=False,
    params=[
        ToolParam("fg_seed_thresh", "FG Sensitivity", "float", 18.0, min=4.0, max=80.0, step=1.0),
        ToolParam(
            "bg_flood_thresh",
            "BG Flood Thresh (0 = Auto)",
            "float",
            0.0,
            min=0.0,
            max=80.0,
            step=1.0,
        ),
        ToolParam("min_item_area", "Min Item Area (px)", "int", 120, min=30, max=5000, step=10),
        ToolParam("recheck_split", "Recheck Merged Crops", "bool", True),
        ToolParam(
            "output_format",
            "Output Format",
            "select",
            "png",
            options=("png", "webp", "avif", "heic", "jxl", "tiff", "ico", "jpg", "tga"),
        ),
        ToolParam("output_quality", "Output Quality", "int", 92, min=1, max=100, step=1),
        ToolParam("output_dir", "Output Folder (blank = Auto)", "str", ""),
    ],
)
def separate_items_tool(ctx: ToolContext) -> ToolResult:
    rgb = np.array(ctx.image.convert("RGB"))
    img_bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    h, w = img_bgr.shape[:2]

    fg_seed = float(ctx.params.get("fg_seed_thresh", 18.0))
    raw_bg = float(ctx.params.get("bg_flood_thresh", 0.0))
    min_area = int(ctx.params.get("min_item_area", 120))
    recheck = bool(ctx.params.get("recheck_split", True))
    output_format = str(ctx.params.get("output_format", "png")).lower()
    output_quality = int(ctx.params.get("output_quality", 92))
    out_dir_param = str(ctx.params.get("output_dir", "")).strip()

    raw_custom_names = ctx.params.get("custom_names", {})
    if isinstance(raw_custom_names, str):
        try:
            raw_custom_names = json.loads(raw_custom_names)
        except Exception:
            raw_custom_names = {}
    custom_names: dict[str, str] = raw_custom_names if isinstance(raw_custom_names, dict) else {}

    bg_color, noise_floor = estimate_background_color(img_bgr)
    bg_flood = max(20.0, 3.5 * noise_floor) if raw_bg <= 0.0 else raw_bg

    dist = np.linalg.norm(img_bgr.astype(np.float32) - bg_color, axis=2)
    regions = detect_item_regions(dist, fg_seed_thresh=fg_seed, min_item_area=min_area)

    overlays: list[OverlayBox] = []
    item_meta: list[dict] = []
    for reg in regions:
        item_id = f"item_{reg.index}"
        default_stem = f"item_{reg.index:02d}_r{reg.row + 1}c{reg.col + 1}"
        display_name = _sanitize_stem(str(custom_names.get(item_id, "")), default_stem)
        label = (
            f"#{reg.index} {display_name}"
            if display_name != default_stem
            else f"#{reg.index} r{reg.row + 1}c{reg.col + 1}"
        )
        overlays.append(
            OverlayBox(
                id=item_id,
                label=label,
                x0=reg.x0,
                y0=reg.y0,
                x1=reg.x1,
                y1=reg.y1,
            )
        )
        item_meta.append(
            {
                "id": item_id,
                "index": reg.index,
                "row": reg.row + 1,
                "col": reg.col + 1,
                "x0": reg.x0,
                "y0": reg.y0,
                "x1": reg.x1,
                "y1": reg.y1,
                "default_name": display_name,
            }
        )

    if ctx.preview:
        # Clear sheet background in-memory without trimming so overlay coords match 1:1.
        preview_bgra = remove_background_and_decontaminate(
            img_bgr, bg_color=bg_color, bg_flood_thresh=bg_flood, trim=False
        )
        preview_rgba = cv2.cvtColor(preview_bgra, cv2.COLOR_BGRA2RGBA)
        preview_pil = Image.fromarray(preview_rgba, mode="RGBA")
        return ToolResult(
            summary=f"Preview: {len(regions)} item(s) · background cleared (bg_thresh={bg_flood:.1f})",
            image=preview_pil,
            overlays=overlays,
            metadata={
                "count": len(regions),
                "auto_bg_thresh": round(bg_flood, 1),
                "items": item_meta,
            },
        )

    if out_dir_param:
        out_dir = Path(out_dir_param)
    elif ctx.source_path is not None:
        out_dir = ctx.source_path.parent / f"{ctx.source_path.stem}_items"
    else:
        out_dir = Path.home() / "AxPro_Extracted"

    out_dir.mkdir(parents=True, exist_ok=True)

    owner_map = np.zeros((h, w), dtype=np.int32)
    for reg in regions:
        sub_owner = owner_map[reg.y0 : reg.y1, reg.x0 : reg.x1]
        sub_owner[reg.mask] = reg.index

    bg_u8 = np.clip(np.round(bg_color), 0, 255).astype(np.uint8)
    extracted: list[tuple[ItemRegion, np.ndarray]] = []
    for reg in regions:
        px0 = max(0, reg.x0 - 4)
        px1 = min(w, reg.x1 + 4)
        py0 = max(0, reg.y0 - 4)
        py1 = min(h, reg.y1 + 4)

        crop = img_bgr[py0:py1, px0:px1].copy()
        crop_owner = owner_map[py0:py1, px0:px1]
        other_fg = (crop_owner > 0) & (crop_owner != reg.index)
        if other_fg.any():
            other_dil = cv2.dilate(other_fg.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
            blank_mask = other_dil & (crop_owner != reg.index)
            crop[blank_mask] = bg_u8

        bgra_out = remove_background_and_decontaminate(
            crop, bg_color=bg_color, bg_flood_thresh=bg_flood
        )
        extracted.append((reg, bgra_out))

    final_items: list[tuple[str, np.ndarray]] = []
    if recheck:
        raw_rechecked = _recheck_and_split_if_needed(extracted, min_area)
        # Apply custom names when the region wasn't split further, or prefix part names.
        stem_map = {
            f"item_{reg.index:02d}_r{reg.row + 1}c{reg.col + 1}": _sanitize_stem(
                str(custom_names.get(f"item_{reg.index}", "")),
                f"item_{reg.index:02d}_r{reg.row + 1}c{reg.col + 1}",
            )
            for reg, _ in extracted
        }
        for orig_fname, bgra in raw_rechecked:
            orig_stem = Path(orig_fname).stem
            matched_stem = orig_stem
            for default_prefix, custom_prefix in stem_map.items():
                if orig_stem == default_prefix:
                    matched_stem = custom_prefix
                    break
                if orig_stem.startswith(f"{default_prefix}_part"):
                    suffix = orig_stem[len(default_prefix) :]
                    matched_stem = f"{custom_prefix}{suffix}"
                    break
            final_items.append((matched_stem, bgra))
    else:
        for reg, im in extracted:
            default_stem = f"item_{reg.index:02d}_r{reg.row + 1}c{reg.col + 1}"
            stem = _sanitize_stem(str(custom_names.get(f"item_{reg.index}", "")), default_stem)
            final_items.append((stem, im))

    saved_paths: list[str] = []
    used_stems: set[str] = set()
    for stem, bgra in final_items:
        unique_stem = stem
        counter = 2
        while unique_stem.lower() in used_stems:
            unique_stem = f"{stem}_{counter}"
            counter += 1
        used_stems.add(unique_stem.lower())
        out_path = _encode_bgra_to_file(
            bgra,
            out_dir=out_dir,
            stem=unique_stem,
            output_format=output_format,
            output_quality=output_quality,
        )
        saved_paths.append(str(out_path))

    return ToolResult(
        summary=f"Extracted {len(saved_paths)} {output_format.upper()} item(s) to {out_dir}",
        overlays=overlays,
        output_paths=saved_paths,
        metadata={"output_dir": str(out_dir), "count": len(saved_paths), "items": item_meta},
    )
