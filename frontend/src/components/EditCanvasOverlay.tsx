import React, { useEffect, useRef, useState } from "react";
import { Check, GripHorizontal, X } from "lucide-react";
import type {
  EditLayer,
  EditLiveTelemetry,
  EditSelection,
  EditSession,
  EditToolSettings,
  FloatingSelectionState,
  SelectionRect,
  TextLayerMeta,
} from "../editor/types";
import {
  cloneLayerCanvas,
  commitFloatingSelection,
  commitLayerPatch,
  liftFloatingSelection,
  mountFloatingBitmap,
  renderFloatingToCanvas,
  upsertTextLayer,
} from "../editor/composite";
import { buildShapeFloatingBitmap, drawStyledShape } from "../editor/shapes";
import { hitTestTextLayer } from "../editor/textLayer";
import {
  buildEllipseSelection,
  buildLassoSelection,
  buildMagicWandSelection,
  clampRect,
  combineSelections,
  drawSelectionOverlay,
  floodFillLayerCanvas,
  isPointSelected,
  rgbaToHex,
  stampBrushDot,
  type SelectionCombineMode,
} from "../editor/paint";

interface EditCanvasOverlayProps {
  paneIndex: number;
  session: EditSession;
  toolSettings: EditToolSettings;
  zoom: number;
  spacePanning: boolean;
  compositeCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  overlayCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  imageBoxRef: React.RefObject<HTMLDivElement | null>;
  onRedrawComposite: () => void;
  onUpdateSession: (next: EditSession) => void;
  onPickColor: (hex: string, target: "primary" | "secondary") => void;
  onFocusPane?: () => void;
  onTelemetry?: (telemetry: EditLiveTelemetry | null) => void;
}

interface TransformBox {
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  rotationRad: number;
  pivotOffsetX: number;
  pivotOffsetY: number;
}

type HandleId = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

type MoveHitTarget =
  | { kind: "pivot" }
  | { kind: "resize"; handle: HandleId; sx: -1 | 0 | 1; sy: -1 | 0 | 1 }
  | { kind: "translate" }
  | { kind: "rotate" };

type DragAction =
  | {
      kind: "stroke";
      pointerId: number;
      button: number;
      layerId: string;
      erase: boolean;
      pixelSnap: boolean;
      colorHex: string;
      startX: number;
      startY: number;
      startInBounds: boolean;
      moved: boolean;
      lastX: number;
      lastY: number;
      minX: number;
      minY: number;
      maxX: number;
      maxY: number;
      beforeCanvas: HTMLCanvasElement;
      beforeFull: ImageData | null;
    }
  | {
      kind: "select_box";
      mode: "rect" | "ellipse";
      selMode: SelectionCombineMode;
      baseSelection: EditSelection | null;
      pointerId: number;
      startX: number;
      startY: number;
      curX: number;
      curY: number;
      shiftHeld: boolean;
    }
  | {
      kind: "select_lasso";
      selMode: SelectionCombineMode;
      baseSelection: EditSelection | null;
      pointerId: number;
      points: Array<{ x: number; y: number }>;
    }
  | {
      kind: "transform";
      mode: MoveHitTarget;
      pointerId: number;
      startX: number;
      startY: number;
      startInBounds: boolean;
      moved: boolean;
      origFloating: FloatingSelectionState;
      liveFloating: FloatingSelectionState;
    }
  | {
      kind: "eyedrop";
      pointerId: number;
      target: "primary" | "secondary";
    }
  | {
      kind: "draw_shape";
      pointerId: number;
      button: number;
      startX: number;
      startY: number;
      curX: number;
      curY: number;
      shiftHeld: boolean;
      altHeld: boolean;
      baseSession: EditSession;
    };

const HANDLE_SPECS: Array<{ id: HandleId; sx: -1 | 0 | 1; sy: -1 | 0 | 1 }> = [
  { id: "nw", sx: -1, sy: -1 },
  { id: "n", sx: 0, sy: -1 },
  { id: "ne", sx: 1, sy: -1 },
  { id: "e", sx: 1, sy: 0 },
  { id: "se", sx: 1, sy: 1 },
  { id: "s", sx: 0, sy: 1 },
  { id: "sw", sx: -1, sy: 1 },
  { id: "w", sx: -1, sy: 0 },
];

// Clean curved double-arrow SVG cursor shown outside selection box when rotating in Move mode
const ROTATE_CURSOR = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='%23ffffff' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><path d='M21 12a9 9 0 1 1-3.2-6.9' stroke='%230f172a' stroke-width='4'/><path d='M21 12a9 9 0 1 1-3.2-6.9'/><polyline points='21 3 21 9 15 9' stroke='%230f172a' stroke-width='4'/><polyline points='21 3 21 9 15 9'/></svg>") 12 12, alias`;

function getActiveLayer(session: EditSession): EditLayer | null {
  return session.layers.find((l) => l.id === session.activeLayerId) ?? session.layers[0] ?? null;
}

function toImageCoords(
  clientX: number,
  clientY: number,
  el: HTMLElement,
  width: number,
  height: number,
): { x: number; y: number } {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
  const x = ((clientX - rect.left) / rect.width) * width;
  const y = ((clientY - rect.top) / rect.height) * height;
  return { x, y };
}

function makeRectFromPoints(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  square = false,
): SelectionRect {
  let ex = x1;
  let ey = y1;
  if (square) {
    const side = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    ex = x0 + (x1 >= x0 ? side : -side);
    ey = y0 + (y1 >= y0 ? side : -side);
  }
  const rx = Math.round(Math.min(x0, ex));
  const ry = Math.round(Math.min(y0, ey));
  const rw = Math.round(Math.abs(ex - x0));
  const rh = Math.round(Math.abs(ey - y0));
  return { x: rx, y: ry, w: rw, h: rh };
}

function makeShapeRect(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  square: boolean,
  fromCenter: boolean,
): SelectionRect {
  if (!fromCenter) {
    return makeRectFromPoints(x0, y0, x1, y1, square);
  }
  let hw = Math.abs(x1 - x0);
  let hh = Math.abs(y1 - y0);
  if (square) {
    hw = hh = Math.max(hw, hh);
  }
  return {
    x: Math.round(x0 - hw),
    y: Math.round(y0 - hh),
    w: Math.round(hw * 2),
    h: Math.round(hh * 2),
  };
}

function toLocal(px: number, py: number, box: TransformBox): { lx: number; ly: number } {
  const dx = px - box.centerX;
  const dy = py - box.centerY;
  const c = Math.cos(-box.rotationRad);
  const s = Math.sin(-box.rotationRad);
  return { lx: dx * c - dy * s, ly: dx * s + dy * c };
}

