import type { LineToolMeta, ShapeDrawMode, ShapeTemplateId } from "./types";

export interface ShapeTemplateSpec {
  id: ShapeTemplateId;
  label: string;
  category: "Basic" | "Polygons & Stars" | "Arrows" | "Callouts & Symbols";
}

export const SHAPE_TEMPLATES: ShapeTemplateSpec[] = [
  { id: "rect", label: "Rectangle", category: "Basic" },
  { id: "rounded_rect", label: "Rounded Rect", category: "Basic" },
  { id: "ellipse", label: "Ellipse / Circle", category: "Basic" },
  { id: "triangle", label: "Triangle", category: "Basic" },
  { id: "right_triangle", label: "Right Triangle", category: "Basic" },
  { id: "diamond", label: "Diamond", category: "Basic" },

  { id: "pentagon", label: "Pentagon", category: "Polygons & Stars" },
  { id: "hexagon", label: "Hexagon", category: "Polygons & Stars" },
  { id: "octagon", label: "Octagon", category: "Polygons & Stars" },
  { id: "star5", label: "5-Point Star", category: "Polygons & Stars" },
  { id: "star6", label: "6-Point Star", category: "Polygons & Stars" },
  { id: "burst", label: "Starburst (12)", category: "Polygons & Stars" },

  { id: "arrow_right", label: "Right Arrow", category: "Arrows" },
  { id: "arrow_left", label: "Left Arrow", category: "Arrows" },
  { id: "arrow_up", label: "Up Arrow", category: "Arrows" },
  { id: "arrow_down", label: "Down Arrow", category: "Arrows" },
  { id: "arrow_double", label: "Double Arrow", category: "Arrows" },
  { id: "chevron", label: "Chevron", category: "Arrows" },

  { id: "callout", label: "Speech Bubble", category: "Callouts & Symbols" },
  { id: "cross", label: "Plus / Cross", category: "Callouts & Symbols" },
  { id: "heart", label: "Heart", category: "Callouts & Symbols" },
  { id: "cloud", label: "Cloud", category: "Callouts & Symbols" },
  { id: "lightning", label: "Lightning Bolt", category: "Callouts & Symbols" },
];

type Point = readonly [number, number];

/** Static normalized [0..1] polygon templates mapped uniformly inside (x, y, w, h). */
const POLYGON_TEMPLATES: Partial<Record<ShapeTemplateId, readonly Point[]>> = {
  triangle: [[0.5, 0], [1, 1], [0, 1]],
  right_triangle: [[0, 0], [1, 1], [0, 1]],
  diamond: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]],
  arrow_right: [[0, 0.28], [0.58, 0.28], [0.58, 0.06], [1, 0.5], [0.58, 0.94], [0.58, 0.72], [0, 0.72]],
  arrow_left: [[1, 0.28], [0.42, 0.28], [0.42, 0.06], [0, 0.5], [0.42, 0.94], [0.42, 0.72], [1, 0.72]],
  arrow_up: [[0.28, 1], [0.28, 0.42], [0.06, 0.42], [0.5, 0], [0.94, 0.42], [0.72, 0.42], [0.72, 1]],
  arrow_down: [[0.28, 0], [0.28, 0.58], [0.06, 0.58], [0.5, 1], [0.94, 0.58], [0.72, 0.58], [0.72, 0]],
  arrow_double: [
    [0, 0.5], [0.25, 0.14], [0.25, 0.34], [0.75, 0.34], [0.75, 0.14],
    [1, 0.5], [0.75, 0.86], [0.75, 0.66], [0.25, 0.66], [0.25, 0.86],
  ],
  chevron: [[0.08, 0.08], [0.52, 0.08], [0.94, 0.5], [0.52, 0.92], [0.08, 0.92], [0.48, 0.5]],
  cross: [
    [0.34, 0], [0.66, 0], [0.66, 0.34], [1, 0.34], [1, 0.66], [0.66, 0.66],
    [0.66, 1], [0.34, 1], [0.34, 0.66], [0, 0.66], [0, 0.34], [0.34, 0.34],
  ],
  lightning: [[0.56, 0], [0.16, 0.56], [0.46, 0.56], [0.34, 1], [0.84, 0.42], [0.54, 0.42]],
};

