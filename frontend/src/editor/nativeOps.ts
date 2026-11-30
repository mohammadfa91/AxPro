import type {
  OverlayBox,
  RunToolResponse,
  SeparatedItemMeta,
  ToolSchema,
  TransformResponse,
} from "../api/axpro";
import { createLayerCanvas, loadImageElement } from "./composite";

export const NATIVE_BUILTIN_TOOLS: ToolSchema[] = [
  {
    id: "bg_remove_parametric",
    name: "BG Remove (Parametric)",
    category: "Background",
    description:
      "Instant zero-ML background removal with flood-fill & edge color decontamination (runs locally without Python).",
    supports_preview: false,
    modifies_canvas: true,
    is_plugin: false,
    source_file: null,
    params: [
      {
        name: "bg_mode",
        label: "Background Detection",
        type: "select",
        default: "auto_border",
        options: ["auto_border", "white", "custom_color"],
      },
      { name: "custom_hex", label: "Custom BG Color", type: "color", default: "#ffffff" },
      {
        name: "bg_flood_thresh",
        label: "Tolerance (0 = Auto)",
        type: "float",
        default: 0,
        min: 0,
        max: 90,
        step: 1,
      },
      {
        name: "min_alpha",
        label: "Min Alpha Cutoff",
        type: "float",
        default: 0.08,
        min: 0,
        max: 0.4,
        step: 0.02,
      },
      { name: "trim", label: "Trim Transparent Borders", type: "bool", default: false },
    ],
  },
  {
    id: "trim_pad",
    name: "Smart Trim & Pad",
    category: "Transform",
    description:
      "Trim transparent or solid borders, then optionally pad to square or power-of-two dimensions (runs natively).",
    supports_preview: false,
    modifies_canvas: true,
    is_plugin: false,
    source_file: null,
    params: [
      {
        name: "mode",
        label: "Mode",
        type: "select",
        default: "trim_alpha",
        options: ["trim_alpha", "trim_bg_color", "pad_square", "pad_pow2"],
      },
      { name: "margin_px", label: "Outer Margin (px)", type: "int", default: 0, min: 0, max: 256, step: 2 },
      { name: "tolerance", label: "BG Trim Tolerance", type: "int", default: 18, min: 0, max: 80, step: 2 },
      { name: "trim_before_pad", label: "Trim Before Padding", type: "bool", default: true },
    ],
  },
  {
    id: "separate_items",
    name: "Sprite Sheet Slicer",
    category: "Sprite Sheet",
    description:
      "Detects separated sprites/objects on solid or transparent sheets and lets you inspect or export each item individually.",
    supports_preview: false,
    modifies_canvas: true,
    is_plugin: false,
    source_file: null,
    params: [
      {
        name: "bg_mode",
        label: "Background Detection",
        type: "select",
        default: "auto_border",
        options: ["auto_border", "white", "custom_color"],
      },
      { name: "custom_hex", label: "Custom BG Color", type: "color", default: "#ffffff" },
      {
        name: "bg_flood_thresh",
        label: "Tolerance (0 = Auto)",
        type: "float",
        default: 0,
        min: 0,
        max: 90,
        step: 1,
      },
      { name: "min_area", label: "Min Item Area (px²)", type: "int", default: 120, min: 24, max: 4000, step: 20 },
    ],
  },
  {
    id: "sheet_packer",
    name: "Trim & Pack Sprite Sheet",
    category: "Sprite Sheet",
    description: "Re-packs separated sprites into a tidy, uniformly padded grid.",
    supports_preview: false,
    modifies_canvas: true,
    is_plugin: false,
    source_file: null,
    params: [
      { name: "columns", label: "Columns (0 = Auto)", type: "int", default: 0, min: 0, max: 16, step: 1 },
      { name: "padding", label: "Cell Padding (px)", type: "int", default: 8, min: 0, max: 64, step: 2 },
      { name: "pad_square", label: "Square Cells", type: "bool", default: true },
    ],
  },
];

const OVERLAY_PALETTE = [
  "#38bdf8",
  "#34d399",
  "#fbbf24",
  "#f472b6",
  "#a78bfa",
  "#fb7185",
  "#2dd4bf",
  "#f97316",
];

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  }
  return [255, 255, 255];
}