function toWorld(lx: number, ly: number, box: TransformBox): { x: number; y: number } {
  const c = Math.cos(box.rotationRad);
  const s = Math.sin(box.rotationRad);
  return {
    x: box.centerX + lx * c - ly * s,
    y: box.centerY + lx * s + ly * c,
  };
}

function hitTestMoveBox(
  px: number,
  py: number,
  box: TransformBox,
  zoom: number,
): MoveHitTarget {
  const tol = Math.max(5, 11 / Math.max(0.2, zoom));

  // 1. Center Pivot handle
  const pivX = box.centerX + box.pivotOffsetX;
  const pivY = box.centerY + box.pivotOffsetY;
  if (Math.hypot(px - pivX, py - pivY) <= tol * 1.25) {
    return { kind: "pivot" };
  }

  // 2. 8 Resize Handles
  let bestHandle: (typeof HANDLE_SPECS)[number] | null = null;
  let bestDist = tol;
  for (const h of HANDLE_SPECS) {
    const wp = toWorld(h.sx * (box.width / 2), h.sy * (box.height / 2), box);
    const d = Math.hypot(px - wp.x, py - wp.y);
    if (d <= bestDist) {
      bestDist = d;
      bestHandle = h;
    }
  }
  if (bestHandle) {
    return { kind: "resize", handle: bestHandle.id, sx: bestHandle.sx, sy: bestHandle.sy };
  }

  // 3. Inside rotated bounds -> Move; Outside -> Rotate
  const { lx, ly } = toLocal(px, py, box);
  if (Math.abs(lx) <= box.width / 2 && Math.abs(ly) <= box.height / 2) {
    return { kind: "translate" };
  }
  return { kind: "rotate" };
}

function cursorForResizeHandle(sx: -1 | 0 | 1, sy: -1 | 0 | 1, rotRad: number): string {
  const baseAngle = Math.atan2(sy, sx) + rotRad;
  let deg = ((baseAngle * 180) / Math.PI) % 180;
  if (deg < 0) deg += 180;
  if (deg < 22.5 || deg >= 157.5) return "ew-resize";
  if (deg < 67.5) return "nwse-resize";
  if (deg < 112.5) return "ns-resize";
  return "nesw-resize";
}

