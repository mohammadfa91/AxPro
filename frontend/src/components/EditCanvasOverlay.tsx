import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import type {
  EditLayer,
  EditLiveTelemetry,
  EditSelection,
  EditSession,
  EditToolSettings,
  FloatingSelectionState,
  LineToolMeta,
  SelectionRect,
  ShapeToolMeta,
  TextToolMeta,
} from "../editor/types";
import {
  cancelFloatingSelection,
  cloneLayerCanvas,
  commitFloatingSelection,
  commitLayerPatch,
  liftFloatingSelection,
  mountFloatingBitmap,
  mountLineFloating,
  renderFloatingToCanvas,
  stepFloatingTransform,
  updateFloatingLineMeta,
  updateFloatingTextMeta,
} from "../editor/composite";
import {
  type BSplineNode,
  getBSplineBounds,
  hitTestBSplineNode,
  traceClosedBSplinePath,
} from "../editor/bspline";
import {
  buildLineFloatingBitmap,
  buildShapeFloatingBitmap,
  drawStyledLine,
  drawStyledShape,
} from "../editor/shapes";
import { buildTextFloatingBitmap } from "../editor/textLayer";
import {
  buildBSplineSelection,
  buildEllipseSelection,
  buildLassoSelection,
  buildMagicWandSelection,
  clampRect,
  combineSelections,
  drawSelectionTintOnly,
  extractMaskBoundarySegments,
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
  panX?: number;
  panY?: number;
  spacePanning: boolean;
  compositeCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  overlayCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  imageBoxRef: React.RefObject<HTMLDivElement | null>;
  onRedrawComposite: () => void;
  onUpdateSession: (next: EditSession) => void;
  onPickColor: (hex: string, target: "primary" | "secondary") => void;
  onPanBy?: (dPanX: number, dPanY: number) => void;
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
      kind: "bspline_node";
      pointerId: number;
      nodeIndex: number;
      startX: number;
      startY: number;
      moved: boolean;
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
    }
  | {
      kind: "draw_line";
      pointerId: number;
      button: number;
      startX: number;
      startY: number;
      curX: number;
      curY: number;
      shiftHeld: boolean;
      moved: boolean;
      baseSession: EditSession;
    }
  | {
      kind: "edit_line";
      pointerId: number;
      part: "p1" | "p2" | "move";
      startX: number;
      startY: number;
      origFloating: FloatingSelectionState;
      liveMeta: LineToolMeta;
      moved: boolean;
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
  allowPivot = false,
): MoveHitTarget {
  const z = Math.max(0.15, zoom);
  const screenTol = 8 / z;
  const { lx, ly } = toLocal(px, py, box);
  const insideBox = Math.abs(lx) <= box.width / 2 && Math.abs(ly) <= box.height / 2;
  // When inside a tiny box at high zoom, keep the center 50% dedicated to Move
  const handleTol = insideBox
    ? Math.min(screenTol, Math.max(0.2, Math.min(box.width, box.height) * 0.25))
    : screenTol;

  // 1. Center Pivot handle (only interactive when pivot edit mode is active via double-click)
  if (allowPivot) {
    const pivX = box.centerX + box.pivotOffsetX;
    const pivY = box.centerY + box.pivotOffsetY;
    if (Math.hypot(px - pivX, py - pivY) <= screenTol * 1.25) {
      return { kind: "pivot" };
    }
  }

  // 2. 8 Resize Handles
  let bestHandle: (typeof HANDLE_SPECS)[number] | null = null;
  let bestDist = handleTol;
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
  if (insideBox) {
    return { kind: "translate" };
  }
  return { kind: "rotate" };
}

function snapLineEndpoint(
  anchorX: number,
  anchorY: number,
  targetX: number,
  targetY: number,
  shiftHeld: boolean,
): { x: number; y: number } {
  if (!shiftHeld) {
    return { x: Math.round(targetX), y: Math.round(targetY) };
  }
  const dx = targetX - anchorX;
  const dy = targetY - anchorY;
  const len = Math.hypot(dx, dy);
  if (len < 1e-3) return { x: Math.round(anchorX), y: Math.round(anchorY) };
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * (Math.PI / 12);
  return {
    x: Math.round(anchorX + Math.cos(angle) * len),
    y: Math.round(anchorY + Math.sin(angle) * len),
  };
}

function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-4) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / lenSq));
  return Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
}