function buildRegularPolygonPoints(sides: number, startAngleRad = -Math.PI / 2): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i < sides; i++) {
    const a = startAngleRad + (i * Math.PI * 2) / sides;
    pts.push([0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a)]);
  }
  return pts;
}

function buildStarPoints(points: number, innerRatio: number): Point[] {
  const pts: Point[] = [];
  const total = points * 2;
  for (let i = 0; i < total; i++) {
    const r = i % 2 === 0 ? 0.5 : 0.5 * innerRatio;
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    pts.push([0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a)]);
  }
  return pts;
}

function tracePoly(
  ctx: CanvasRenderingContext2D | Path2D,
  pts: readonly Point[],
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  if (pts.length === 0) return;
  ctx.moveTo(x + pts[0][0] * w, y + pts[0][1] * h);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(x + pts[i][0] * w, y + pts[i][1] * h);
  }
  ctx.closePath();
}

/** Traces a normalized shape template path onto any Canvas2D context (for rendering or previews). */
export function traceShapePath(
  ctx: CanvasRenderingContext2D,
  template: ShapeTemplateId,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  ctx.beginPath();
  const poly = POLYGON_TEMPLATES[template];
  if (poly) {
    tracePoly(ctx, poly, x, y, w, h);
    return;
  }

  switch (template) {
    case "rect":
      ctx.rect(x, y, w, h);
      break;
    case "rounded_rect": {
      const r = Math.min(Math.min(w, h) * 0.22, 36);
      ctx.roundRect(x, y, w, h, r);
      break;
    }
    case "ellipse":
      ctx.ellipse(x + w / 2, y + h / 2, Math.max(0.5, w / 2), Math.max(0.5, h / 2), 0, 0, Math.PI * 2);
      break;
    case "pentagon":
      tracePoly(ctx, buildRegularPolygonPoints(5), x, y, w, h);
      break;
    case "hexagon":
      tracePoly(ctx, buildRegularPolygonPoints(6, 0), x, y, w, h);
      break;
    case "octagon":
      tracePoly(ctx, buildRegularPolygonPoints(8, Math.PI / 8), x, y, w, h);
      break;
    case "star5":
      tracePoly(ctx, buildStarPoints(5, 0.4), x, y, w, h);
      break;
    case "star6":
      tracePoly(ctx, buildStarPoints(6, 0.48), x, y, w, h);
      break;
    case "burst":
      tracePoly(ctx, buildStarPoints(12, 0.64), x, y, w, h);
      break;
    case "callout": {
      const bodyH = h * 0.76;
      const r = Math.min(Math.min(w, bodyH) * 0.18, 22);
      const tailX0 = x + w * 0.24;
      const tailTipX = x + w * 0.18;
      const tailX1 = x + w * 0.42;
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + bodyH - r);
      ctx.quadraticCurveTo(x + w, y + bodyH, x + w - r, y + bodyH);
      ctx.lineTo(tailX1, y + bodyH);
      ctx.lineTo(tailTipX, y + h);
      ctx.lineTo(tailX0, y + bodyH);
      ctx.lineTo(x + r, y + bodyH);
      ctx.quadraticCurveTo(x, y + bodyH, x, y + bodyH - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
      break;
    }
    case "heart": {
      const px = (u: number) => x + u * w;
      const py = (v: number) => y + v * h;
      ctx.moveTo(px(0.5), py(0.95));
      ctx.bezierCurveTo(px(0.15), py(0.72), px(0.0), py(0.46), px(0.0), py(0.28));
      ctx.bezierCurveTo(px(0.0), py(0.08), px(0.2), py(0.0), px(0.36), py(0.06));
      ctx.bezierCurveTo(px(0.45), py(0.1), px(0.49), py(0.18), px(0.5), py(0.24));
      ctx.bezierCurveTo(px(0.51), py(0.18), px(0.55), py(0.1), px(0.64), py(0.06));
      ctx.bezierCurveTo(px(0.8), py(0.0), px(1.0), py(0.08), px(1.0), py(0.28));
      ctx.bezierCurveTo(px(1.0), py(0.46), px(0.85), py(0.72), px(0.5), py(0.95));
      ctx.closePath();
      break;
    }
    case "cloud": {
      const px = (u: number) => x + u * w;
      const py = (v: number) => y + v * h;
      ctx.moveTo(px(0.22), py(0.86));
      ctx.bezierCurveTo(px(0.05), py(0.86), px(0.0), py(0.64), px(0.12), py(0.52));
      ctx.bezierCurveTo(px(0.08), py(0.34), px(0.24), py(0.18), px(0.4), py(0.24));
      ctx.bezierCurveTo(px(0.46), py(0.06), px(0.72), py(0.08), px(0.76), py(0.3));
      ctx.bezierCurveTo(px(0.92), py(0.32), px(1.0), py(0.54), px(0.9), py(0.7));
      ctx.bezierCurveTo(px(0.92), py(0.82), px(0.82), py(0.86), px(0.72), py(0.86));
      ctx.closePath();
      break;
    }
  }
}