function drawTransformBoxOverlay(
  ctx: CanvasRenderingContext2D,
  box: TransformBox,
  zoom: number,
  dashOffset: number,
): void {
  const z = Math.max(0.15, zoom);
  const lw = Math.max(1, 1.5 / z);
  const nubSize = Math.max(4, 8 / z);

  ctx.save();
  ctx.translate(box.centerX, box.centerY);
  ctx.rotate(box.rotationRad);

  const hw = box.width / 2;
  const hh = box.height / 2;

  // Marching-ants bounding rectangle
  ctx.lineWidth = lw;
  ctx.strokeStyle = "#0f172a";
  ctx.strokeRect(-hw, -hh, box.width, box.height);
  ctx.setLineDash([Math.max(3, 5 / z), Math.max(3, 5 / z)]);
  ctx.lineDashOffset = -dashOffset;
  ctx.strokeStyle = "#38bdf8";
  ctx.strokeRect(-hw, -hh, box.width, box.height);
  ctx.setLineDash([]);

  // 8 corner and edge resize handles
  for (const h of HANDLE_SPECS) {
    const hx = h.sx * hw;
    const hy = h.sy * hh;
    ctx.fillStyle = "#f8fafc";
    ctx.strokeStyle = "#0284c7";
    ctx.lineWidth = lw;
    ctx.fillRect(hx - nubSize / 2, hy - nubSize / 2, nubSize, nubSize);
    ctx.strokeRect(hx - nubSize / 2, hy - nubSize / 2, nubSize, nubSize);
  }
  ctx.restore();

  // Center Pivot crosshair & circle (drawn in world coordinates relative to box center)
  const pivX = box.centerX + box.pivotOffsetX;
  const pivY = box.centerY + box.pivotOffsetY;
  const pivR = Math.max(4.5, 8 / z);

  ctx.save();
  if (Math.hypot(box.pivotOffsetX, box.pivotOffsetY) > 2) {
    ctx.setLineDash([Math.max(2, 3 / z), Math.max(2, 3 / z)]);
    ctx.strokeStyle = "rgba(56, 189, 248, 0.55)";
    ctx.lineWidth = lw * 0.85;
    ctx.beginPath();
    ctx.moveTo(box.centerX, box.centerY);
    ctx.lineTo(pivX, pivY);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.beginPath();
  ctx.arc(pivX, pivY, pivR, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
  ctx.fill();
  ctx.lineWidth = lw * 1.1;
  ctx.strokeStyle = "#f8fafc";
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(pivX - pivR * 0.65, pivY);
  ctx.lineTo(pivX + pivR * 0.65, pivY);
  ctx.moveTo(pivX, pivY - pivR * 0.65);
  ctx.lineTo(pivX, pivY + pivR * 0.65);
  ctx.strokeStyle = "#38bdf8";
  ctx.stroke();
  ctx.restore();
}

export const EditCanvasOverlay: React.FC<EditCanvasOverlayProps> = ({
  paneIndex,
  session,
  toolSettings,
  zoom,
  spacePanning,
  compositeCanvasRef,
  overlayCanvasRef,
  imageBoxRef,
  onRedrawComposite,
  onUpdateSession,
  onPickColor,
  onFocusPane,
  onTelemetry,
}) => {
  const dragRef = useRef<DragAction | null>(null);
  const hoverPtRef = useRef<{ x: number; y: number } | null>(null);
  const dashOffsetRef = useRef<number>(0);
  const containerOverlayRef = useRef<HTMLDivElement | null>(null);
  const previewPillRef = useRef<HTMLDivElement | null>(null);
  const previewSwatchRef = useRef<HTMLSpanElement | null>(null);
  const previewTextRef = useRef<HTMLSpanElement | null>(null);
  const [hoverCursor, setHoverCursor] = useState<string>("crosshair");
  const [textDraft, setTextDraft] = useState<{
    editingLayerId: string | null;
    meta: TextLayerMeta;
  } | null>(null);
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const textDragRef = useRef<{
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const isPanPassive = spacePanning || toolSettings.tool === "hand";

  const commitActiveTextDraft = (targetSession: EditSession = session): EditSession => {
    if (!textDraft) return targetSession;
    const trimmed = textDraft.meta.text;
    const settled =
      trimmed.trim().length > 0
        ? upsertTextLayer(targetSession, textDraft.editingLayerId, textDraft.meta)
        : targetSession;
    setTextDraft(null);
    return settled;
  };

  // Keep open inline text draft synced with toolbar font/size/alignment/color controls
  useEffect(() => {
    if (!textDraft || toolSettings.tool !== "text") return;
    setTextDraft((prev) =>
      prev
        ? {
            ...prev,
            meta: {
              ...prev.meta,
              fontFamily: toolSettings.textFontFamily,
              fontSize: toolSettings.textFontSize,
              bold: toolSettings.textBold,
              italic: toolSettings.textItalic,
              align: toolSettings.textAlign,
              color: toolSettings.primaryColor,
              strokeColor: toolSettings.secondaryColor,
              strokeWidth: toolSettings.textStrokeWidth,
            },
          }
        : null,
    );
  }, [
    toolSettings.tool,
    toolSettings.textFontFamily,
    toolSettings.textFontSize,
    toolSettings.textBold,
    toolSettings.textItalic,
    toolSettings.textAlign,
    toolSettings.primaryColor,
    toolSettings.secondaryColor,
    toolSettings.textStrokeWidth,
  ]);

  // Auto-commit active inline text when switching away from the Text tool
  useEffect(() => {
    if (toolSettings.tool !== "text" && textDraft) {
      const next = commitActiveTextDraft(session);
      if (next !== session) onUpdateSession(next);
    }
  }, [toolSettings.tool]);

  // Active box for Move handles (live drag box > session.floating > active selection in Move mode)
  const getVisibleTransformBox = (): TransformBox | null => {
    const drag = dragRef.current;
    if (drag?.kind === "transform") {
      return drag.liveFloating;
    }
    if (session.floating) {
      return session.floating;
    }
    if (toolSettings.tool === "move" && session.selection) {
      const b = session.selection.bounds;
      return {
        centerX: b.x + b.w / 2,
        centerY: b.y + b.h / 2,
        width: b.w,
        height: b.h,
        rotationRad: 0,
        pivotOffsetX: 0,
        pivotOffsetY: 0,
      };
    }
    return null;
  };

  const redrawOverlay = () => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const transformBox = getVisibleTransformBox();

    if (transformBox) {
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        drawTransformBoxOverlay(ctx, transformBox, zoom, dashOffsetRef.current);
      }
      return;
    }

    drawSelectionOverlay(canvas, session.selection, zoom, dashOffsetRef.current);

    const drag = dragRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (drag?.kind === "select_box") {
      const raw = makeRectFromPoints(
        drag.startX,
        drag.startY,
        drag.curX,
        drag.curY,
        drag.shiftHeld,
      );
      const rect = clampRect(raw, session.width, session.height);
      const lw = Math.max(1, 1.5 / Math.max(0.2, zoom));
      ctx.save();
      ctx.fillStyle =
        drag.selMode === "subtract" ? "rgba(244, 63, 94, 0.14)" : "rgba(56, 189, 248, 0.12)";
      ctx.strokeStyle = drag.selMode === "subtract" ? "#fda4af" : "#f8fafc";
      ctx.lineWidth = lw;
      ctx.setLineDash([Math.max(3, 5 / zoom), Math.max(3, 5 / zoom)]);
      if (drag.mode === "ellipse") {
        ctx.beginPath();
        ctx.ellipse(
          rect.x + rect.w / 2,
          rect.y + rect.h / 2,
          rect.w / 2,
          rect.h / 2,
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
        ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
      }
      ctx.restore();
    } else if (drag?.kind === "select_lasso" && drag.points.length >= 2) {
      const lw = Math.max(1, 1.5 / Math.max(0.2, zoom));
      ctx.save();
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = lw;
      ctx.setLineDash([Math.max(3, 5 / zoom), Math.max(3, 5 / zoom)]);
      ctx.beginPath();
      ctx.moveTo(drag.points[0].x, drag.points[0].y);
      for (let i = 1; i < drag.points.length; i++) {
        ctx.lineTo(drag.points[i].x, drag.points[i].y);
      }
      ctx.stroke();
      ctx.restore();
    } else if (drag?.kind === "draw_shape") {
      const rect = makeShapeRect(
        drag.startX,
        drag.startY,
        drag.curX,
        drag.curY,
        drag.shiftHeld,
        drag.altHeld,
      );
      if (rect.w >= 1 && rect.h >= 1) {
        drawStyledShape(ctx, rect.x, rect.y, rect.w, rect.h, {
          template: toolSettings.shapeTemplate,
          mode: toolSettings.shapeMode,
          primaryColor:
            drag.button === 2 ? toolSettings.secondaryColor : toolSettings.primaryColor,
          secondaryColor:
            drag.button === 2 ? toolSettings.primaryColor : toolSettings.secondaryColor,
          strokeWidth: toolSettings.shapeStrokeWidth,
          opacity: toolSettings.opacity / 100,
        });
      }
    }

    // Hover brush/eraser preview circle
    const hover = hoverPtRef.current;
    const t = toolSettings.tool;
    if (hover && !isPanPassive && (t === "brush" || t === "pencil" || t === "eraser")) {
      const lw = Math.max(0.8, 1.2 / Math.max(0.25, zoom));
      const size = t === "pencil" ? Math.max(1, Math.round(toolSettings.brushSize)) : toolSettings.brushSize;
      ctx.save();
      ctx.lineWidth = lw;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
      if (t === "pencil") {
        const px = Math.floor(hover.x - size / 2);
        const py = Math.floor(hover.y - size / 2);
        ctx.strokeRect(px, py, size, size);
      } else {
        ctx.beginPath();
        ctx.arc(hover.x, hover.y, Math.max(0.5, size / 2), 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = "rgba(15, 23, 42, 0.7)";
        ctx.beginPath();
        ctx.arc(hover.x, hover.y, Math.max(0.5, size / 2 + lw), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  };

  useEffect(() => {
    redrawOverlay();
  });

  // Gentle marching ants for non-masked selection or active Transform box
  useEffect(() => {
    const animateBox = Boolean(session.floating || (session.selection && !session.selection.mask));
    if (!animateBox) return;
    const id = window.setInterval(() => {
      dashOffsetRef.current = (dashOffsetRef.current + 1.5) % 1000;
      redrawOverlay();
    }, 110);
    return () => window.clearInterval(id);
  }, [session.selection, session.floating, toolSettings.tool, zoom]);

  const readCompositePixel = (
    x: number,
    y: number,
  ): { hex: string; r: number; g: number; b: number; a: number } | null => {
    const comp = compositeCanvasRef.current;
    if (!comp) return null;
    if (x < 0 || y < 0 || x >= comp.width || y >= comp.height) return null;
    const ctx = comp.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const px = Math.floor(x);
    const py = Math.floor(y);
    const d = ctx.getImageData(px, py, 1, 1).data;
    return {
      hex: rgbaToHex(d[0], d[1], d[2]),
      r: d[0],
      g: d[1],
      b: d[2],
      a: d[3],
    };
  };

  const sampleCompositeColor = (x: number, y: number, target: "primary" | "secondary") => {
    const sampled = readCompositePixel(x, y);
    if (sampled) {
      onPickColor(sampled.hex, target);
    }
    return sampled;
  };

  const updateCursorPreviewAndTelemetry = (
    clientX: number,
    clientY: number,
    x: number,
    y: number,
    altKey: boolean,
  ) => {
    const t = toolSettings.tool;
    const isSelectTool =
      t === "select_rect" || t === "select_ellipse" || t === "select_lasso" || t === "wand";
    const isEyedropHover = t === "eyedropper" || (altKey && !isSelectTool);
    const sampled = isEyedropHover ? readCompositePixel(x, y) : null;

    const pill = previewPillRef.current;
    const parent = containerOverlayRef.current;
    if (pill && parent && previewSwatchRef.current && previewTextRef.current) {
      if (sampled) {
        const pRect = parent.getBoundingClientRect();
        const left = Math.min(pRect.width - 110, Math.max(6, clientX - pRect.left + 16));
        const top = Math.min(pRect.height - 32, Math.max(6, clientY - pRect.top + 16));
        pill.style.transform = `translate(${left}px, ${top}px)`;
        pill.style.opacity = "1";
        previewSwatchRef.current.style.backgroundColor = sampled.hex;
        previewTextRef.current.textContent = `${sampled.hex.toUpperCase()} (${sampled.r},${sampled.g},${sampled.b})`;
      } else {
        pill.style.opacity = "0";
      }
    }

    if (!onTelemetry) return;
    const drag = dragRef.current;
    let liveSelection: SelectionRect | null = session.selection?.bounds ?? null;
    let liveTransform: EditLiveTelemetry["liveTransform"] = null;

    if (drag?.kind === "select_box") {
      const raw = makeRectFromPoints(
        drag.startX,
        drag.startY,
        drag.curX,
        drag.curY,
        drag.shiftHeld,
      );
      const ix0 = Math.max(0, raw.x);
      const iy0 = Math.max(0, raw.y);
      const ix1 = Math.min(session.width, raw.x + raw.w);
      const iy1 = Math.min(session.height, raw.y + raw.h);
      liveSelection =
        ix1 > ix0 && iy1 > iy0 ? { x: ix0, y: iy0, w: ix1 - ix0, h: iy1 - iy0 } : null;
    } else if (drag?.kind === "select_lasso" && drag.points.length >= 2) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of drag.points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      const ix0 = Math.max(0, Math.floor(minX));
      const iy0 = Math.max(0, Math.floor(minY));
      const ix1 = Math.min(session.width, Math.ceil(maxX));
      const iy1 = Math.min(session.height, Math.ceil(maxY));
      liveSelection =
        ix1 > ix0 && iy1 > iy0 ? { x: ix0, y: iy0, w: ix1 - ix0, h: iy1 - iy0 } : null;
    } else if (drag?.kind === "draw_shape") {
      const rect = makeShapeRect(
        drag.startX,
        drag.startY,
        drag.curX,
        drag.curY,
        drag.shiftHeld,
        drag.altHeld,
      );
      liveSelection = rect.w >= 1 && rect.h >= 1 ? rect : null;
    } else if (drag?.kind === "transform") {
      const f = drag.liveFloating;
      liveTransform = {
        x: Math.round(f.centerX - f.width / 2),
        y: Math.round(f.centerY - f.height / 2),
        w: Math.round(f.width),
        h: Math.round(f.height),
        angleDeg: Math.round((f.rotationRad * 180) / Math.PI),
      };
    } else if (session.floating) {
      const f = session.floating;
      liveTransform = {
        x: Math.round(f.centerX - f.width / 2),
        y: Math.round(f.centerY - f.height / 2),
        w: Math.round(f.width),
        h: Math.round(f.height),
        angleDeg: Math.round((f.rotationRad * 180) / Math.PI),
      };
    }

    onTelemetry({
      paneIndex,
      cursorX: x >= 0 && y >= 0 && x < session.width && y < session.height ? x : null,
      cursorY: x >= 0 && y >= 0 && x < session.width && y < session.height ? y : null,
      liveSelection,
      liveTransform,
      hoverColor: sampled,
    });
  };

  const applyMaskToLayerRect = (
    layerCanvas: HTMLCanvasElement,
    beforeFull: ImageData,
    sel: EditSelection,
    rx: number,
    ry: number,
    rw: number,
    rh: number,
  ) => {
    const ctx = layerCanvas.getContext("2d");
    if (!ctx) return;
    const b = clampRect({ x: rx, y: ry, w: rw, h: rh }, session.width, session.height);
    const cur = ctx.getImageData(b.x, b.y, b.w, b.h);
    for (let row = 0; row < b.h; row++) {
      const gy = b.y + row;
      for (let col = 0; col < b.w; col++) {
        const gx = b.x + col;
        if (!isPointSelected(sel, gx, gy)) {
          const dstI = (row * b.w + col) * 4;
          const srcI = (gy * session.width + gx) * 4;
          cur.data[dstI] = beforeFull.data[srcI];
          cur.data[dstI + 1] = beforeFull.data[srcI + 1];
          cur.data[dstI + 2] = beforeFull.data[srcI + 2];
          cur.data[dstI + 3] = beforeFull.data[srcI + 3];
        }
      }
    }
    ctx.putImageData(cur, b.x, b.y);
  };

  const stampSegment = (
    drag: Extract<DragAction, { kind: "stroke" }>,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ) => {
    const layer = session.layers.find((l) => l.id === drag.layerId);
    const ctx = layer?.canvas.getContext("2d");
    if (!layer || !ctx) return;

    const size = drag.pixelSnap
      ? Math.max(1, Math.round(toolSettings.brushSize))
      : toolSettings.brushSize;
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const step = drag.pixelSnap ? 0.5 : Math.max(0.8, size * 0.2);
    const steps = Math.max(1, Math.ceil(dist / step));

    const sel = session.selection;
    ctx.save();
    if (sel && !sel.mask) {
      ctx.beginPath();
      ctx.rect(sel.bounds.x, sel.bounds.y, sel.bounds.w, sel.bounds.h);
      ctx.clip();
    }

    for (let i = 0; i <= steps; i++) {
      const t = steps === 0 ? 0 : i / steps;
      const sx = x0 + (x1 - x0) * t;
      const sy = y0 + (y1 - y0) * t;
      stampBrushDot(
        ctx,
        sx,
        sy,
        size,
        toolSettings.hardness,
        toolSettings.opacity,
        drag.colorHex,
        drag.erase,
        drag.pixelSnap,
      );
    }
    ctx.restore();

    const pad = Math.ceil(size / 2) + 3;
    const segMinX = Math.floor(Math.min(x0, x1) - pad);
    const segMinY = Math.floor(Math.min(y0, y1) - pad);
    const segMaxX = Math.ceil(Math.max(x0, x1) + pad);
    const segMaxY = Math.ceil(Math.max(y0, y1) + pad);

    if (sel?.mask && drag.beforeFull) {
      applyMaskToLayerRect(
        layer.canvas,
        drag.beforeFull,
        sel,
        segMinX,
        segMinY,
        segMaxX - segMinX,
        segMaxY - segMinY,
      );
    }

    drag.minX = Math.min(drag.minX, segMinX);
    drag.minY = Math.min(drag.minY, segMinY);
    drag.maxX = Math.max(drag.maxX, segMaxX);
    drag.maxY = Math.max(drag.maxY, segMaxY);
    onRedrawComposite();
  };

  const applyTransformStep = (
    drag: Extract<DragAction, { kind: "transform" }>,
    x: number,
    y: number,
    shiftKey: boolean,
  ) => {
    const orig = drag.origFloating;
    const next: FloatingSelectionState = { ...orig };

    if (drag.mode.kind === "translate") {
      let dx = x - drag.startX;
      let dy = y - drag.startY;
      if (shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      next.centerX = orig.centerX + dx;
      next.centerY = orig.centerY + dy;
    } else if (drag.mode.kind === "pivot") {
      let ox = x - orig.centerX;
      let oy = y - orig.centerY;
      const snapTol = Math.max(2, 5 / Math.max(0.25, zoom));
      if (Math.hypot(ox, oy) <= snapTol) {
        ox = 0;
        oy = 0;
      }
      next.pivotOffsetX = ox;
      next.pivotOffsetY = oy;
    } else if (drag.mode.kind === "rotate") {
      const px = orig.centerX + orig.pivotOffsetX;
      const py = orig.centerY + orig.pivotOffsetY;
      const a0 = Math.atan2(drag.startY - py, drag.startX - px);
      const a1 = Math.atan2(y - py, x - px);
      let dTheta = a1 - a0;
      if (shiftKey) {
        const snapRad = Math.PI / 12; // 15 deg
        const target = Math.round((orig.rotationRad + dTheta) / snapRad) * snapRad;
        dTheta = target - orig.rotationRad;
      }
      const cos = Math.cos(dTheta);
      const sin = Math.sin(dTheta);
      const vx = -orig.pivotOffsetX;
      const vy = -orig.pivotOffsetY;
      const nvx = vx * cos - vy * sin;
      const nvy = vx * sin + vy * cos;
      next.centerX = px + nvx;
      next.centerY = py + nvy;
      next.pivotOffsetX = -nvx;
      next.pivotOffsetY = -nvy;
      next.rotationRad = orig.rotationRad + dTheta;
    } else if (drag.mode.kind === "resize") {
      const { sx, sy } = drag.mode;
      const { lx, ly } = toLocal(x, y, orig);
      const w0 = orig.width;
      const h0 = orig.height;
      const ax = -sx * (w0 / 2);
      const ay = -sy * (h0 / 2);

      const rawSpanX = sx !== 0 ? sx * (lx - ax) : w0;
      const rawSpanY = sy !== 0 ? sy * (ly - ay) : h0;
      const signX = rawSpanX < 0 ? -1 : 1;
      const signY = rawSpanY < 0 ? -1 : 1;

      let magW = Math.abs(rawSpanX);
      let magH = Math.abs(rawSpanY);
      if (shiftKey && sx !== 0 && sy !== 0) {
        const scale = Math.max(magW / Math.max(1, w0), magH / Math.max(1, h0));
        magW = w0 * scale;
        magH = h0 * scale;
      }

      const signedW = signX * magW;
      const signedH = signY * magH;
      const dLocalX = sx !== 0 ? ax + sx * (signedW / 2) : 0;
      const dLocalY = sy !== 0 ? ay + sy * (signedH / 2) : 0;
      const cos = Math.cos(orig.rotationRad);
      const sin = Math.sin(orig.rotationRad);
      next.centerX = orig.centerX + dLocalX * cos - dLocalY * sin;
      next.centerY = orig.centerY + dLocalX * sin + dLocalY * cos;
      next.width = magW;
      next.height = magH;
      next.flipX = Boolean(orig.flipX) !== (sx !== 0 && signX < 0);
      next.flipY = Boolean(orig.flipY) !== (sy !== 0 && signY < 0);
    }

    drag.liveFloating = next;
    const layer = session.layers.find((l) => l.id === next.layerId);
    if (layer) {
      renderFloatingToCanvas(layer.canvas, next);
      onRedrawComposite();
    }
    redrawOverlay();
  };

  const updateCursorForPoint = (x: number, y: number) => {
    if (isPanPassive) {
      setHoverCursor("grab");
      return;
    }
    if (toolSettings.tool === "move" || (toolSettings.tool === "shape" && session.floating)) {
      const box = getVisibleTransformBox();
      if (!box) {
        setHoverCursor(toolSettings.tool === "move" ? "move" : "crosshair");
        return;
      }
      const hit = hitTestMoveBox(x, y, box, zoom);
      if (hit.kind === "pivot") setHoverCursor("crosshair");
      else if (hit.kind === "resize") setHoverCursor(cursorForResizeHandle(hit.sx, hit.sy, box.rotationRad));
      else if (hit.kind === "rotate") {
        setHoverCursor(toolSettings.tool === "move" ? ROTATE_CURSOR : "crosshair");
      } else setHoverCursor("move");
      return;
    }
    if (toolSettings.tool === "text") {
      setHoverCursor("text");
      return;
    }
    setHoverCursor("crosshair");
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    onFocusPane?.();
    if (e.button === 1 || isPanPassive) return;
    if (e.button !== 0 && e.button !== 2) return;

    const imageBox = imageBoxRef.current;
    if (!imageBox) return;
    e.stopPropagation();

    const { x, y } = toImageCoords(e.clientX, e.clientY, imageBox, session.width, session.height);
    const inBounds = x >= 0 && y >= 0 && x < session.width && y < session.height;
    const targetColorSlot = e.button === 2 ? "secondary" : "primary";

    const t = toolSettings.tool;
    const isSelectTool =
      t === "select_rect" || t === "select_ellipse" || t === "select_lasso" || t === "wand";

    if (t === "eyedropper" || (e.altKey && !isSelectTool)) {
      if (!inBounds && (session.selection || session.floating)) {
        onUpdateSession(commitFloatingSelection(session, true));
        return;
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = { kind: "eyedrop", pointerId: e.pointerId, target: targetColorSlot };
      if (inBounds) sampleCompositeColor(x, y, targetColorSlot);
      updateCursorPreviewAndTelemetry(e.clientX, e.clientY, x, y, true);
      return;
    }

    const layer = getActiveLayer(session);
    if (!layer) return;

    const selMode: SelectionCombineMode = e.ctrlKey ? "add" : e.altKey ? "subtract" : "replace";
    if (t === "wand") {
      if (!inBounds) {
        if (selMode === "replace" && (session.selection || session.floating)) {
          onUpdateSession(commitFloatingSelection(session, true));
        }
        return;
      }
      const nextWand = buildMagicWandSelection(
        layer.canvas,
        Math.floor(x),
        Math.floor(y),
        toolSettings.tolerance,
      );
      const combined = combineSelections(session.selection, nextWand, selMode);
      onUpdateSession({ ...session, selection: combined, floating: null, revision: session.revision + 1 });
      return;
    }

    if (t === "bucket") {
      if (!inBounds) {
        if (session.selection || session.floating) {
          onUpdateSession(commitFloatingSelection(session, true));
        }
        return;
      }
      const colorHex = e.button === 2 ? toolSettings.secondaryColor : toolSettings.primaryColor;
      const res = floodFillLayerCanvas(
        layer.canvas,
        Math.floor(x),
        Math.floor(y),
        colorHex,
        toolSettings.opacity,
        toolSettings.tolerance,
        session.selection,
      );
      if (res) {
        onRedrawComposite();
        onUpdateSession(
          commitLayerPatch(session, layer.id, res.bounds, res.before, res.after, "Paint Bucket"),
        );
      }
      return;
    }

    if (t === "text") {
      const hadOpenDraft = Boolean(textDraft);
      const settledText = commitActiveTextDraft(
        session.floating ? commitFloatingSelection(session, true) : session,
      );
      if (settledText !== session) {
        onUpdateSession(settledText);
      }
      if (!inBounds) {
        if (!hadOpenDraft && (settledText.selection || settledText.floating)) {
          onUpdateSession(commitFloatingSelection(settledText, true));
        }
        return;
      }
      const existing = hitTestTextLayer(settledText, x, y);
      if (existing?.textMeta) {
        if (settledText.activeLayerId !== existing.id) {
          onUpdateSession({ ...settledText, activeLayerId: existing.id });
        }
        setTextDraft({
          editingLayerId: existing.id,
          meta: { ...existing.textMeta },
        });
      } else {
        setTextDraft({
          editingLayerId: null,
          meta: {
            text: "",
            x: Math.round(x),
            y: Math.round(y),
            fontFamily: toolSettings.textFontFamily,
            fontSize: toolSettings.textFontSize,
            bold: toolSettings.textBold,
            italic: toolSettings.textItalic,
            align: toolSettings.textAlign,
            color: toolSettings.primaryColor,
            strokeColor: toolSettings.secondaryColor,
            strokeWidth: toolSettings.textStrokeWidth,
          },
        });
      }
      window.setTimeout(() => textAreaRef.current?.focus(), 0);
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);

    if (t === "shape") {
      if (session.floating) {
        const mode = hitTestMoveBox(x, y, session.floating, zoom);
        if (mode.kind !== "rotate") {
          dragRef.current = {
            kind: "transform",
            mode,
            pointerId: e.pointerId,
            startX: x,
            startY: y,
            startInBounds: inBounds,
            moved: false,
            origFloating: { ...session.floating },
            liveFloating: { ...session.floating },
          };
          redrawOverlay();
          return;
        }
      }
      const baseSession = session.floating
        ? commitFloatingSelection(session, true)
        : session;
      if (baseSession !== session) {
        onUpdateSession(baseSession);
      }
      dragRef.current = {
        kind: "draw_shape",
        pointerId: e.pointerId,
        button: e.button,
        startX: x,
        startY: y,
        curX: x,
        curY: y,
        shiftHeld: e.shiftKey,
        altHeld: e.altKey,
        baseSession,
      };
      redrawOverlay();
      return;
    }

    if (t === "select_rect" || t === "select_ellipse") {
      dragRef.current = {
        kind: "select_box",
        mode: t === "select_ellipse" ? "ellipse" : "rect",
        selMode,
        baseSelection: session.selection,
        pointerId: e.pointerId,
        startX: x,
        startY: y,
        curX: x,
        curY: y,
        shiftHeld: e.shiftKey,
      };
      redrawOverlay();
      return;
    }

    if (t === "select_lasso") {
      dragRef.current = {
        kind: "select_lasso",
        selMode,
        baseSelection: session.selection,
        pointerId: e.pointerId,
        points: [{ x, y }],
      };
      redrawOverlay();
      return;
    }

    if (t === "move") {
      if (!session.floating && !session.selection && !inBounds) {
        return;
      }
      // Reuse existing unclipped floating selection if active, otherwise lift cleanly once!
      const hadFloating = Boolean(session.floating);
      const liftedSession = session.floating ? session : liftFloatingSelection(session);
      const floating = liftedSession.floating;
      if (!floating) return;
      const mode = hitTestMoveBox(x, y, floating, zoom);
      // Defer persisting lift on pure outside clicks until pointer moves or finishes in-bounds
      if (hadFloating || inBounds) {
        if (!session.floating) onUpdateSession(liftedSession);
      }
      dragRef.current = {
        kind: "transform",
        mode,
        pointerId: e.pointerId,
        startX: x,
        startY: y,
        startInBounds: inBounds,
        moved: false,
        origFloating: { ...floating },
        liveFloating: { ...floating },
      };
      redrawOverlay();
      return;
    }

    if (t === "brush" || t === "pencil" || t === "eraser") {
      const beforeCanvas = cloneLayerCanvas(layer.canvas);
      const sel = session.selection;
      const beforeFull =
        sel?.mask
          ? beforeCanvas.getContext("2d", { willReadFrequently: true })?.getImageData(0, 0, session.width, session.height) ?? null
          : null;
      const colorHex = e.button === 2 ? toolSettings.secondaryColor : toolSettings.primaryColor;
      const strokeDrag: Extract<DragAction, { kind: "stroke" }> = {
        kind: "stroke",
        pointerId: e.pointerId,
        button: e.button,
        layerId: layer.id,
        erase: t === "eraser",
        pixelSnap: t === "pencil",
        colorHex,
        startX: x,
        startY: y,
        startInBounds: inBounds,
        moved: false,
        lastX: x,
        lastY: y,
        minX: Math.floor(x),
        minY: Math.floor(y),
        maxX: Math.ceil(x),
        maxY: Math.ceil(y),
        beforeCanvas,
        beforeFull,
      };
      dragRef.current = strokeDrag;
      if (inBounds) {
        stampSegment(strokeDrag, x, y, x, y);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const imageBox = imageBoxRef.current;
    if (!imageBox) return;
    const { x, y } = toImageCoords(e.clientX, e.clientY, imageBox, session.width, session.height);
    hoverPtRef.current = { x, y };

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) {
      updateCursorForPoint(x, y);
      updateCursorPreviewAndTelemetry(e.clientX, e.clientY, x, y, e.altKey);
      redrawOverlay();
      return;
    }
    e.stopPropagation();

    if (drag.kind === "eyedrop") {
      sampleCompositeColor(x, y, drag.target);
      updateCursorPreviewAndTelemetry(e.clientX, e.clientY, x, y, true);
      return;
    }

    if (drag.kind === "stroke") {
      if (Math.hypot(x - drag.startX, y - drag.startY) >= 2) drag.moved = true;
      stampSegment(drag, drag.lastX, drag.lastY, x, y);
      drag.lastX = x;
      drag.lastY = y;
      updateCursorPreviewAndTelemetry(e.clientX, e.clientY, x, y, e.altKey);
      redrawOverlay();
      return;
    }

    if (drag.kind === "select_box") {
      drag.curX = x;
      drag.curY = y;
      drag.shiftHeld = e.shiftKey;
      updateCursorPreviewAndTelemetry(e.clientX, e.clientY, x, y, e.altKey);
      redrawOverlay();
      return;
    }

    if (drag.kind === "select_lasso") {
      const prev = drag.points[drag.points.length - 1];
      if (!prev || Math.hypot(x - prev.x, y - prev.y) >= 1.5) {
        drag.points.push({ x, y });
        updateCursorPreviewAndTelemetry(e.clientX, e.clientY, x, y, e.altKey);
        redrawOverlay();
      }
      return;
    }

    if (drag.kind === "draw_shape") {
      drag.curX = x;
      drag.curY = y;
      drag.shiftHeld = e.shiftKey;
      drag.altHeld = e.altKey;
      updateCursorPreviewAndTelemetry(e.clientX, e.clientY, x, y, e.altKey);
      redrawOverlay();
      return;
    }

    if (drag.kind === "transform") {
      if (Math.hypot(x - drag.startX, y - drag.startY) >= 2) drag.moved = true;
      applyTransformStep(drag, x, y, e.shiftKey);
      updateCursorPreviewAndTelemetry(e.clientX, e.clientY, x, y, e.altKey);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (drag.kind === "eyedrop") {
      return;
    }

    if (drag.kind === "stroke") {
      if (!drag.startInBounds && !drag.moved) {
        if (session.selection || session.floating) {
          onUpdateSession(commitFloatingSelection(session, true));
        }
        redrawOverlay();
        return;
      }
      const layer = session.layers.find((l) => l.id === drag.layerId);
      const lctx = layer?.canvas.getContext("2d");
      const bctx = drag.beforeCanvas.getContext("2d");
      if (layer && lctx && bctx) {
        const bounds = clampRect(
          {
            x: drag.minX,
            y: drag.minY,
            w: Math.max(1, drag.maxX - drag.minX),
            h: Math.max(1, drag.maxY - drag.minY),
          },
          session.width,
          session.height,
        );
        const before = bctx.getImageData(bounds.x, bounds.y, bounds.w, bounds.h);
        const after = lctx.getImageData(bounds.x, bounds.y, bounds.w, bounds.h);
        const label =
          drag.erase ? "Eraser Stroke" : drag.pixelSnap ? "Pencil Stroke" : "Brush Stroke";
        onUpdateSession(commitLayerPatch(session, layer.id, bounds, before, after, label));
      }
      redrawOverlay();
      return;
    }

    if (drag.kind === "select_box") {
      const raw = makeRectFromPoints(
        drag.startX,
        drag.startY,
        drag.curX,
        drag.curY,
        e.shiftKey || drag.shiftHeld,
      );
      const ix0 = Math.max(0, raw.x);
      const iy0 = Math.max(0, raw.y);
      const ix1 = Math.min(session.width, raw.x + raw.w);
      const iy1 = Math.min(session.height, raw.y + raw.h);
      let nextPiece: EditSelection | null = null;
      if (ix1 - ix0 >= 2 && iy1 - iy0 >= 2) {
        if (drag.mode === "ellipse") {
          nextPiece = buildEllipseSelection(session.width, session.height, raw);
        } else {
          nextPiece = {
            width: session.width,
            height: session.height,
            bounds: clampRect(raw, session.width, session.height),
          };
        }
      }
      const combined = combineSelections(drag.baseSelection, nextPiece, drag.selMode);
      onUpdateSession({ ...session, selection: combined, floating: null, revision: session.revision + 1 });
      return;
    }

    if (drag.kind === "select_lasso") {
      const piece = buildLassoSelection(session.width, session.height, drag.points);
      const combined = combineSelections(drag.baseSelection, piece, drag.selMode);
      onUpdateSession({ ...session, selection: combined, floating: null, revision: session.revision + 1 });
      return;
    }

    if (drag.kind === "draw_shape") {
      const rect = makeShapeRect(
        drag.startX,
        drag.startY,
        drag.curX,
        drag.curY,
        e.shiftKey || drag.shiftHeld,
        e.altKey || drag.altHeld,
      );
      if (rect.w >= 2 && rect.h >= 2) {
        const primary =
          drag.button === 2 ? toolSettings.secondaryColor : toolSettings.primaryColor;
        const secondary =
          drag.button === 2 ? toolSettings.primaryColor : toolSettings.secondaryColor;
        const { bitmap, pad } = buildShapeFloatingBitmap(rect.w, rect.h, {
          template: toolSettings.shapeTemplate,
          mode: toolSettings.shapeMode,
          primaryColor: primary,
          secondaryColor: secondary,
          strokeWidth: toolSettings.shapeStrokeWidth,
          opacity: toolSettings.opacity / 100,
        });
        const mounted = mountFloatingBitmap(
          drag.baseSession,
          bitmap,
          rect.x - pad,
          rect.y - pad,
          `Shape: ${toolSettings.shapeTemplate}`,
        );
        onUpdateSession(mounted);
      }
      redrawOverlay();
      return;
    }

    if (drag.kind === "transform") {
      if (!drag.startInBounds && !drag.moved && (session.selection || session.floating)) {
        onUpdateSession(commitFloatingSelection(session, true));
        redrawOverlay();
        return;
      }
      // Persist updated floating transform WITHOUT baking/clipping so user can drag, pause, rotate,
      // move off-canvas and back freely until committing via Enter / Ctrl+D / tool switch!
      onUpdateSession({
        ...session,
        floating: drag.liveFloating,
        dirty: true,
        revision: session.revision + 1,
      });
      redrawOverlay();
    }
  };

  const handlePointerLeave = () => {
    hoverPtRef.current = null;
    if (previewPillRef.current) {
      previewPillRef.current.style.opacity = "0";
    }
    onTelemetry?.({
      paneIndex,
      cursorX: null,
      cursorY: null,
      liveSelection: session.selection?.bounds ?? null,
      liveTransform: session.floating
        ? {
            x: Math.round(session.floating.centerX - session.floating.width / 2),
            y: Math.round(session.floating.centerY - session.floating.height / 2),
            w: Math.round(session.floating.width),
            h: Math.round(session.floating.height),
            angleDeg: Math.round((session.floating.rotationRad * 180) / Math.PI),
          }
        : null,
      hoverColor: null,
    });
    redrawOverlay();
  };

  // Compute screen-space anchor for inline Text Layer editor box
  const inlineTextPos = (() => {
    if (!textDraft || !imageBoxRef.current || !containerOverlayRef.current) return null;
    const imgRect = imageBoxRef.current.getBoundingClientRect();
    const hostRect = containerOverlayRef.current.getBoundingClientRect();
    if (imgRect.width <= 0 || imgRect.height <= 0) return null;
    const scaleX = imgRect.width / Math.max(1, session.width);
    const scaleY = imgRect.height / Math.max(1, session.height);
    const left = imgRect.left - hostRect.left + textDraft.meta.x * scaleX;
    const top = imgRect.top - hostRect.top + textDraft.meta.y * scaleY;
    return { left, top, scaleX, scaleY };
  })();

  return (
    <div
      ref={containerOverlayRef}
      onContextMenu={(e) => {
        if (!isPanPassive) e.preventDefault();
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      style={{
        cursor: isPanPassive ? "grab" : hoverCursor,
      }}
      className={`absolute inset-0 select-none z-10 ${
        isPanPassive ? "pointer-events-none" : ""
      }`}
    >
      {/* Inline On-Canvas Text Layer Editor */}
      {textDraft && inlineTextPos && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          style={{
            left: `${inlineTextPos.left}px`,
            top: `${inlineTextPos.top}px`,
            transform:
              textDraft.meta.align === "center"
                ? "translateX(-50%)"
                : textDraft.meta.align === "right"
                  ? "translateX(-100%)"
                  : undefined,
          }}
          className="absolute z-40 min-w-[160px] max-w-[460px] rounded-lg border border-sky-400 bg-neutral-950/75 backdrop-blur-xs shadow-2xl overflow-visible"
        >
          <div
            onPointerDown={(e) => {
              e.stopPropagation();
              textDragRef.current = {
                startClientX: e.clientX,
                startClientY: e.clientY,
                origX: textDraft.meta.x,
                origY: textDraft.meta.y,
              };
              const onMove = (ev: PointerEvent) => {
                const td = textDragRef.current;
                if (!td) return;
                const dx = (ev.clientX - td.startClientX) / Math.max(0.05, inlineTextPos.scaleX);
                const dy = (ev.clientY - td.startClientY) / Math.max(0.05, inlineTextPos.scaleY);
                setTextDraft((prev) =>
                  prev
                    ? {
                        ...prev,
                        meta: {
                          ...prev.meta,
                          x: Math.round(td.origX + dx),
                          y: Math.round(td.origY + dy),
                        },
                      }
                    : null,
                );
              };
              const onUp = () => {
                textDragRef.current = null;
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
              };
              window.addEventListener("pointermove", onMove);
              window.addEventListener("pointerup", onUp);
            }}
            className="h-6 px-2 bg-neutral-900/95 border-b border-neutral-800 flex items-center justify-between gap-2 text-[10px] text-neutral-300 cursor-move rounded-t-lg"
          >
            <span className="inline-flex items-center gap-1 text-sky-300 font-medium">
              <GripHorizontal className="w-3 h-3" />
              {textDraft.editingLayerId ? "Edit Text Layer" : "New Text Layer"}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  const next = commitActiveTextDraft(session);
                  if (next !== session) onUpdateSession(next);
                }}
                title="Apply Text (Ctrl+Enter)"
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500 hover:bg-sky-400 text-neutral-950 font-semibold cursor-pointer"
              >
                <Check className="w-2.5 h-2.5" />
                Apply
              </button>
              <button
                type="button"
                onClick={() => setTextDraft(null)}
                title="Cancel (Esc)"
                className="p-0.5 rounded text-neutral-400 hover:text-white hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>

          <textarea
            ref={textAreaRef}
            rows={2}
            value={textDraft.meta.text}
            placeholder="Type text..."
            onChange={(e) => {
              const val = e.target.value;
              setTextDraft((prev) =>
                prev ? { ...prev, meta: { ...prev.meta, text: val } } : null,
              );
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                const next = commitActiveTextDraft(session);
                if (next !== session) onUpdateSession(next);
              } else if (e.key === "Escape") {
                e.preventDefault();
                setTextDraft(null);
              }
            }}
            style={{
              fontFamily: textDraft.meta.fontFamily,
              fontSize: `${Math.max(12, Math.min(72, Math.round(textDraft.meta.fontSize * zoom)))}px`,
              fontWeight: textDraft.meta.bold ? 700 : 400,
              fontStyle: textDraft.meta.italic ? "italic" : "normal",
              textAlign: textDraft.meta.align,
              color: textDraft.meta.color,
              WebkitTextStroke:
                textDraft.meta.strokeWidth > 0
                  ? `${Math.max(1, textDraft.meta.strokeWidth * zoom)}px ${textDraft.meta.strokeColor}`
                  : undefined,
            }}
            className="w-full min-w-[200px] bg-transparent px-2 py-1.5 leading-tight focus:outline-none resize both select-text"
          />
        </div>
      )}

      {/* Floating zero-lag Eyedropper / Alt-pick pixel color preview pill */}
      <div
        ref={previewPillRef}
        style={{ opacity: 0 }}
        className="pointer-events-none absolute left-0 top-0 z-30 flex items-center gap-1.5 px-2 py-1 rounded-md bg-neutral-950/95 border border-neutral-700 shadow-xl text-[10px] font-mono text-neutral-100 transition-opacity duration-75"
      >
        <span
          ref={previewSwatchRef}
          className="w-3.5 h-3.5 rounded-xs border border-white/40 shrink-0"
        />
        <span ref={previewTextRef} />
      </div>
    </div>
  );
};