async function loadRgbaBuffer(
  src: string,
  fallbackSrc?: string,
): Promise<{ canvas: HTMLCanvasElement; imgData: ImageData; w: number; h: number }> {
  const img = await loadImageElement(src, fallbackSrc);
  const w = Math.max(1, img.naturalWidth || img.width);
  const h = Math.max(1, img.naturalHeight || img.height);
  const canvas = createLayerCanvas(w, h);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas2D context unavailable");
  ctx.drawImage(img, 0, 0, w, h);
  return { canvas, imgData: ctx.getImageData(0, 0, w, h), w, h };
}

/** Pure Canvas2D Rotate / Flip / Crop transform with zero Python dependency. */
export async function nativeTransformImageDataUrl(
  src: string,
  fallbackSrc: string | undefined,
  opts: {
    rotate_deg?: number;
    flip?: "h" | "v";
    crop?: { x: number; y: number; w: number; h: number };
  },
): Promise<TransformResponse> {
  const img = await loadImageElement(src, fallbackSrc);
  const sw = Math.max(1, img.naturalWidth || img.width);
  const sh = Math.max(1, img.naturalHeight || img.height);

  if (opts.crop) {
    const cx = Math.max(0, Math.min(sw - 1, Math.round(opts.crop.x)));
    const cy = Math.max(0, Math.min(sh - 1, Math.round(opts.crop.y)));
    const cw = Math.max(1, Math.min(sw - cx, Math.round(opts.crop.w)));
    const ch = Math.max(1, Math.min(sh - cy, Math.round(opts.crop.h)));
    const out = createLayerCanvas(cw, ch);
    const ctx = out.getContext("2d");
    if (ctx) ctx.drawImage(img, cx, cy, cw, ch, 0, 0, cw, ch);
    return { result_data_url: out.toDataURL("image/png"), width: cw, height: ch };
  }

  const deg = (((opts.rotate_deg ?? 0) % 360) + 360) % 360;
  const swapAxes = deg === 90 || deg === 270;
  const dw = swapAxes ? sh : sw;
  const dh = swapAxes ? sw : sh;
  const out = createLayerCanvas(dw, dh);
  const ctx = out.getContext("2d");
  if (ctx) {
    ctx.save();
    ctx.translate(dw / 2, dh / 2);
    if (deg !== 0) ctx.rotate((deg * Math.PI) / 180);
    if (opts.flip === "h") ctx.scale(-1, 1);
    if (opts.flip === "v") ctx.scale(1, -1);
    ctx.drawImage(img, -sw / 2, -sh / 2, sw, sh);
    ctx.restore();
  }
  return { result_data_url: out.toDataURL("image/png"), width: dw, height: dh };
}

function estimateBorderBgColor(data: Uint8ClampedArray, w: number, h: number): [number, number, number, number] {
  const samples: Array<[number, number, number]> = [];
  const stepX = Math.max(1, Math.floor(w / 80));
  const stepY = Math.max(1, Math.floor(h / 80));
  for (let x = 0; x < w; x += stepX) {
    for (const y of [0, 1, h - 2, h - 1]) {
      if (y >= 0 && y < h) {
        const i = (y * w + x) * 4;
        if (data[i + 3] > 20) samples.push([data[i], data[i + 1], data[i + 2]]);
      }
    }
  }
  for (let y = 0; y < h; y += stepY) {
    for (const x of [0, 1, w - 2, w - 1]) {
      if (x >= 0 && x < w) {
        const i = (y * w + x) * 4;
        if (data[i + 3] > 20) samples.push([data[i], data[i + 1], data[i + 2]]);
      }
    }
  }
  if (samples.length === 0) return [255, 255, 255, 5];
  const rs = samples.map((s) => s[0]).sort((a, b) => a - b);
  const gs = samples.map((s) => s[1]).sort((a, b) => a - b);
  const bs = samples.map((s) => s[2]).sort((a, b) => a - b);
  const mid = Math.floor(samples.length / 2);
  const bgR = rs[mid];
  const bgG = gs[mid];
  const bgB = bs[mid];

  const dists = samples
    .map((s) => Math.hypot(s[0] - bgR, s[1] - bgG, s[2] - bgB))
    .filter((d) => d < 24)
    .sort((a, b) => a - b);
  const p95 = dists.length > 4 ? dists[Math.floor(dists.length * 0.95)] : 6;
  const noiseFloor = Math.max(4, Math.min(12, p95));
  return [bgR, bgG, bgB, noiseFloor];
}