export interface RenderShapeOptions {
  template: ShapeTemplateId;
  mode: ShapeDrawMode;
  primaryColor: string;
  secondaryColor: string;
  strokeWidth: number;
  opacity?: number; // 0..1
}

/** Renders a shape into a bounding box `(x, y, w, h)` using Filled, Outline, or Both colors. */
export function drawStyledShape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: RenderShapeOptions,
): void {
  if (w < 1 || h < 1) return;
  const sw = Math.max(1, opts.strokeWidth);
  const inset = opts.mode === "filled" ? 0 : Math.min(sw / 2 + 0.5, Math.min(w, h) / 2 - 0.5);
  const sx = x + Math.max(0, inset);
  const sy = y + Math.max(0, inset);
  const swBox = Math.max(1, w - Math.max(0, inset) * 2);
  const shBox = Math.max(1, h - Math.max(0, inset) * 2);

  ctx.save();
  if (opts.opacity !== undefined) {
    ctx.globalAlpha = Math.max(0, Math.min(1, opts.opacity));
  }
  traceShapePath(ctx, opts.template, sx, sy, swBox, shBox);

  if (opts.mode === "filled" || opts.mode === "both") {
    ctx.fillStyle = opts.primaryColor;
    ctx.fill();
  }
  if (opts.mode === "outline" || opts.mode === "both") {
    ctx.strokeStyle = opts.mode === "both" ? opts.secondaryColor : opts.primaryColor;
    ctx.lineWidth = sw;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();
  }
  ctx.restore();
}

/** Creates an exact-sized standalone bitmap for live floating transform placement of a shape. */
export function buildShapeFloatingBitmap(
  boxW: number,
  boxH: number,
  opts: RenderShapeOptions,
): HTMLCanvasElement {
  const w = Math.max(1, Math.round(boxW));
  const h = Math.max(1, Math.round(boxH));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    drawStyledShape(ctx, 0, 0, w, h, opts);
  }
  return canvas;
}

/** Draws a crisp straight line with round end caps between two canvas coordinates. */
export function drawStyledLine(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  opts: { color: string; strokeWidth: number; opacity?: number },
): void {
  ctx.save();
  if (opts.opacity !== undefined && opts.opacity < 1) {
    ctx.globalAlpha = Math.max(0, Math.min(1, opts.opacity));
  }
  ctx.strokeStyle = opts.color;
  ctx.lineWidth = Math.max(1, opts.strokeWidth);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

/** Builds a tightly cropped floating bitmap for a live straight line and its canvas bounds. */
export function buildLineFloatingBitmap(meta: LineToolMeta): {
  bitmap: HTMLCanvasElement;
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const pad = Math.ceil(Math.max(1, meta.strokeWidth) / 2) + 2;
  const minX = Math.floor(Math.min(meta.x1, meta.x2)) - pad;
  const minY = Math.floor(Math.min(meta.y1, meta.y2)) - pad;
  const maxX = Math.ceil(Math.max(meta.x1, meta.x2)) + pad;
  const maxY = Math.ceil(Math.max(meta.y1, meta.y2)) + pad;
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const bitmap = document.createElement("canvas");
  bitmap.width = width;
  bitmap.height = height;
  const ctx = bitmap.getContext("2d");
  if (ctx) {
    drawStyledLine(ctx, meta.x1 - minX, meta.y1 - minY, meta.x2 - minX, meta.y2 - minY, {
      color: meta.color,
      strokeWidth: meta.strokeWidth,
      opacity: meta.opacity,
    });
  }
  return { bitmap, x: minX, y: minY, width, height };
}