function hitTestLineHandles(
  px: number,
  py: number,
  meta: LineToolMeta,
  zoom: number,
): "p1" | "p2" | "move" | null {
  const tol = 9 / Math.max(0.15, zoom);
  if (Math.hypot(px - meta.x1, py - meta.y1) <= tol) return "p1";
  if (Math.hypot(px - meta.x2, py - meta.y2) <= tol) return "p2";
  if (distToSegment(px, py, meta.x1, meta.y1, meta.x2, meta.y2) <= Math.max(tol, meta.strokeWidth / 2 + 4 / Math.max(0.25, zoom))) {
    return "move";
  }
  return null;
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

interface ScreenMapper {
  offsetX: number;
  offsetY: number;
  scaleX: number;
  scaleY: number;
  toX: (ix: number) => number;
  toY: (iy: number) => number;
}

function drawTransformBoxOverlay(
  ctx: CanvasRenderingContext2D,
  box: TransformBox,
  mapper: ScreenMapper,
  dashOffset: number,
  showPivot = false,
): void {
  const lw = 1.5;
  const nubSize = 8;
  const sx = mapper.toX(box.centerX);
  const sy = mapper.toY(box.centerY);
  const sw = box.width * mapper.scaleX;
  const sh = box.height * mapper.scaleY;

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(box.rotationRad);

  const hw = sw / 2;
  const hh = sh / 2;

  // Marching-ants bounding rectangle in crisp screen pixels
  ctx.lineWidth = lw;
  ctx.strokeStyle = "#0f172a";
  ctx.strokeRect(-hw, -hh, sw, sh);
  ctx.setLineDash([5, 5]);
  ctx.lineDashOffset = -dashOffset;
  ctx.strokeStyle = "#38bdf8";
  ctx.strokeRect(-hw, -hh, sw, sh);
  ctx.setLineDash([]);

  // 8 corner and edge resize handles
  for (const h of HANDLE_SPECS) {
    const hx = h.sx * hw;
    const hy = h.sy * hh;
    ctx.fillStyle = "#f8fafc";
    ctx.strokeStyle = "#0284c7";
    ctx.lineWidth = 1.25;
    ctx.fillRect(hx - nubSize / 2, hy - nubSize / 2, nubSize, nubSize);
    ctx.strokeRect(hx - nubSize / 2, hy - nubSize / 2, nubSize, nubSize);
  }
  ctx.restore();

  // Center Pivot crosshair & circle (shown only when double-clicked into pivot edit mode)
  if (!showPivot) return;
  const pivX = mapper.toX(box.centerX + box.pivotOffsetX);
  const pivY = mapper.toY(box.centerY + box.pivotOffsetY);
  const pivR = 7.5;

  ctx.save();
  if (Math.hypot(box.pivotOffsetX * mapper.scaleX, box.pivotOffsetY * mapper.scaleY) > 4) {
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = "rgba(56, 189, 248, 0.55)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(pivX, pivY);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.beginPath();
  ctx.arc(pivX, pivY, pivR, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
  ctx.fill();
  ctx.lineWidth = 1.5;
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

const AUTO_PAN_EDGE_PX = 28;
const AUTO_PAN_BORDER_SPEED = 360;
const AUTO_PAN_MAX_SPEED = 960;
const AUTO_PAN_OUTSIDE_RAMP_PX = 120;
const AUTO_PAN_VIEW_PAD = 24;

function computeAutoPanSpeed(overflowPx: number): number {
  if (overflowPx <= 0) return 0;
  if (overflowPx <= AUTO_PAN_EDGE_PX) {
    return (overflowPx / AUTO_PAN_EDGE_PX) * AUTO_PAN_BORDER_SPEED;
  }
  const extraT = Math.min(1, (overflowPx - AUTO_PAN_EDGE_PX) / AUTO_PAN_OUTSIDE_RAMP_PX);
  return AUTO_PAN_BORDER_SPEED + extraT * (AUTO_PAN_MAX_SPEED - AUTO_PAN_BORDER_SPEED);
}

function computeAxisAutoPan(
  cursor: number,
  minEdge: number,
  maxEdge: number,
  imgMin: number,
  imgMax: number,
  dtSec: number,
): number {
  if (cursor < minEdge + AUTO_PAN_EDGE_PX) {
    const overflow = minEdge + AUTO_PAN_EDGE_PX - cursor;
    const maxAllowed = minEdge + AUTO_PAN_VIEW_PAD - imgMin;
    if (maxAllowed <= 0.5) return 0;
    return Math.min(maxAllowed, computeAutoPanSpeed(overflow) * dtSec);
  }
  if (cursor > maxEdge - AUTO_PAN_EDGE_PX) {
    const overflow = cursor - (maxEdge - AUTO_PAN_EDGE_PX);
    const maxAllowed = imgMax - (maxEdge - AUTO_PAN_VIEW_PAD);
    if (maxAllowed <= 0.5) return 0;
    return -Math.min(maxAllowed, computeAutoPanSpeed(overflow) * dtSec);
  }
  return 0;
}

export const EditCanvasOverlay: React.FC<EditCanvasOverlayProps> = ({
  paneIndex,
  session,
  toolSettings,
  zoom,
  panX = 0,
  panY = 0,
  spacePanning,
  compositeCanvasRef,
  overlayCanvasRef,
  imageBoxRef,
  onRedrawComposite,
  onUpdateSession,
  onPickColor,
  onPanBy,
  onFocusPane,
  onTelemetry,
}) => {
  const dragRef = useRef<DragAction | null>(null);
  const hoverPtRef = useRef<{ x: number; y: number } | null>(null);
  const dashOffsetRef = useRef<number>(0);
  const containerOverlayRef = useRef<HTMLDivElement | null>(null);
  const screenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskBoundaryCacheRef = useRef<{ mask: Uint8Array; segs: Float32Array } | null>(null);
  const previewPillRef = useRef<HTMLDivElement | null>(null);
  const previewSwatchRef = useRef<HTMLSpanElement | null>(null);
  const previewTextRef = useRef<HTMLSpanElement | null>(null);
  const [hoverCursor, setHoverCursor] = useState<string>("crosshair");
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const bsplineNodesRef = useRef<BSplineNode[]>([]);
  const [bsplineNodes, setBsplineNodes] = useState<BSplineNode[]>([]);
  const [bsplineNextCorner, setBsplineNextCorner] = useState(false);
  const bsplineNextCornerRef = useRef(false);
  bsplineNextCornerRef.current = bsplineNextCorner;
  const [pivotEditMode, setPivotEditMode] = useState(false);
  const pivotEditModeRef = useRef(false);
  pivotEditModeRef.current = pivotEditMode;
  const bsplineBaseSelRef = useRef<EditSelection | null>(null);
  const bsplineSelModeRef = useRef<SelectionCombineMode>("replace");
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const settingsRef = useRef(toolSettings);
  settingsRef.current = toolSettings;
  const onUpdateSessionRef = useRef(onUpdateSession);
  onUpdateSessionRef.current = onUpdateSession;
  const onPanByRef = useRef(onPanBy);
  onPanByRef.current = onPanBy;
  const lastClientRef = useRef<{ x: number; y: number } | null>(null);
  const lastAltKeyRef = useRef<boolean>(false);
  const pointerInsideOverlayRef = useRef<boolean>(false);
  const autoPanRafRef = useRef<number | null>(null);
  const autoPanLastTsRef = useRef<number>(0);

  const setBsplineDraft = (next: BSplineNode[]) => {
    bsplineNodesRef.current = next;
    setBsplineNodes(next);
  };

  const isPanPassive = spacePanning || toolSettings.tool === "hand";
  const isPanPassiveRef = useRef(isPanPassive);
  isPanPassiveRef.current = isPanPassive;

  const stopAutoPan = () => {
    if (autoPanRafRef.current !== null) {
      window.cancelAnimationFrame(autoPanRafRef.current);
      autoPanRafRef.current = null;
    }
    autoPanLastTsRef.current = 0;
  };

  const isAutoPanActive = (): boolean => {
    if (!onPanByRef.current || isPanPassiveRef.current) return false;
    const drag = dragRef.current;
    if (drag) {
      return (
        drag.kind === "select_box" ||
        drag.kind === "select_lasso" ||
        drag.kind === "bspline_node"
      );
    }
    return (
      settingsRef.current.tool === "select_bspline" &&
      bsplineNodesRef.current.length > 0 &&
      pointerInsideOverlayRef.current
    );
  };

  const autoPanTick = (ts: number) => {
    if (!isAutoPanActive()) {
      stopAutoPan();
      return;
    }
    const lastClient = lastClientRef.current;
    const hostEl = containerOverlayRef.current;
    const imgEl = imageBoxRef.current;
    const panFn = onPanByRef.current;
    if (!lastClient || !hostEl || !imgEl || !panFn) {
      autoPanRafRef.current = window.requestAnimationFrame(autoPanTick);
      return;
    }
    const dtSec =
      autoPanLastTsRef.current > 0
        ? Math.min(0.05, Math.max(0.001, (ts - autoPanLastTsRef.current) / 1000))
        : 1 / 60;
    autoPanLastTsRef.current = ts;

    const hostRect = hostEl.getBoundingClientRect();
    const imgRect = imgEl.getBoundingClientRect();
    const dPanX = computeAxisAutoPan(
      lastClient.x,
      hostRect.left,
      hostRect.right,
      imgRect.left,
      imgRect.right,
      dtSec,
    );
    const dPanY = computeAxisAutoPan(
      lastClient.y,
      hostRect.top,
      hostRect.bottom,
      imgRect.top,
      imgRect.bottom,
      dtSec,
    );
    if (Math.abs(dPanX) > 0.01 || Math.abs(dPanY) > 0.01) {
      panFn(dPanX, dPanY);
    }
    autoPanRafRef.current = window.requestAnimationFrame(autoPanTick);
  };

  const ensureAutoPanRunning = () => {
    if (!isAutoPanActive()) {
      stopAutoPan();
      return;
    }
    if (autoPanRafRef.current === null) {
      autoPanLastTsRef.current = 0;
      autoPanRafRef.current = window.requestAnimationFrame(autoPanTick);
    }
  };

  // Active box for Move handles (excluded when active floating element is a 2-point Straight Line)
  const getVisibleTransformBox = (): TransformBox | null => {
    const drag = dragRef.current;
    if (drag?.kind === "edit_line" || drag?.kind === "draw_line") return null;
    if (session.floating?.lineMeta) return null;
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
    const imgCanvas = overlayCanvasRef.current;
    const transformBox = getVisibleTransformBox();
    const drag = dragRef.current;

    // 1. Image-space canvas holds ONLY pixel-aligned fill tint + live raster Shape bitmap preview
    if (imgCanvas) {
      if (transformBox) {
        imgCanvas.getContext("2d")?.clearRect(0, 0, imgCanvas.width, imgCanvas.height);
      } else {
        drawSelectionTintOnly(imgCanvas, session.selection);
        if (drag?.kind === "draw_shape") {
          const ictx = imgCanvas.getContext("2d");
          if (ictx) {
            const rect = makeShapeRect(
              drag.startX,
              drag.startY,
              drag.curX,
              drag.curY,
              drag.shiftHeld,
              drag.altHeld,
            );
            if (rect.w >= 1 && rect.h >= 1) {
              drawStyledShape(ictx, rect.x, rect.y, rect.w, rect.h, {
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
        } else if (drag?.kind === "draw_line") {
          const ictx = imgCanvas.getContext("2d");
          if (ictx) {
            drawStyledLine(ictx, drag.startX, drag.startY, drag.curX, drag.curY, {
              color: drag.button === 2 ? toolSettings.secondaryColor : toolSettings.primaryColor,
              strokeWidth: toolSettings.lineWidth,
              opacity: toolSettings.opacity / 100,
            });
          }
        }
      }
    }

    // 2. Unscaled HiDPI screen-space canvas renders ALL lines, Bezier curves, handles & ants crisply at any zoom
    const sCanvas = screenCanvasRef.current;
    const hostEl = containerOverlayRef.current;
    const imgEl = imageBoxRef.current;
    if (!sCanvas || !hostEl || !imgEl) return;

    const hostRect = hostEl.getBoundingClientRect();
    const imgRect = imgEl.getBoundingClientRect();
    if (hostRect.width <= 0 || hostRect.height <= 0 || imgRect.width <= 0 || imgRect.height <= 0) {
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const targetW = Math.max(1, Math.round(hostRect.width * dpr));
    const targetH = Math.max(1, Math.round(hostRect.height * dpr));
    if (sCanvas.width !== targetW || sCanvas.height !== targetH) {
      sCanvas.width = targetW;
      sCanvas.height = targetH;
    }

    const sctx = sCanvas.getContext("2d");
    if (!sctx) return;
    sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    sctx.clearRect(0, 0, hostRect.width, hostRect.height);

    const scaleX = imgRect.width / Math.max(1, session.width);
    const scaleY = imgRect.height / Math.max(1, session.height);
    const offsetX = imgRect.left - hostRect.left;
    const offsetY = imgRect.top - hostRect.top;
    const mapper: ScreenMapper = {
      offsetX,
      offsetY,
      scaleX,
      scaleY,
      toX: (ix) => offsetX + ix * scaleX,
      toY: (iy) => offsetY + iy * scaleY,
    };

    if (transformBox) {
      drawTransformBoxOverlay(
        sctx,
        transformBox,
        mapper,
        dashOffsetRef.current,
        pivotEditModeRef.current,
      );
      return;
    }

    const activeLineMeta =
      drag?.kind === "edit_line"
        ? drag.liveMeta
        : drag?.kind === "draw_line"
          ? {
              x1: drag.startX,
              y1: drag.startY,
              x2: drag.curX,
              y2: drag.curY,
              color: toolSettings.primaryColor,
              strokeWidth: toolSettings.lineWidth,
              opacity: toolSettings.opacity / 100,
            }
          : session.floating?.lineMeta ?? null;

    if (activeLineMeta) {
      const sx1 = mapper.toX(activeLineMeta.x1);
      const sy1 = mapper.toY(activeLineMeta.y1);
      const sx2 = mapper.toX(activeLineMeta.x2);
      const sy2 = mapper.toY(activeLineMeta.y2);
      sctx.save();
      sctx.setLineDash([4, 4]);
      sctx.lineWidth = 1.25;
      sctx.strokeStyle = "rgba(56, 189, 248, 0.85)";
      sctx.beginPath();
      sctx.moveTo(sx1, sy1);
      sctx.lineTo(sx2, sy2);
      sctx.stroke();
      sctx.setLineDash([]);

      for (const [hx, hy, fill, ring] of [
        [sx1, sy1, "#34d399", "#0f172a"],
        [sx2, sy2, "#38bdf8", "#0f172a"],
      ] as const) {
        sctx.beginPath();
        sctx.arc(hx, hy, 5.5, 0, Math.PI * 2);
        sctx.fillStyle = fill;
        sctx.fill();
        sctx.lineWidth = 1.75;
        sctx.strokeStyle = ring;
        sctx.stroke();
      }
      sctx.restore();
      return;
    }

    // Active selection marching ants in crisp 1.25px screen pixels
    if (session.selection) {
      const sel = session.selection;
      if (!sel.mask) {
        const sx = mapper.toX(sel.bounds.x);
        const sy = mapper.toY(sel.bounds.y);
        const sw = sel.bounds.w * scaleX;
        const sh = sel.bounds.h * scaleY;
        sctx.save();
        sctx.fillStyle = "rgba(56, 189, 248, 0.08)";
        sctx.fillRect(sx, sy, sw, sh);
        sctx.lineWidth = 1.25;
        sctx.strokeStyle = "#0f172a";
        sctx.strokeRect(sx + 0.5, sy + 0.5, Math.max(0, sw - 1), Math.max(0, sh - 1));
        sctx.setLineDash([5, 5]);
        sctx.lineDashOffset = -dashOffsetRef.current;
        sctx.strokeStyle = "#f8fafc";
        sctx.strokeRect(sx + 0.5, sy + 0.5, Math.max(0, sw - 1), Math.max(0, sh - 1));
        sctx.restore();
      } else {
        if (maskBoundaryCacheRef.current?.mask !== sel.mask) {
          maskBoundaryCacheRef.current = {
            mask: sel.mask,
            segs: extractMaskBoundarySegments(sel),
          };
        }
        const segs = maskBoundaryCacheRef.current.segs;
        if (segs.length >= 4) {
          sctx.save();
          sctx.beginPath();
          for (let i = 0; i < segs.length; i += 4) {
            sctx.moveTo(mapper.toX(segs[i]), mapper.toY(segs[i + 1]));
            sctx.lineTo(mapper.toX(segs[i + 2]), mapper.toY(segs[i + 3]));
          }
          sctx.lineWidth = 1.3;
          sctx.strokeStyle = "#0f172a";
          sctx.stroke();
          sctx.setLineDash([4, 4]);
          sctx.lineDashOffset = -dashOffsetRef.current;
          sctx.strokeStyle = "#f8fafc";
          sctx.stroke();
          sctx.restore();
        }
      }
    }

    if (drag?.kind === "select_box") {
      const raw = makeRectFromPoints(
        drag.startX,
        drag.startY,
        drag.curX,
        drag.curY,
        drag.shiftHeld,
      );
      const rect = clampRect(raw, session.width, session.height);
      const sx = mapper.toX(rect.x);
      const sy = mapper.toY(rect.y);
      const sw = rect.w * scaleX;
      const sh = rect.h * scaleY;
      sctx.save();
      sctx.fillStyle =
        drag.selMode === "subtract" ? "rgba(244, 63, 94, 0.14)" : "rgba(56, 189, 248, 0.12)";
      sctx.strokeStyle = drag.selMode === "subtract" ? "#fda4af" : "#f8fafc";
      sctx.lineWidth = 1.5;
      sctx.setLineDash([5, 5]);
      if (drag.mode === "ellipse") {
        sctx.beginPath();
        sctx.ellipse(sx + sw / 2, sy + sh / 2, sw / 2, sh / 2, 0, 0, Math.PI * 2);
        sctx.fill();
        sctx.stroke();
      } else {
        sctx.fillRect(sx, sy, sw, sh);
        sctx.strokeRect(sx, sy, sw, sh);
      }
      sctx.restore();
    } else if (drag?.kind === "select_lasso" && drag.points.length >= 2) {
      sctx.save();
      sctx.strokeStyle = "#38bdf8";
      sctx.lineWidth = 1.5;
      sctx.setLineDash([5, 5]);
      sctx.beginPath();
      sctx.moveTo(mapper.toX(drag.points[0].x), mapper.toY(drag.points[0].y));
      for (let i = 1; i < drag.points.length; i++) {
        sctx.lineTo(mapper.toX(drag.points[i].x), mapper.toY(drag.points[i].y));
      }
      sctx.stroke();
      sctx.restore();
    } else if (toolSettings.tool === "select_bspline" && bsplineNodesRef.current.length > 0) {
      const nodes = bsplineNodesRef.current;
      const hover = hoverPtRef.current;
      const hoverNodeIdx = hover ? hitTestBSplineNode(nodes, hover.x, hover.y, zoom) : -1;
      const snapClose = nodes.length >= 3 && hoverNodeIdx === 0;
      const previewNodesImg: BSplineNode[] =
        drag?.kind === "bspline_node" || !hover || snapClose || hoverNodeIdx >= 0
          ? nodes
          : [...nodes, { x: hover.x, y: hover.y, sharp: bsplineNextCornerRef.current }];

      const previewNodesScreen: BSplineNode[] = previewNodesImg.map((p) => ({
        x: mapper.toX(p.x),
        y: mapper.toY(p.y),
        sharp: p.sharp,
      }));
      const nodesScreen = nodes.map((p) => ({
        x: mapper.toX(p.x),
        y: mapper.toY(p.y),
        sharp: p.sharp,
      }));

      sctx.save();
      if (traceClosedBSplinePath(sctx, previewNodesScreen)) {
        if (previewNodesScreen.length >= 3) {
          sctx.fillStyle = "rgba(56, 189, 248, 0.12)";
          sctx.fill();
        }
        sctx.lineWidth = 2.6;
        sctx.strokeStyle = "rgba(15, 23, 42, 0.85)";
        sctx.stroke();
        sctx.lineWidth = 1.5;
        sctx.strokeStyle = "#38bdf8";
        sctx.stroke();
      }

      // Dashed control cage lines in crisp screen pixels
      if (previewNodesScreen.length >= 2) {
        sctx.beginPath();
        sctx.moveTo(previewNodesScreen[0].x, previewNodesScreen[0].y);
        for (let i = 1; i < previewNodesScreen.length; i++) {
          sctx.lineTo(previewNodesScreen[i].x, previewNodesScreen[i].y);
        }
        if (previewNodesScreen.length >= 3) sctx.closePath();
        sctx.lineWidth = 1;
        sctx.setLineDash([4, 4]);
        sctx.strokeStyle = "rgba(148, 163, 184, 0.7)";
        sctx.stroke();
        sctx.setLineDash([]);
      }

      // Crisp screen-pixel CV handles (circle = smooth, diamond = sharp corner)
      const r = 4.5;
      for (let i = 0; i < nodesScreen.length; i++) {
        const pt = nodesScreen[i];
        const isFirstClose = i === 0 && snapClose;
        const isHot = i === hoverNodeIdx;
        sctx.beginPath();
        if (pt.sharp) {
          sctx.moveTo(pt.x, pt.y - r * 1.25);
          sctx.lineTo(pt.x + r * 1.25, pt.y);
          sctx.lineTo(pt.x, pt.y + r * 1.25);
          sctx.lineTo(pt.x - r * 1.25, pt.y);
          sctx.closePath();
          sctx.fillStyle = isHot ? "#fde68a" : "#fbbf24";
          sctx.strokeStyle = "#0f172a";
        } else {
          sctx.arc(pt.x, pt.y, isFirstClose ? r * 1.45 : r, 0, Math.PI * 2);
          sctx.fillStyle = isFirstClose ? "#34d399" : isHot ? "#7dd3fc" : "#0f172a";
          sctx.strokeStyle = isFirstClose ? "#022c22" : "#38bdf8";
        }
        sctx.lineWidth = 1.5;
        sctx.fill();
        sctx.stroke();
      }
      sctx.restore();
    }

    // Hover brush / pencil / eraser preview reticle in crisp screen pixels
    const hover = hoverPtRef.current;
    const t = toolSettings.tool;
    if (hover && !isPanPassive && (t === "brush" || t === "pencil" || t === "eraser")) {
      const size = t === "pencil" ? Math.max(1, Math.round(toolSettings.brushSize)) : toolSettings.brushSize;
      sctx.save();
      sctx.lineWidth = 1.2;
      if (t === "pencil") {
        const px = mapper.toX(Math.floor(hover.x - size / 2));
        const py = mapper.toY(Math.floor(hover.y - size / 2));
        const sw = size * scaleX;
        const sh = size * scaleY;
        sctx.strokeStyle = "rgba(15, 23, 42, 0.75)";
        sctx.strokeRect(px - 0.5, py - 0.5, sw + 1, sh + 1);
        sctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
        sctx.strokeRect(px, py, sw, sh);
      } else {
        const cx = mapper.toX(hover.x);
        const cy = mapper.toY(hover.y);
        const rad = Math.max(2, (size / 2) * scaleX);
        sctx.strokeStyle = "rgba(15, 23, 42, 0.75)";
        sctx.beginPath();
        sctx.arc(cx, cy, rad + 1, 0, Math.PI * 2);
        sctx.stroke();
        sctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
        sctx.beginPath();
        sctx.arc(cx, cy, rad, 0, Math.PI * 2);
        sctx.stroke();
      }
      sctx.restore();
    }
  };

  useEffect(() => {
    redrawOverlay();
  });

  useEffect(() => {
    const el = containerOverlayRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => redrawOverlay());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const commitBSplineDraft = (explicitNodes?: BSplineNode[]) => {
    const nodes = explicitNodes ?? bsplineNodesRef.current;
    const s = sessionRef.current;
    const cfg = settingsRef.current;
    dragRef.current = null;
    setBsplineDraft([]);
    setBsplineNextCorner(false);
    if (nodes.length < 3) {
      redrawOverlay();
      return;
    }
    const piece = buildBSplineSelection(s.width, s.height, nodes, {
      antialiased: cfg.antialiased,
      featherPx: cfg.selectionFeather,
    });
    const combined = combineSelections(bsplineBaseSelRef.current, piece, bsplineSelModeRef.current);
    bsplineBaseSelRef.current = null;
    bsplineSelModeRef.current = "replace";
    onUpdateSessionRef.current({
      ...s,
      selection: combined,
      floating: null,
      revision: s.revision + 1,
    });
  };

  const cancelBSplineDraft = () => {
    stopAutoPan();
    dragRef.current = null;
    bsplineBaseSelRef.current = null;
    bsplineSelModeRef.current = "replace";
    setBsplineDraft([]);
    setBsplineNextCorner(false);
    redrawOverlay();
  };

  const undoLastBSplineNode = () => {
    const cur = bsplineNodesRef.current;
    if (cur.length === 0) return;
    setBsplineDraft(cur.slice(0, -1));
    redrawOverlay();
  };

  // Reset pivot edit mode when leaving Move tool or clearing floating selection
  useEffect(() => {
    if (toolSettings.tool !== "move" || (!session.floating && !session.selection)) {
      setPivotEditMode(false);
    }
  }, [toolSettings.tool, session.floating, session.selection]);

  useEffect(() => {
    if (toolSettings.tool !== "move") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && pivotEditModeRef.current) {
        e.preventDefault();
        e.stopPropagation();
        setPivotEditMode(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [toolSettings.tool]);

  // Clear B-Spline draft when switching tools or image, and handle Enter/Esc/Backspace/V
  useEffect(() => {
    if (toolSettings.tool !== "select_bspline" && bsplineNodesRef.current.length > 0) {
      cancelBSplineDraft();
    }
  }, [toolSettings.tool, session.sourceKey]);

  useEffect(() => {
    if (toolSettings.tool !== "select_bspline") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (bsplineNodesRef.current.length === 0) return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        target.closest('input, textarea, select, [contenteditable="true"]')
      ) {
        return;
      }
      if (e.key === "Enter" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        commitBSplineDraft();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancelBSplineDraft();
      } else if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        e.stopPropagation();
        undoLastBSplineNode();
      } else if (e.key.toLowerCase() === "v" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        setBsplineNextCorner((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [toolSettings.tool]);

  // Gentle marching ants for active selection or Transform box
  useEffect(() => {
    const animateBox = Boolean(session.floating || session.selection);
    if (!animateBox) return;
    const id = window.setInterval(() => {
      dashOffsetRef.current = (dashOffsetRef.current + 1.5) % 1000;
      redrawOverlay();
    }, 110);
    return () => window.clearInterval(id);
  }, [session.selection, session.floating, toolSettings.tool, zoom]);

  // Keep live selection coordinates locked under the cursor immediately after viewport auto-pan
  useLayoutEffect(() => {
    if (!isAutoPanActive()) return;
    const lastClient = lastClientRef.current;
    const imageBox = imageBoxRef.current;
    if (!lastClient || !imageBox) return;
    const { x, y } = toImageCoords(
      lastClient.x,
      lastClient.y,
      imageBox,
      session.width,
      session.height,
    );
    hoverPtRef.current = { x, y };
    const drag = dragRef.current;
    if (drag?.kind === "select_box") {
      drag.curX = x;
      drag.curY = y;
    } else if (drag?.kind === "select_lasso") {
      const prev = drag.points[drag.points.length - 1];
      if (!prev || Math.hypot(x - prev.x, y - prev.y) >= 1.5) {
        drag.points.push({ x, y });
      }
    } else if (drag?.kind === "bspline_node") {
      if (Math.hypot(x - drag.startX, y - drag.startY) >= 2) drag.moved = true;
      bsplineNodesRef.current = bsplineNodesRef.current.map((n, idx) =>
        idx === drag.nodeIndex ? { ...n, x, y } : n,
      );
    }
    updateCursorPreviewAndTelemetry(lastClient.x, lastClient.y, x, y, lastAltKeyRef.current);
    redrawOverlay();
  }, [panX, panY, zoom]);

  useEffect(() => {
    if (!isAutoPanActive()) {
      stopAutoPan();
    }
  }, [toolSettings.tool, spacePanning]);

  useEffect(() => stopAutoPan, []);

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
      t === "select_rect" ||
      t === "select_ellipse" ||
      t === "select_lasso" ||
      t === "select_bspline" ||
      t === "wand";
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
    } else if (t === "select_bspline" && bsplineNodesRef.current.length >= 2) {
      liveSelection = getBSplineBounds(bsplineNodesRef.current, session.width, session.height);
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
    } else if (drag?.kind === "draw_line" || drag?.kind === "edit_line") {
      const lx1 = drag.kind === "draw_line" ? drag.startX : drag.liveMeta.x1;
      const ly1 = drag.kind === "draw_line" ? drag.startY : drag.liveMeta.y1;
      const lx2 = drag.kind === "draw_line" ? drag.curX : drag.liveMeta.x2;
      const ly2 = drag.kind === "draw_line" ? drag.curY : drag.liveMeta.y2;
      const x0 = Math.min(lx1, lx2);
      const y0 = Math.min(ly1, ly2);
      liveSelection = {
        x: Math.round(x0),
        y: Math.round(y0),
        w: Math.max(1, Math.round(Math.abs(lx2 - lx1))),
        h: Math.max(1, Math.round(Math.abs(ly2 - ly1))),
      };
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
        const m = sel.mask ? sel.mask[gy * session.width + gx] : isPointSelected(sel, gx, gy) ? 255 : 0;
        if (m >= 255) continue;
        const dstI = (row * b.w + col) * 4;
        const srcI = (gy * session.width + gx) * 4;
        if (m === 0) {
          cur.data[dstI] = beforeFull.data[srcI];
          cur.data[dstI + 1] = beforeFull.data[srcI + 1];
          cur.data[dstI + 2] = beforeFull.data[srcI + 2];
          cur.data[dstI + 3] = beforeFull.data[srcI + 3];
        } else {
          const alpha = m / 255;
          const inv = 1 - alpha;
          cur.data[dstI] = Math.round(beforeFull.data[srcI] * inv + cur.data[dstI] * alpha);
          cur.data[dstI + 1] = Math.round(beforeFull.data[srcI + 1] * inv + cur.data[dstI + 1] * alpha);
          cur.data[dstI + 2] = Math.round(beforeFull.data[srcI + 2] * inv + cur.data[dstI + 2] * alpha);
          cur.data[dstI + 3] = Math.round(beforeFull.data[srcI + 3] * inv + cur.data[dstI + 3] * alpha);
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
      let dx = Math.round(x - drag.startX);
      let dy = Math.round(y - drag.startY);
      if (shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      next.centerX = orig.centerX + dx;
      next.centerY = orig.centerY + dy;
    } else if (drag.mode.kind === "pivot") {
      let ox = x - orig.centerX;
      let oy = y - orig.centerY;
      const snapTol = 5 / Math.max(0.2, zoom);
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
      if (Math.abs(orig.rotationRad) < 1e-6) {
        magW = Math.max(1, Math.round(magW));
        magH = Math.max(1, Math.round(magH));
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
      if (orig.shapeMeta) {
        next.bitmap = buildShapeFloatingBitmap(
          Math.max(1, magW),
          Math.max(1, magH),
          orig.shapeMeta,
        );
      }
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
    if ((toolSettings.tool === "line" || toolSettings.tool === "move") && session.floating?.lineMeta) {
      const hit = hitTestLineHandles(x, y, session.floating.lineMeta, zoom);
      if (hit === "p1" || hit === "p2") {
        setHoverCursor("grab");
        return;
      }
      if (hit === "move") {
        setHoverCursor("move");
        return;
      }
      setHoverCursor("crosshair");
      return;
    }
    if (
      toolSettings.tool === "move" ||
      ((toolSettings.tool === "shape" || toolSettings.tool === "text") && session.floating)
    ) {
      const box = getVisibleTransformBox();
      if (!box) {
        setHoverCursor(
          toolSettings.tool === "move" ? "move" : toolSettings.tool === "text" ? "text" : "crosshair",
        );
        return;
      }
      const hit = hitTestMoveBox(x, y, box, zoom, pivotEditModeRef.current);
      if (hit.kind === "pivot") setHoverCursor("crosshair");
      else if (hit.kind === "resize") setHoverCursor(cursorForResizeHandle(hit.sx, hit.sy, box.rotationRad));
      else if (hit.kind === "rotate") {
        setHoverCursor(
          toolSettings.tool === "move"
            ? ROTATE_CURSOR
            : toolSettings.tool === "text"
              ? "text"
              : "crosshair",
        );
      } else setHoverCursor("move");
      return;
    }
    if (toolSettings.tool === "select_bspline") {
      const nodes = bsplineNodesRef.current;
      const hitIdx = nodes.length > 0 ? hitTestBSplineNode(nodes, x, y, zoom) : -1;
      setHoverCursor(hitIdx === 0 && nodes.length >= 3 ? "pointer" : hitIdx >= 0 ? "grab" : "crosshair");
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

    const t = toolSettings.tool;
    const isSelectTool =
      t === "select_rect" ||
      t === "select_ellipse" ||
      t === "select_lasso" ||
      t === "select_bspline" ||
      t === "wand";
    const imageBox = imageBoxRef.current;
    if (!imageBox) return;

    const { x, y } = toImageCoords(e.clientX, e.clientY, imageBox, session.width, session.height);
    const inBounds = x >= 0 && y >= 0 && x < session.width && y < session.height;
    const bsplineHitOnRight =
      e.button === 2 &&
      t === "select_bspline" &&
      hitTestBSplineNode(bsplineNodesRef.current, x, y, zoom) >= 0;

    const usesRightClickAction =
      (e.altKey && !isSelectTool) ||
      bsplineHitOnRight ||
      t === "brush" ||
      t === "pencil" ||
      t === "eraser" ||
      t === "bucket" ||
      t === "eyedropper" ||
      t === "line" ||
      t === "shape";
    if (e.button === 2 && !usesRightClickAction) return;

    e.stopPropagation();
    const targetColorSlot = e.button === 2 ? "secondary" : "primary";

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
      if (session.floating?.textMeta) {
        const mode = hitTestMoveBox(x, y, session.floating, zoom);
        if (mode.kind !== "rotate") {
          e.currentTarget.setPointerCapture(e.pointerId);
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
      const settled = session.floating ? commitFloatingSelection(session, true) : session;
      if (!inBounds) {
        if (settled !== session) onUpdateSession(settled);
        return;
      }
      const textMeta: TextToolMeta = {
        text: "",
        fontFamily: toolSettings.textFontFamily,
        fontSize: toolSettings.textFontSize,
        bold: toolSettings.textBold,
        italic: toolSettings.textItalic,
        align: toolSettings.textAlign,
        color: toolSettings.primaryColor,
        strokeColor: toolSettings.secondaryColor,
        strokeWidth: toolSettings.textStrokeWidth,
        opacity: toolSettings.opacity / 100,
      };
      const bitmap = buildTextFloatingBitmap(textMeta);
      const mounted = mountFloatingBitmap(
        settled,
        bitmap,
        Math.round(x),
        Math.round(y),
        "Text",
        { textMeta },
      );
      onUpdateSession(mounted);
      window.setTimeout(() => textAreaRef.current?.focus(), 0);
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);

    if (t === "line") {
      if (session.floating?.lineMeta && e.button === 0) {
        const hit = hitTestLineHandles(x, y, session.floating.lineMeta, zoom);
        if (hit) {
          dragRef.current = {
            kind: "edit_line",
            pointerId: e.pointerId,
            part: hit,
            startX: x,
            startY: y,
            origFloating: { ...session.floating },
            liveMeta: { ...session.floating.lineMeta },
            moved: false,
          };
          redrawOverlay();
          return;
        }
      }
      const baseSession = session.floating ? commitFloatingSelection(session, true) : session;
      if (baseSession !== session) {
        onUpdateSession(baseSession);
      }
      const sx = Math.round(x);
      const sy = Math.round(y);
      dragRef.current = {
        kind: "draw_line",
        pointerId: e.pointerId,
        button: e.button,
        startX: sx,
        startY: sy,
        curX: sx,
        curY: sy,
        shiftHeld: e.shiftKey,
        moved: false,
        baseSession,
      };
      redrawOverlay();
      return;
    }

    if (t === "shape") {
      if (session.floating) {
        const mode = hitTestMoveBox(x, y, session.floating, zoom, false);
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
      lastClientRef.current = { x: e.clientX, y: e.clientY };
      lastAltKeyRef.current = e.altKey;
      pointerInsideOverlayRef.current = true;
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
      ensureAutoPanRunning();
      redrawOverlay();
      return;
    }

    if (t === "select_lasso") {
      lastClientRef.current = { x: e.clientX, y: e.clientY };
      lastAltKeyRef.current = e.altKey;
      pointerInsideOverlayRef.current = true;
      dragRef.current = {
        kind: "select_lasso",
        selMode,
        baseSelection: session.selection,
        pointerId: e.pointerId,
        points: [{ x, y }],
      };
      ensureAutoPanRunning();
      redrawOverlay();
      return;
    }

    if (t === "select_bspline") {
      const nodes = bsplineNodesRef.current;
      const hitIdx = hitTestBSplineNode(nodes, x, y, zoom);

      if (hitIdx >= 0) {
        if (e.button === 2) {
          const updated = nodes.map((n, idx) =>
            idx === hitIdx ? { ...n, sharp: !n.sharp } : n,
          );
          setBsplineDraft(updated);
          redrawOverlay();
          return;
        }
        if (e.detail >= 2 && nodes.length >= 3) {
          commitBSplineDraft();
          return;
        }
        e.currentTarget.setPointerCapture(e.pointerId);
        lastClientRef.current = { x: e.clientX, y: e.clientY };
        lastAltKeyRef.current = e.altKey;
        pointerInsideOverlayRef.current = true;
        dragRef.current = {
          kind: "bspline_node",
          pointerId: e.pointerId,
          nodeIndex: hitIdx,
          startX: x,
          startY: y,
          moved: false,
        };
        ensureAutoPanRunning();
        redrawOverlay();
        return;
      }

      if (e.button !== 0) return;
      if (e.detail >= 2 && nodes.length >= 3) {
        commitBSplineDraft();
        return;
      }
      if (nodes.length === 0) {
        bsplineBaseSelRef.current = session.selection;
        bsplineSelModeRef.current = selMode;
      } else {
        const last = nodes[nodes.length - 1];
        if (nodes.length >= 3 && Math.hypot(x - last.x, y - last.y) * Math.max(0.25, zoom) < 3) {
          return;
        }
      }
      const nextNodes: BSplineNode[] = [
        ...nodes,
        { x, y, sharp: e.shiftKey || bsplineNextCornerRef.current },
      ];
      lastClientRef.current = { x: e.clientX, y: e.clientY };
      lastAltKeyRef.current = e.altKey;
      pointerInsideOverlayRef.current = true;
      setBsplineDraft(nextNodes);
      ensureAutoPanRunning();
      updateCursorPreviewAndTelemetry(e.clientX, e.clientY, x, y, e.altKey);
      redrawOverlay();
      return;
    }

    if (t === "move") {
      if (session.floating?.lineMeta) {
        const hit = hitTestLineHandles(x, y, session.floating.lineMeta, zoom);
        if (hit) {
          dragRef.current = {
            kind: "edit_line",
            pointerId: e.pointerId,
            part: hit,
            startX: x,
            startY: y,
            origFloating: { ...session.floating },
            liveMeta: { ...session.floating.lineMeta },
            moved: false,
          };
          redrawOverlay();
          return;
        }
        onUpdateSession(commitFloatingSelection(session, true));
        redrawOverlay();
        return;
      }
      if (!session.floating && !session.selection && !inBounds) {
        return;
      }
      // Reuse existing unclipped floating selection if active, otherwise lift cleanly once!
      const hadFloating = Boolean(session.floating);
      const liftedSession = session.floating ? session : liftFloatingSelection(session);
      const floating = liftedSession.floating;
      if (!floating) return;
      const mode = hitTestMoveBox(x, y, floating, zoom, pivotEditModeRef.current);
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
    lastClientRef.current = { x: e.clientX, y: e.clientY };
    lastAltKeyRef.current = e.altKey;
    pointerInsideOverlayRef.current = true;
    const { x, y } = toImageCoords(e.clientX, e.clientY, imageBox, session.width, session.height);
    hoverPtRef.current = { x, y };

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) {
      ensureAutoPanRunning();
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
      ensureAutoPanRunning();
      updateCursorPreviewAndTelemetry(e.clientX, e.clientY, x, y, e.altKey);
      redrawOverlay();
      return;
    }

    if (drag.kind === "select_lasso") {
      ensureAutoPanRunning();
      const prev = drag.points[drag.points.length - 1];
      if (!prev || Math.hypot(x - prev.x, y - prev.y) >= 1.5) {
        drag.points.push({ x, y });
        updateCursorPreviewAndTelemetry(e.clientX, e.clientY, x, y, e.altKey);
        redrawOverlay();
      }
      return;
    }

    if (drag.kind === "bspline_node") {
      if (Math.hypot(x - drag.startX, y - drag.startY) >= 2) drag.moved = true;
      const updated = bsplineNodesRef.current.map((n, idx) =>
        idx === drag.nodeIndex ? { ...n, x, y } : n,
      );
      setBsplineDraft(updated);
      ensureAutoPanRunning();
      updateCursorPreviewAndTelemetry(e.clientX, e.clientY, x, y, e.altKey);
      redrawOverlay();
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

    if (drag.kind === "draw_line") {
      const snapped = snapLineEndpoint(drag.startX, drag.startY, x, y, e.shiftKey);
      if (Math.hypot(x - drag.startX, y - drag.startY) >= 2) drag.moved = true;
      drag.curX = snapped.x;
      drag.curY = snapped.y;
      drag.shiftHeld = e.shiftKey;
      updateCursorPreviewAndTelemetry(e.clientX, e.clientY, x, y, e.altKey);
      redrawOverlay();
      return;
    }

    if (drag.kind === "edit_line") {
      if (Math.hypot(x - drag.startX, y - drag.startY) >= 1) drag.moved = true;
      const origMeta = drag.origFloating.lineMeta!;
      let nextMeta: LineToolMeta;
      if (drag.part === "p1") {
        const pt = snapLineEndpoint(origMeta.x2, origMeta.y2, x, y, e.shiftKey);
        nextMeta = { ...origMeta, x1: pt.x, y1: pt.y };
      } else if (drag.part === "p2") {
        const pt = snapLineEndpoint(origMeta.x1, origMeta.y1, x, y, e.shiftKey);
        nextMeta = { ...origMeta, x2: pt.x, y2: pt.y };
      } else {
        let dx = Math.round(x - drag.startX);
        let dy = Math.round(y - drag.startY);
        if (e.shiftKey) {
          if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        nextMeta = {
          ...origMeta,
          x1: origMeta.x1 + dx,
          y1: origMeta.y1 + dy,
          x2: origMeta.x2 + dx,
          y2: origMeta.y2 + dy,
        };
      }
      drag.liveMeta = nextMeta;
      const layer = session.layers.find((l) => l.id === drag.origFloating.layerId);
      if (layer) {
        const built = buildLineFloatingBitmap(nextMeta);
        renderFloatingToCanvas(layer.canvas, {
          ...drag.origFloating,
          bitmap: built.bitmap,
          width: built.width,
          height: built.height,
          centerX: built.x + built.width / 2,
          centerY: built.y + built.height / 2,
          lineMeta: nextMeta,
        });
        onRedrawComposite();
      }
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
    if (!isAutoPanActive()) {
      stopAutoPan();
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
      stopAutoPan();
      onUpdateSession({ ...session, selection: combined, floating: null, revision: session.revision + 1 });
      return;
    }

    if (drag.kind === "select_lasso") {
      const piece = buildLassoSelection(session.width, session.height, drag.points, {
        antialiased: toolSettings.antialiased,
        featherPx: toolSettings.selectionFeather,
      });
      const combined = combineSelections(drag.baseSelection, piece, drag.selMode);
      stopAutoPan();
      onUpdateSession({ ...session, selection: combined, floating: null, revision: session.revision + 1 });
      return;
    }

    if (drag.kind === "bspline_node") {
      const nodes = bsplineNodesRef.current;
      if (!drag.moved) {
        if (e.shiftKey) {
          const updated = nodes.map((n, idx) =>
            idx === drag.nodeIndex ? { ...n, sharp: !n.sharp } : n,
          );
          setBsplineDraft(updated);
        } else if (drag.nodeIndex === 0 && nodes.length >= 3) {
          commitBSplineDraft(nodes);
          return;
        }
      } else {
        setBsplineDraft(nodes);
      }
      redrawOverlay();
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
        const shapeMeta: ShapeToolMeta = {
          template: toolSettings.shapeTemplate,
          mode: toolSettings.shapeMode,
          primaryColor: primary,
          secondaryColor: secondary,
          strokeWidth: toolSettings.shapeStrokeWidth,
          opacity: toolSettings.opacity / 100,
        };
        const bitmap = buildShapeFloatingBitmap(rect.w, rect.h, shapeMeta);
        const mounted = mountFloatingBitmap(
          drag.baseSession,
          bitmap,
          rect.x,
          rect.y,
          `Shape: ${toolSettings.shapeTemplate}`,
          { shapeMeta },
        );
        onUpdateSession(mounted);
      }
      redrawOverlay();
      return;
    }

    if (drag.kind === "draw_line") {
      if (drag.moved && Math.hypot(drag.curX - drag.startX, drag.curY - drag.startY) >= 2) {
        const color = drag.button === 2 ? toolSettings.secondaryColor : toolSettings.primaryColor;
        const mounted = mountLineFloating(drag.baseSession, {
          x1: drag.startX,
          y1: drag.startY,
          x2: drag.curX,
          y2: drag.curY,
          color,
          strokeWidth: toolSettings.lineWidth,
          opacity: toolSettings.opacity / 100,
        });
        onUpdateSession(mounted);
      }
      redrawOverlay();
      return;
    }

    if (drag.kind === "edit_line") {
      onUpdateSession(updateFloatingLineMeta(session, drag.liveMeta, drag.origFloating));
      redrawOverlay();
      return;
    }

    if (drag.kind === "transform") {
      if (!drag.startInBounds && !drag.moved && (session.selection || session.floating)) {
        onUpdateSession(commitFloatingSelection(session, true));
        redrawOverlay();
        return;
      }
      onUpdateSession(
        stepFloatingTransform(session, drag.origFloating, drag.liveFloating),
      );
      redrawOverlay();
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      dragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (drag.kind === "bspline_node") {
        setBsplineDraft(bsplineNodesRef.current);
      }
    }
    pointerInsideOverlayRef.current = false;
    stopAutoPan();
    redrawOverlay();
  };

  const handlePointerLeave = () => {
    pointerInsideOverlayRef.current = false;
    if (!dragRef.current) {
      stopAutoPan();
    }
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

  // Anchor the live text input popover cleanly below the active floating text transform
  const activeTextMeta = session.floating?.textMeta ?? null;
  const inlineTextPos = (() => {
    const f = session.floating;
    if (!f || !activeTextMeta || !imageBoxRef.current || !containerOverlayRef.current) return null;
    const imgRect = imageBoxRef.current.getBoundingClientRect();
    const hostRect = containerOverlayRef.current.getBoundingClientRect();
    if (imgRect.width <= 0 || imgRect.height <= 0) return null;
    const scaleX = imgRect.width / Math.max(1, session.width);
    const scaleY = imgRect.height / Math.max(1, session.height);
    const rawLeft = imgRect.left - hostRect.left + (f.centerX - f.width / 2) * scaleX;
    const rawTop = imgRect.top - hostRect.top + (f.centerY + f.height / 2) * scaleY + 10;
    const left = Math.max(8, Math.min(Math.max(8, hostRect.width - 260), rawLeft));
    const top = Math.max(8, Math.min(Math.max(8, hostRect.height - 96), rawTop));
    return { left, top };
  })();

  return (
    <div
      ref={containerOverlayRef}
      onContextMenu={(e) => {
        const t = toolSettings.tool;
        let hitSplineNode = false;
        if (!isPanPassive && t === "select_bspline" && imageBoxRef.current && bsplineNodesRef.current.length > 0) {
          const pt = toImageCoords(
            e.clientX,
            e.clientY,
            imageBoxRef.current,
            session.width,
            session.height,
          );
          hitSplineNode = hitTestBSplineNode(bsplineNodesRef.current, pt.x, pt.y, zoom) >= 0;
        }
        const usesRightClickTool =
          !isPanPassive &&
          (e.altKey ||
            hitSplineNode ||
            t === "brush" ||
            t === "pencil" ||
            t === "eraser" ||
            t === "bucket" ||
            t === "eyedropper" ||
            t === "line" ||
            t === "shape");
        if (usesRightClickTool) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onPointerLeave={handlePointerLeave}
      onDoubleClick={(e) => {
        if (isPanPassive) return;
        if (toolSettings.tool === "select_bspline" && bsplineNodesRef.current.length >= 3) {
          e.preventDefault();
          e.stopPropagation();
          commitBSplineDraft();
          return;
        }
        if (
          toolSettings.tool === "move" &&
          (session.floating || session.selection) &&
          !session.floating?.lineMeta &&
          imageBoxRef.current
        ) {
          const box = getVisibleTransformBox();
          if (!box) return;
          const pt = toImageCoords(
            e.clientX,
            e.clientY,
            imageBoxRef.current,
            session.width,
            session.height,
          );
          const hit = hitTestMoveBox(pt.x, pt.y, box, zoom, pivotEditModeRef.current);
          if (hit.kind !== "rotate") {
            e.preventDefault();
            e.stopPropagation();
            setPivotEditMode((v) => !v);
          }
        }
      }}
      style={{
        cursor: isPanPassive ? "grab" : hoverCursor,
      }}
      className={`absolute inset-0 select-none z-10 ${
        isPanPassive ? "pointer-events-none" : ""
      }`}
    >
      <canvas
        ref={screenCanvasRef}
        className="pointer-events-none absolute inset-0 w-full h-full z-20"
      />

      {/* Floating Corel-style B-Spline Drafting Bar */}
      {toolSettings.tool === "select_bspline" && bsplineNodes.length > 0 && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute top-3 left-1/2 -translate-x-1/2 z-40 flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-sky-400/50 bg-neutral-950/92 backdrop-blur-xs shadow-2xl text-[10px] text-neutral-200"
        >
          <span className="font-mono text-sky-300 font-semibold">{bsplineNodes.length} pts</span>
          <span className="h-3 w-px bg-neutral-800" />
          <button
            type="button"
            onClick={() => setBsplineNextCorner((v) => !v)}
            title="Toggle sharp corner point placement (V or hold Shift)"
            className={`px-2 py-0.5 rounded-full border cursor-pointer transition-colors ${
              bsplineNextCorner
                ? "bg-amber-500/20 border-amber-400/60 text-amber-200 font-medium"
                : "bg-neutral-900 border-neutral-700 text-neutral-300 hover:bg-neutral-800"
            }`}
          >
            {bsplineNextCorner ? "Corner (V)" : "Smooth (V)"}
          </button>
          <button
            type="button"
            onClick={undoLastBSplineNode}
            title="Undo last point (Backspace)"
            className="px-2 py-0.5 rounded-full bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-neutral-300 cursor-pointer"
          >
            Undo
          </button>
          <button
            type="button"
            disabled={bsplineNodes.length < 3}
            onClick={() => commitBSplineDraft()}
            title="Convert B-Spline to selection (Enter / Double-Click)"
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-neutral-950 font-semibold cursor-pointer"
          >
            <Check className="w-3 h-3" />
            <span>Select</span>
          </button>
          <button
            type="button"
            onClick={cancelBSplineDraft}
            title="Cancel spline (Esc)"
            className="p-1 rounded-full text-neutral-400 hover:text-white hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Floating live typing bar attached to the active floating Text transform (no extra layer created) */}
      {activeTextMeta && inlineTextPos && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          style={{ left: `${inlineTextPos.left}px`, top: `${inlineTextPos.top}px` }}
          className="absolute z-40 w-[250px] rounded-lg border border-sky-400/80 bg-neutral-950/92 backdrop-blur-xs shadow-2xl overflow-hidden"
        >
          <div className="h-6 px-2 bg-neutral-900 border-b border-neutral-800 flex items-center justify-between gap-2 text-[10px] text-neutral-300">
            <span className="text-sky-300 font-medium">Type Text · Drag box above to move</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onUpdateSession(commitFloatingSelection(session, true))}
                title="Finish & Deselect (Ctrl+Enter)"
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500 hover:bg-sky-400 text-neutral-950 font-semibold cursor-pointer"
              >
                <Check className="w-2.5 h-2.5" />
                Done
              </button>
              <button
                type="button"
                onClick={() => onUpdateSession(cancelFloatingSelection(session))}
                title="Cancel text (Esc)"
                className="p-0.5 rounded text-neutral-400 hover:text-white hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>

          <textarea
            ref={textAreaRef}
            rows={2}
            value={activeTextMeta.text}
            placeholder="Type text..."
            onChange={(e) => {
              const updated = updateFloatingTextMeta(session, {
                ...activeTextMeta,
                text: e.target.value,
              });
              onUpdateSession(updated);
              onRedrawComposite();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                onUpdateSession(commitFloatingSelection(session, true));
              } else if (e.key === "Escape") {
                e.preventDefault();
                onUpdateSession(cancelFloatingSelection(session));
              }
            }}
            className="w-full bg-transparent px-2 py-1.5 text-xs text-neutral-100 leading-snug focus:outline-none resize-y select-text"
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
