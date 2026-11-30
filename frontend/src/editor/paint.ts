import type { EditSelection, SelectionRect } from "./types";

export function parseHexRgba(hex: string, alpha = 255): [number, number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return [r, g, b, alpha];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16) || 0;
    const g = parseInt(clean.slice(2, 4), 16) || 0;
    const b = parseInt(clean.slice(4, 6), 16) || 0;
    return [r, g, b, alpha];
  }
  return [0, 0, 0, alpha];
}

export function rgbaToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function clampRect(rect: SelectionRect, maxW: number, maxH: number): SelectionRect {
  const x0 = Math.max(0, Math.min(maxW - 1, Math.floor(rect.x)));
  const y0 = Math.max(0, Math.min(maxH - 1, Math.floor(rect.y)));
  const x1 = Math.max(x0 + 1, Math.min(maxW, Math.ceil(rect.x + rect.w)));
  const y1 = Math.max(y0 + 1, Math.min(maxH, Math.ceil(rect.y + rect.h)));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function isPointSelected(sel: EditSelection | null, x: number, y: number): boolean {
  if (!sel) return true;
  const { bounds, mask } = sel;
  if (x < bounds.x || y < bounds.y || x >= bounds.x + bounds.w || y >= bounds.y + bounds.h) {
    return false;
  }
  if (!mask) return true;
  return mask[y * sel.width + x] > 0;
}

export type SelectionCombineMode = "replace" | "add" | "subtract";

function selectionToMask(sel: EditSelection): Uint8Array {
  if (sel.mask) return sel.mask;
  const mask = new Uint8Array(sel.width * sel.height);
  const { x, y, w, h } = sel.bounds;
  for (let row = y; row < y + h; row++) {
    const rowOff = row * sel.width;
    for (let col = x; col < x + w; col++) {
      mask[rowOff + col] = 255;
    }
  }
  return mask;
}

/**
 * Combines `base` and `next` selections using Replace, Add (Ctrl), or Subtract (Alt).
 * Computes tight non-empty bounds and returns null if zero pixels remain selected.
 */
export function combineSelections(
  base: EditSelection | null,
  next: EditSelection | null,
  mode: SelectionCombineMode,
): EditSelection | null {
  if (mode === "replace") return next;
  if (mode === "add") {
    if (!base) return next;
    if (!next) return base;
  } else {
    if (!base) return null;
    if (!next) return base;
  }

  const w = base.width;
  const h = base.height;
  const a = selectionToMask(base);
  const b = selectionToMask(next);
  const out = new Uint8Array(w * h);

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const idx = rowOff + x;
      const keep = mode === "add" ? a[idx] > 0 || b[idx] > 0 : a[idx] > 0 && b[idx] === 0;
      if (keep) {
        out[idx] = 255;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;
  return {
    width: w,
    height: h,
    bounds: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
    mask: out,
  };
}

/** Inverts selected vs unselected pixels (selects entire canvas if nothing is selected). */
export function invertSelection(
  width: number,
  height: number,
  current: EditSelection | null,
): EditSelection | null {
  if (!current) {
    return {
      width,
      height,
      bounds: { x: 0, y: 0, w: width, h: height },
    };
  }
  const src = selectionToMask(current);
  const out = new Uint8Array(width * height);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const idx = rowOff + x;
      if (src[idx] === 0) {
        out[idx] = 255;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;
  return {
    width,
    height,
    bounds: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
    mask: out,
  };
}

export function buildEllipseSelection(
  width: number,
  height: number,
  rect: SelectionRect,
): EditSelection | null {
  const b = clampRect(rect, width, height);
  if (b.w < 1 || b.h < 1) return null;
  const mask = new Uint8Array(width * height);
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const rx = Math.max(0.5, b.w / 2);
  const ry = Math.max(0.5, b.h / 2);

  for (let y = b.y; y < b.y + b.h; y++) {
    const dy = (y + 0.5 - cy) / ry;
    for (let x = b.x; x < b.x + b.w; x++) {
      const dx = (x + 0.5 - cx) / rx;
      if (dx * dx + dy * dy <= 1.0) {
        mask[y * width + x] = 255;
      }
    }
  }
  return { width, height, bounds: b, mask };
}

export function buildLassoSelection(
  width: number,
  height: number,
  points: Array<{ x: number; y: number }>,
): EditSelection | null {
  if (points.length < 3) return null;
  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = width;
  maskCanvas.height = height;
  const mctx = maskCanvas.getContext("2d");
  if (!mctx) return null;

  mctx.fillStyle = "#ffffff";
  mctx.beginPath();
  mctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    mctx.lineTo(points[i].x, points[i].y);
  }
  mctx.closePath();
  mctx.fill();

  const img = mctx.getImageData(0, 0, width, height).data;
  const mask = new Uint8Array(width * height);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (img[(y * width + x) * 4 + 3] > 64) {
        mask[y * width + x] = 255;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return {
    width,
    height,
    bounds: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
    mask,
  };
}

function colorDist(data: Uint8ClampedArray, idx4: number, sr: number, sg: number, sb: number, sa: number): number {
  const dr = Math.abs(data[idx4] - sr);
  const dg = Math.abs(data[idx4 + 1] - sg);
  const db = Math.abs(data[idx4 + 2] - sb);
  const da = Math.abs(data[idx4 + 3] - sa);
  return Math.max(dr, dg, db, da);
}

/** Contiguous BFS region match used by both Magic Wand and Paint Bucket. */
function findContiguousRegion(
  imgData: ImageData,
  startX: number,
  startY: number,
  tolerance: number,
  sel: EditSelection | null,
): { mask: Uint8Array; bounds: SelectionRect } | null {
  const { width, height, data } = imgData;
  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) return null;
  if (!isPointSelected(sel, sx, sy)) return null;

  const sIdx = (sy * width + sx) * 4;
  const sr = data[sIdx];
  const sg = data[sIdx + 1];
  const sb = data[sIdx + 2];
  const sa = data[sIdx + 3];

  const outMask = new Uint8Array(width * height);
  const visited = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  let sp = 0;

  const startPos = sy * width + sx;
  visited[startPos] = 1;
  stack[sp++] = startPos;

  let minX = sx;
  let minY = sy;
  let maxX = sx;
  let maxY = sy;

  while (sp > 0) {
    const pos = stack[--sp];
    const x = pos % width;
    const y = (pos - x) / width;

    if (sel && !isPointSelected(sel, x, y)) continue;
    if (colorDist(data, pos * 4, sr, sg, sb, sa) > tolerance) continue;

    outMask[pos] = 255;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;

    if (x > 0 && !visited[pos - 1]) {
      visited[pos - 1] = 1;
      stack[sp++] = pos - 1;
    }
    if (x + 1 < width && !visited[pos + 1]) {
      visited[pos + 1] = 1;
      stack[sp++] = pos + 1;
    }
    if (y > 0 && !visited[pos - width]) {
      visited[pos - width] = 1;
      stack[sp++] = pos - width;
    }
    if (y + 1 < height && !visited[pos + width]) {
      visited[pos + width] = 1;
      stack[sp++] = pos + width;
    }
  }

  return {
    mask: outMask,
    bounds: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
  };
}

export function buildMagicWandSelection(
  canvas: HTMLCanvasElement,
  startX: number,
  startY: number,
  tolerance: number,
): EditSelection | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const hit = findContiguousRegion(imgData, startX, startY, tolerance, null);
  if (!hit) return null;
  return {
    width: canvas.width,
    height: canvas.height,
    bounds: hit.bounds,
    mask: hit.mask,
  };
}

export function floodFillLayerCanvas(
  canvas: HTMLCanvasElement,
  startX: number,
  startY: number,
  fillColorHex: string,
  opacityPct: number,
  tolerance: number,
  selection: EditSelection | null,
): { bounds: SelectionRect; before: ImageData; after: ImageData } | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const full = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const hit = findContiguousRegion(full, startX, startY, tolerance, selection);
  if (!hit) return null;

  const { bounds, mask } = hit;
  const before = ctx.getImageData(bounds.x, bounds.y, bounds.w, bounds.h);
  const after = new ImageData(new Uint8ClampedArray(before.data), bounds.w, bounds.h);

  const [fr, fg, fb] = parseHexRgba(fillColorHex, 255);
  const fa = Math.max(0, Math.min(255, Math.round((opacityPct / 100) * 255))) / 255;

  for (let row = 0; row < bounds.h; row++) {
    const gy = bounds.y + row;
    for (let col = 0; col < bounds.w; col++) {
      const gx = bounds.x + col;
      if (!mask[gy * canvas.width + gx]) continue;
      const idx = (row * bounds.w + col) * 4;
      if (fa >= 0.999) {
        after.data[idx] = fr;
        after.data[idx + 1] = fg;
        after.data[idx + 2] = fb;
        after.data[idx + 3] = 255;
      } else {
        const dstA = after.data[idx + 3] / 255;
        const outA = fa + dstA * (1 - fa);
        if (outA > 0) {
          after.data[idx] = Math.round((fr * fa + after.data[idx] * dstA * (1 - fa)) / outA);
          after.data[idx + 1] = Math.round((fg * fa + after.data[idx + 1] * dstA * (1 - fa)) / outA);
          after.data[idx + 2] = Math.round((fb * fa + after.data[idx + 2] * dstA * (1 - fa)) / outA);
          after.data[idx + 3] = Math.round(outA * 255);
        }
      }
    }
  }

  ctx.putImageData(after, bounds.x, bounds.y);
  return { bounds, before, after };
}

