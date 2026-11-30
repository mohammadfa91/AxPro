import type { TextToolMeta } from "./types";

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
  meta: Pick<TextToolMeta, "fontFamily" | "fontSize" | "bold" | "italic">,
): string {
  const style = meta.italic ? "italic" : "normal";
  const weight = meta.bold ? "700" : "400";
  const safeFamily = meta.fontFamily.includes(" ")
    ? `"${meta.fontFamily}"`
    : meta.fontFamily;
  return `${style} ${weight} ${Math.max(8, Math.round(meta.fontSize))}px ${safeFamily}, sans-serif`;
}

/**
 * Renders live text directly into a tightly sized transparent bitmap so it can be
 * moved, resized, rotated, restyled, and colored before baking onto the active layer.
 */
export function buildTextFloatingBitmap(meta: TextToolMeta): HTMLCanvasElement {
  const lines = (meta.text.length > 0 ? meta.text : " ").split(/\r?\n/);
  const fontSize = Math.max(8, Math.round(meta.fontSize));
  const lineH = Math.round(fontSize * 1.25);
  const pad = Math.max(4, Math.ceil(meta.strokeWidth) + 2);

  const probe = document.createElement("canvas").getContext("2d");
  let maxW = Math.max(16, Math.round(fontSize * 0.6));
  if (probe) {
    probe.font = buildCanvasFont(meta);
    for (const line of lines) {
      maxW = Math.max(maxW, Math.ceil(probe.measureText(line).width));
    }
  }

  const w = Math.max(8, maxW + pad * 2);
  const h = Math.max(lineH + pad * 2, lines.length * lineH + pad * 2);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx || meta.text.length === 0) return canvas;

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, meta.opacity));
  ctx.font = buildCanvasFont(meta);
  ctx.textBaseline = "top";
  ctx.textAlign = meta.align;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  const drawX =
    meta.align === "center" ? w / 2 : meta.align === "right" ? w - pad : pad;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const ly = pad + i * lineH;
    if (meta.strokeWidth > 0) {
      ctx.strokeStyle = meta.strokeColor;
      ctx.lineWidth = meta.strokeWidth * 2;
      ctx.strokeText(line, drawX, ly);
    }
    ctx.fillStyle = meta.color;
    ctx.fillText(line, drawX, ly);
  }
  ctx.restore();
  return canvas;
}
