import type { EditLayer, EditSession, SelectionRect, TextLayerMeta } from "./types";

export const TEXT_FONT_FAMILIES = [
  "Segoe UI",
  "Arial",
  "Verdana",
  "Georgia",
  "Times New Roman",
  "Trebuchet MS",
  "Consolas",
  "Courier New",
  "Impact",
  "Comic Sans MS",
];

export function buildCanvasFont(
  meta: Pick<TextLayerMeta, "fontFamily" | "fontSize" | "bold" | "italic">,
): string {
  const style = meta.italic ? "italic" : "normal";
  const weight = meta.bold ? "700" : "400";
  const safeFamily = meta.fontFamily.includes(" ")
    ? `"${meta.fontFamily}"`
    : meta.fontFamily;
  return `${style} ${weight} ${Math.max(8, Math.round(meta.fontSize))}px ${safeFamily}, sans-serif`;
}

export function measureTextLayerBounds(
  meta: TextLayerMeta,
  measureCtx?: CanvasRenderingContext2D | null,
): SelectionRect {
  const canvas = measureCtx ? null : document.createElement("canvas");
  const ctx = measureCtx ?? canvas?.getContext("2d");
  const lines = (meta.text || " ").split(/\r?\n/);
  const lineH = Math.round(meta.fontSize * 1.25);
  const pad = Math.max(4, Math.ceil(meta.strokeWidth));
  let maxW = Math.max(24, meta.fontSize);

  if (ctx) {
    ctx.save();
    ctx.font = buildCanvasFont(meta);
    maxW = lines.reduce((acc, line) => Math.max(acc, ctx.measureText(line || " ").width), 16);
    ctx.restore();
  }

  const totalH = Math.max(lineH, lines.length * lineH);
  const left =
    meta.align === "center"
      ? meta.x - maxW / 2
      : meta.align === "right"
        ? meta.x - maxW
        : meta.x;

  return {
    x: Math.round(left - pad),
    y: Math.round(meta.y - pad),
    w: Math.ceil(maxW + pad * 2),
    h: Math.ceil(totalH + pad * 2),
  };
}

/** Renders editable `TextLayerMeta` crisply onto a layer's full-size Canvas2D. */
export function renderTextLayerCanvas(
  canvas: HTMLCanvasElement,
  meta: TextLayerMeta,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!meta.text.trim()) return;

  const lines = meta.text.split(/\r?\n/);
  const lineH = Math.round(meta.fontSize * 1.25);

  ctx.save();
  ctx.font = buildCanvasFont(meta);
  ctx.textBaseline = "top";
  ctx.textAlign = meta.align;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const ly = meta.y + i * lineH;
    if (meta.strokeWidth > 0) {
      ctx.strokeStyle = meta.strokeColor;
      ctx.lineWidth = meta.strokeWidth * 2;
      ctx.strokeText(line, meta.x, ly);
    }
    ctx.fillStyle = meta.color;
    ctx.fillText(line, meta.x, ly);
  }
  ctx.restore();
}

/** Finds the top-most visible Text Layer whose rendered box contains `(cx, cy)`. */
export function hitTestTextLayer(
  session: EditSession,
  cx: number,
  cy: number,
): EditLayer | null {
  const probe = document.createElement("canvas").getContext("2d");
  for (let i = session.layers.length - 1; i >= 0; i--) {
    const layer = session.layers[i];
    if (!layer.visible || !layer.textMeta) continue;
    const box = measureTextLayerBounds(layer.textMeta, probe);
    if (cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h) {
      return layer;
    }
  }
  return null;
}

export function buildTextLayerName(text: string): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  if (!oneLine) return "Text Layer";
  return `Text: ${oneLine.slice(0, 18)}${oneLine.length > 18 ? "..." : ""}`;
}