export function stampBrushDot(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  hardnessPct: number,
  opacityPct: number,
  colorHex: string,
  erase: boolean,
  pixelSnap: boolean,
): void {
  const alpha = Math.max(0.01, Math.min(1, opacityPct / 100));

  if (pixelSnap) {
    const s = Math.max(1, Math.round(size));
    const px = Math.floor(cx - s / 2);
    const py = Math.floor(cy - s / 2);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.globalCompositeOperation = erase ? "destination-out" : "source-over";
    if (erase) {
      ctx.fillStyle = `rgba(0,0,0,${alpha})`;
    } else {
      const [r, g, b] = parseHexRgba(colorHex);
      ctx.fillStyle = `rgba(${r},${g},${b},${alpha})`;
    }
    ctx.fillRect(px, py, s, s);
    ctx.restore();
    return;
  }

  const r = Math.max(0.5, size / 2);
  const innerR = r * Math.min(0.98, Math.max(0, hardnessPct / 100));
  ctx.save();
  ctx.globalCompositeOperation = erase ? "destination-out" : "source-over";
  const [cr, cg, cb] = erase ? [0, 0, 0] : parseHexRgba(colorHex);

  if (r <= 1.2 || innerR >= r * 0.96) {
    ctx.fillStyle = `rgba(${cr},${cg},${cb},${alpha})`;
  } else {
    const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, r);
    grad.addColorStop(0, `rgba(${cr},${cg},${cb},${alpha})`);
    grad.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
    ctx.fillStyle = grad;
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawSelectionOverlay(
  overlayCanvas: HTMLCanvasElement,
  selection: EditSelection | null,
  zoom: number,
  dashOffset = 0,
): void {
  const ctx = overlayCanvas.getContext("2d");
  if (!ctx) return;
  const w = overlayCanvas.width;
  const h = overlayCanvas.height;
  ctx.clearRect(0, 0, w, h);
  if (!selection) return;

  const { bounds, mask } = selection;
  if (mask) {
    // Draw clean perimeter pixels + subtle blue highlight tint on masked selection
    const img = ctx.createImageData(w, h);
    const dst = img.data;
    for (let y = bounds.y; y < bounds.y + bounds.h; y++) {
      for (let x = bounds.x; x < bounds.x + bounds.w; x++) {
        const pos = y * w + x;
        if (!mask[pos]) continue;
        const isEdge =
          x === 0 ||
          y === 0 ||
          x === w - 1 ||
          y === h - 1 ||
          !mask[pos - 1] ||
          !mask[pos + 1] ||
          !mask[pos - w] ||
          !mask[pos + w];
        const i4 = pos * 4;
        if (isEdge) {
          const checker = ((x + y + Math.floor(dashOffset)) & 4) === 0;
          dst[i4] = checker ? 255 : 15;
          dst[i4 + 1] = checker ? 255 : 23;
          dst[i4 + 2] = checker ? 255 : 42;
          dst[i4 + 3] = 240;
        } else {
          dst[i4] = 56;
          dst[i4 + 1] = 189;
          dst[i4 + 2] = 248;
          dst[i4 + 3] = 26;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    return;
  }

  const lw = Math.max(1, 1.5 / Math.max(0.2, zoom));
  ctx.save();
  ctx.fillStyle = "rgba(56, 189, 248, 0.08)";
  ctx.fillRect(bounds.x, bounds.y, bounds.w, bounds.h);
  ctx.lineWidth = lw;
  ctx.strokeStyle = "#0f172a";
  ctx.strokeRect(bounds.x + lw * 0.5, bounds.y + lw * 0.5, Math.max(0, bounds.w - lw), Math.max(0, bounds.h - lw));
  ctx.setLineDash([Math.max(3, 5 / zoom), Math.max(3, 5 / zoom)]);
  ctx.lineDashOffset = -dashOffset;
  ctx.strokeStyle = "#f8fafc";
  ctx.strokeRect(bounds.x + lw * 0.5, bounds.y + lw * 0.5, Math.max(0, bounds.w - lw), Math.max(0, bounds.h - lw));
  ctx.restore();
}