function floodFillRemoveBg(
  imgData: ImageData,
  bgColor: [number, number, number],
  thresh: number,
  minAlpha: number,
): Uint8Array {
  const { width: w, height: h, data } = imgData;
  const bgMask = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  const maxDistSq = thresh * thresh;

  const trySeed = (px: number, py: number) => {
    const idx = py * w + px;
    if (bgMask[idx]) return;
    const o = idx * 4;
    if (data[o + 3] <= 12) {
      bgMask[idx] = 1;
      queue[tail++] = idx;
      return;
    }
    const dr = data[o] - bgColor[0];
    const dg = data[o + 1] - bgColor[1];
    const db = data[o + 2] - bgColor[2];
    if (dr * dr + dg * dg + db * db <= maxDistSq) {
      bgMask[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    trySeed(x, 0);
    if (h > 1) trySeed(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    trySeed(0, y);
    if (w > 1) trySeed(w - 1, y);
  }

  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % w;
    const cy = Math.floor(cur / w);
    if (cx > 0) trySeed(cx - 1, cy);
    if (cx + 1 < w) trySeed(cx + 1, cy);
    if (cy > 0) trySeed(cx, cy - 1);
    if (cy + 1 < h) trySeed(cx, cy + 1);
  }

  // Zero flood-filled BG + soften 1px transition rim & decontaminate fringe RGB
  const cutByte = Math.round(minAlpha * 255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const o = idx * 4;
      if (bgMask[idx]) {
        data[o + 3] = 0;
        continue;
      }
      const touchesBg =
        (x > 0 && bgMask[idx - 1]) ||
        (x + 1 < w && bgMask[idx + 1]) ||
        (y > 0 && bgMask[idx - w]) ||
        (y + 1 < h && bgMask[idx + w]);
      if (touchesBg) {
        const dist = Math.hypot(
          data[o] - bgColor[0],
          data[o + 1] - bgColor[1],
          data[o + 2] - bgColor[2],
        );
        const factor = Math.max(0, Math.min(1, (dist - thresh * 0.65) / Math.max(8, thresh * 0.85)));
        const nextA = Math.round(data[o + 3] * factor);
        data[o + 3] = nextA < cutByte ? 0 : nextA;
      }
    }
  }
  return bgMask;
}

function trimCanvasByPredicate(
  srcCanvas: HTMLCanvasElement,
  keepPixel: (r: number, g: number, b: number, a: number) => boolean,
): HTMLCanvasElement {
  const ctx = srcCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return srcCanvas;
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const data = ctx.getImageData(0, 0, w, h).data;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (keepPixel(data[o], data[o + 1], data[o + 2], data[o + 3])) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return srcCanvas;
  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  const out = createLayerCanvas(cw, ch);
  const octx = out.getContext("2d");
  if (octx) octx.drawImage(srcCanvas, minX, minY, cw, ch, 0, 0, cw, ch);
  return out;
}

function nextPow2(n: number): number {
  if (n <= 1) return 1;
  return 1 << Math.ceil(Math.log2(n));
}

function extractConnectedIslands(
  fgMask: Uint8Array,
  w: number,
  h: number,
  minArea: number,
): Array<{ x0: number; y0: number; x1: number; y1: number; area: number }> {
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  const boxes: Array<{ x0: number; y0: number; x1: number; y1: number; area: number }> = [];

  for (let start = 0; start < w * h; start++) {
    if (!fgMask[start] || visited[start]) continue;
    let head = 0;
    let tail = 0;
    visited[start] = 1;
    queue[tail++] = start;
    let minX = w;
    let minY = h;
    let maxX = 0;
    let maxY = 0;

    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % w;
      const cy = Math.floor(cur / w);
      if (cx < minX) minX = cx;
      if (cy < minY) minY = cy;
      if (cx > maxX) maxX = cx;
      if (cy > maxY) maxY = cy;

      const neighbors = [
        cx > 0 ? cur - 1 : -1,
        cx + 1 < w ? cur + 1 : -1,
        cy > 0 ? cur - w : -1,
        cy + 1 < h ? cur + w : -1,
      ];
      for (const n of neighbors) {
        if (n >= 0 && fgMask[n] && !visited[n]) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
    }

    if (tail >= minArea) {
      boxes.push({ x0: minX, y0: minY, x1: maxX + 1, y1: maxY + 1, area: tail });
    }
  }

  // Sort reading-order (top-to-bottom bands, left-to-right)
  boxes.sort((a, b) => (Math.abs(a.y0 - b.y0) > 20 ? a.y0 - b.y0 : a.x0 - b.x0));
  return boxes;
}

/** Executes core Studio tools purely in Canvas2D without needing the optional Python runtime. */
export async function runNativeStudioTool(
  toolId: string,
  src: string,
  fallbackSrc: string | undefined,
  params: Record<string, string | number | boolean>,
): Promise<RunToolResponse> {
  const { canvas, imgData, w, h } = await loadRgbaBuffer(src, fallbackSrc);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;

  if (toolId === "bg_remove_parametric") {
    const mode = String(params.bg_mode ?? "auto_border");
    const rawThresh = Number(params.bg_flood_thresh ?? 0);
    const minAlpha = Number(params.min_alpha ?? 0.08);
    const trim = Boolean(params.trim ?? false);
    const [estR, estG, estB, noiseFloor] = estimateBorderBgColor(imgData.data, w, h);
    const bgColor: [number, number, number] =
      mode === "white"
        ? [255, 255, 255]
        : mode === "custom_color"
          ? parseHexRgb(String(params.custom_hex ?? "#ffffff"))
          : [estR, estG, estB];
    const thresh = rawThresh <= 0 ? Math.max(20, 3.5 * noiseFloor) : rawThresh;
    floodFillRemoveBg(imgData, bgColor, thresh, minAlpha);
    ctx.putImageData(imgData, 0, 0);

    const outCanvas = trim ? trimCanvasByPredicate(canvas, (_r, _g, _b, a) => a > 0) : canvas;
    return {
      tool_id: toolId,
      summary: `Removed background natively (mode=${mode}, thresh=${thresh.toFixed(1)})`,
      result_data_url: outCanvas.toDataURL("image/png"),
      width: outCanvas.width,
      height: outCanvas.height,
      overlays: [],
      output_paths: [],
      metadata: { native: true },
    };
  }

  if (toolId === "trim_pad") {
    const mode = String(params.mode ?? "trim_alpha");
    const margin = Math.max(0, Number(params.margin_px ?? 0));
    const tol = Math.max(0, Number(params.tolerance ?? 18));
    const trimFirst = Boolean(params.trim_before_pad ?? true);
    const [bgR, bgG, bgB] = estimateBorderBgColor(imgData.data, w, h);

    let work = canvas;
    if (mode === "trim_bg_color") {
      work = trimCanvasByPredicate(
        canvas,
        (r, g, b, a) => a > 0 && Math.hypot(r - bgR, g - bgG, b - bgB) > tol,
      );
    } else if (mode === "trim_alpha" || trimFirst) {
      work = trimCanvasByPredicate(canvas, (_r, _g, _b, a) => a > 0);
    }

    if (mode === "pad_square" || mode === "pad_pow2" || margin > 0) {
      const tw =
        mode === "pad_square"
          ? Math.max(work.width, work.height) + margin * 2
          : mode === "pad_pow2"
            ? nextPow2(work.width + margin * 2)
            : work.width + margin * 2;
      const th =
        mode === "pad_square"
          ? Math.max(work.width, work.height) + margin * 2
          : mode === "pad_pow2"
            ? nextPow2(work.height + margin * 2)
            : work.height + margin * 2;
      const padded = createLayerCanvas(tw, th);
      const pctx = padded.getContext("2d");
      if (pctx) {
        pctx.drawImage(
          work,
          Math.floor((tw - work.width) / 2),
          Math.floor((th - work.height) / 2),
        );
      }
      work = padded;
    }

    return {
      tool_id: toolId,
      summary: `${mode}: ${w}×${h} → ${work.width}×${work.height}`,
      result_data_url: work.toDataURL("image/png"),
      width: work.width,
      height: work.height,
      overlays: [],
      output_paths: [],
      metadata: { native: true },
    };
  }

  if (toolId === "separate_items" || toolId === "sheet_packer") {
    let transparentCount = 0;
    for (let i = 3; i < imgData.data.length; i += 4) {
      if (imgData.data[i] < 20) transparentCount++;
    }
    const alreadyAlpha = transparentCount > (w * h) * 0.05;

    if (!alreadyAlpha) {
      const mode = String(params.bg_mode ?? "auto_border");
      const rawThresh = Number(params.bg_flood_thresh ?? 0);
      const [estR, estG, estB, noiseFloor] = estimateBorderBgColor(imgData.data, w, h);
      const bgColor: [number, number, number] =
        mode === "white"
          ? [255, 255, 255]
          : mode === "custom_color"
            ? parseHexRgb(String(params.custom_hex ?? "#ffffff"))
            : [estR, estG, estB];
      const thresh = rawThresh <= 0 ? Math.max(20, 3.5 * noiseFloor) : rawThresh;
      floodFillRemoveBg(imgData, bgColor, thresh, 0.08);
      ctx.putImageData(imgData, 0, 0);
    }

    const fgMask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      fgMask[i] = imgData.data[i * 4 + 3] > 20 ? 1 : 0;
    }
    const minArea = Math.max(16, Number(params.min_area ?? 120));
    const islands = extractConnectedIslands(fgMask, w, h, minArea);

    if (toolId === "sheet_packer") {
      if (islands.length === 0) {
        return {
          tool_id: toolId,
          summary: "No foreground sprites detected to pack.",
          result_data_url: canvas.toDataURL("image/png"),
          width: w,
          height: h,
          overlays: [],
          output_paths: [],
          metadata: { native: true },
        };
      }
      const colsParam = Number(params.columns ?? 0);
      const cols = colsParam > 0 ? colsParam : Math.max(1, Math.ceil(Math.sqrt(islands.length)));
      const rows = Math.ceil(islands.length / cols);
      const pad = Math.max(0, Number(params.padding ?? 8));
      const sq = Boolean(params.pad_square ?? true);
      const maxIw = islands.reduce((m, b) => Math.max(m, b.x1 - b.x0), 1);
      const maxIh = islands.reduce((m, b) => Math.max(m, b.y1 - b.y0), 1);
      const cellW = (sq ? Math.max(maxIw, maxIh) : maxIw) + pad * 2;
      const cellH = (sq ? Math.max(maxIw, maxIh) : maxIh) + pad * 2;
      const packed = createLayerCanvas(cols * cellW, rows * cellH);
      const pctx = packed.getContext("2d");
      if (pctx) {
        islands.forEach((b, idx) => {
          const r = Math.floor(idx / cols);
          const c = idx % cols;
          const bw = b.x1 - b.x0;
          const bh = b.y1 - b.y0;
          pctx.drawImage(
            canvas,
            b.x0,
            b.y0,
            bw,
            bh,
            c * cellW + Math.floor((cellW - bw) / 2),
            r * cellH + Math.floor((cellH - bh) / 2),
            bw,
            bh,
          );
        });
      }
      return {
        tool_id: toolId,
        summary: `Packed ${islands.length} sprites into ${packed.width}×${packed.height} (${cols}×${rows})`,
        result_data_url: packed.toDataURL("image/png"),
        width: packed.width,
        height: packed.height,
        overlays: [],
        output_paths: [],
        metadata: { native: true },
      };
    }

    const items: SeparatedItemMeta[] = [];
    const overlays: OverlayBox[] = [];
    islands.forEach((b, idx) => {
      const itemId = `item_${idx + 1}`;
      items.push({
        id: itemId,
        index: idx + 1,
        row: 1,
        col: idx + 1,
        x0: b.x0,
        y0: b.y0,
        x1: b.x1,
        y1: b.y1,
        default_name: `item_${String(idx + 1).padStart(2, "0")}`,
      });
      overlays.push({
        id: itemId,
        label: `#${idx + 1}`,
        x0: b.x0,
        y0: b.y0,
        x1: b.x1,
        y1: b.y1,
        color: OVERLAY_PALETTE[idx % OVERLAY_PALETTE.length],
      });
    });

    return {
      tool_id: toolId,
      summary: `Separated ${items.length} item(s) locally`,
      result_data_url: canvas.toDataURL("image/png"),
      width: w,
      height: h,
      overlays,
      output_paths: [],
      metadata: { items, native: true },
    };
  }

  throw new Error(`Tool '${toolId}' requires installing the optional Python AI engine.`);
}
