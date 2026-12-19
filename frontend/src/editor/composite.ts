import type { ImageEntry } from "../api/axpro";
import { dataUrlByteSize } from "../api/axpro";
import type {
  EditBlendMode,
  EditHistoryOp,
  EditLayer,
  EditSession,
  EditToolId,
  EditToolSettings,
  FloatingSelectionState,
  FloatingTransformSnapshot,
  LayerMetaSnapshot,
  LineToolMeta,
  SelectionRect,
  ShapeToolMeta,
  TextToolMeta,
} from "./types";
import { buildLineFloatingBitmap, buildShapeFloatingBitmap } from "./shapes";
import { buildTextFloatingBitmap } from "./textLayer";
import { translateSelection } from "./paint";

const MAX_UNDO_OPS = 30;

const BLEND_TO_GCO: Record<EditBlendMode, GlobalCompositeOperation> = {
  normal: "source-over",
  multiply: "multiply",
  screen: "screen",
  overlay: "overlay",
  darken: "darken",
  lighten: "lighten",
};

export function createLayerCanvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(width));
  c.height = Math.max(1, Math.round(height));
  return c;
}

export function cloneLayerCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const copy = createLayerCanvas(src.width, src.height);
  const ctx = copy.getContext("2d");
  if (ctx) ctx.drawImage(src, 0, 0);
  return copy;
}

function nextLayerId(): string {
  return `layer_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function loadSingleImage(src: string, useCors: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCors) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image into edit canvas"));
    img.src = src;
  });
}

/**
 * Loads an image cleanly for Canvas2D read/write (`getImageData` / `toDataURL`).
 * Avoids `crossOrigin` on `data:` / `blob:` URLs and falls back to fetching via
 * the CORS-enabled engine URL when WebView2 serves a non-CORS cached asset.
 */
export async function loadImageElement(
  src: string,
  fallbackSrc?: string,
): Promise<HTMLImageElement> {
  const isInline = src.startsWith("data:") || src.startsWith("blob:");
  if (isInline) {
    return loadSingleImage(src, false);
  }
  try {
    return await loadSingleImage(src, true);
  } catch (err) {
    const retrySrc = fallbackSrc || src;
    try {
      const res = await fetch(retrySrc);
      if (!res.ok) throw err;
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      try {
        return await loadSingleImage(objUrl, false);
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    } catch {
      throw err;
    }
  }
}

export async function createEditSessionFromSrc(
  src: string,
  sourceKey: string,
  fallbackSrc?: string,
): Promise<EditSession> {
  const img = await loadImageElement(src, fallbackSrc);
  const w = Math.max(1, img.naturalWidth || img.width);
  const h = Math.max(1, img.naturalHeight || img.height);
  const canvas = createLayerCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.drawImage(img, 0, 0, w, h);
  }
  const bgId = nextLayerId();
  return {
    width: w,
    height: h,
    sourceKey,
    layers: [
      {
        id: bgId,
        name: "Background",
        visible: true,
        opacity: 100,
        blendMode: "normal",
        canvas,
      },
    ],
    activeLayerId: bgId,
    selection: null,
    floating: null,
    undoStack: [],
    redoStack: [],
    dirty: false,
    revision: 1,
  };
}

export function compositeLayersToCanvas(
  layers: EditLayer[],
  width: number,
  height: number,
  target?: HTMLCanvasElement,
): HTMLCanvasElement {
  const out = target ?? createLayerCanvas(width, height);
  if (out.width !== width) out.width = width;
  if (out.height !== height) out.height = height;
  const ctx = out.getContext("2d");
  if (!ctx) return out;

  ctx.clearRect(0, 0, width, height);
  // Render bottom-to-top (layers[0] is bottom-most Base/Background)
  for (const layer of layers) {
    if (!layer.visible || layer.opacity <= 0) continue;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity / 100));
    ctx.globalCompositeOperation = BLEND_TO_GCO[layer.blendMode] ?? "source-over";
    ctx.drawImage(layer.canvas, 0, 0, width, height);
    ctx.restore();
  }
  return out;
}

export function exportSessionPngDataUrl(session: EditSession): string {
  const flat = compositeLayersToCanvas(session.layers, session.width, session.height);
  return flat.toDataURL("image/png");
}

export function buildCompositedEntry(baseEntry: ImageEntry, session: EditSession): ImageEntry {
  const dataUrl = exportSessionPngDataUrl(session);
  return {
    path: `edit://layered-${session.revision}.png`,
    name: baseEntry.name,
    ext: "png",
    size_bytes: dataUrlByteSize(dataUrl),
    browser_native: true,
    objectUrl: dataUrl,
    originPath: baseEntry.originPath ?? (baseEntry.objectUrl ? undefined : baseEntry.path),
  };
}

function snapshotLayers(layers: EditLayer[]): LayerMetaSnapshot[] {
  return layers.map((l) => ({
    id: l.id,
    name: l.name,
    visible: l.visible,
    opacity: l.opacity,
    blendMode: l.blendMode,
    canvas: cloneLayerCanvas(l.canvas),
  }));
}

function restoreFromSnapshot(snaps: LayerMetaSnapshot[]): EditLayer[] {
  return snaps.map((s) => ({
    id: s.id,
    name: s.name,
    visible: s.visible,
    opacity: s.opacity,
    blendMode: s.blendMode,
    canvas: cloneLayerCanvas(s.canvas),
  }));
}

function pushOp(session: EditSession, op: EditHistoryOp, markDirty = true): EditSession {
  const undo = [...session.undoStack, op];
  if (undo.length > MAX_UNDO_OPS) undo.shift();
  return {
    ...session,
    undoStack: undo,
    redoStack: [],
    dirty: markDirty ? true : session.dirty,
    revision: session.revision + 1,
  };
}

function commitLayerChange(
  session: EditSession,
  nextLayers: EditLayer[],
  nextActiveId: string,
  label: string,
): EditSession {
  const op: EditHistoryOp = {
    kind: "layers",
    before: snapshotLayers(session.layers),
    after: snapshotLayers(nextLayers),
    beforeActiveId: session.activeLayerId,
    afterActiveId: nextActiveId,
    label,
  };
  return pushOp(
    {
      ...session,
      layers: nextLayers,
      activeLayerId: nextActiveId,
    },
    op,
  );
}

export function addBlankLayer(session: EditSession, name?: string): EditSession {
  const id = nextLayerId();
  const label = name ?? `Layer ${session.layers.length}`;
  const newLayer: EditLayer = {
    id,
    name: label,
    visible: true,
    opacity: 100,
    blendMode: "normal",
    canvas: createLayerCanvas(session.width, session.height),
  };
  const activeIdx = session.layers.findIndex((l) => l.id === session.activeLayerId);
  const insertAt = activeIdx >= 0 ? activeIdx + 1 : session.layers.length;
  const next = [
    ...session.layers.slice(0, insertAt),
    newLayer,
    ...session.layers.slice(insertAt),
  ];
  return commitLayerChange(session, next, id, "Add Layer");
}

/** Mounts any rendered bitmap onto the active layer as a non-destructive floating transform. */
export function mountFloatingBitmap(
  srcSession: EditSession,
  bitmap: HTMLCanvasElement,
  dx: number,
  dy: number,
  label: string,
  extras?: { shapeMeta?: ShapeToolMeta; textMeta?: TextToolMeta; lineMeta?: LineToolMeta },
): EditSession {
  const session = srcSession.floating ? commitFloatingSelection(srcSession, true) : srcSession;
  const activeLayer =
    session.layers.find((l) => l.id === session.activeLayerId) ?? session.layers[0];
  if (!activeLayer) return session;

  const dw = Math.max(1, bitmap.width);
  const dh = Math.max(1, bitmap.height);
  const beforeCanvas = cloneLayerCanvas(activeLayer.canvas);
  const baseCanvas = cloneLayerCanvas(activeLayer.canvas);
  const priorSelection = session.selection ?? null;

  const floating: FloatingSelectionState = {
    layerId: activeLayer.id,
    beforeCanvas,
    baseCanvas,
    bitmap,
    origBounds: { x: dx, y: dy, w: dw, h: dh },
    centerX: dx + dw / 2,
    centerY: dy + dh / 2,
    width: dw,
    height: dh,
    rotationRad: 0,
    pivotOffsetX: 0,
    pivotOffsetY: 0,
    label,
    priorSelection,
    undoTransforms: [],
    redoTransforms: [],
    shapeMeta: extras?.shapeMeta,
    textMeta: extras?.textMeta,
    lineMeta: extras?.lineMeta,
  };
  renderFloatingToCanvas(activeLayer.canvas, floating);

  return {
    ...session,
    selection: {
      width: session.width,
      height: session.height,
      bounds: { x: dx, y: dy, w: dw, h: dh },
    },
    floating,
    dirty: true,
    revision: session.revision + 1,
  };
}

function captureFloatingSnapshot(f: FloatingSelectionState): FloatingTransformSnapshot {
  return {
    centerX: f.centerX,
    centerY: f.centerY,
    width: f.width,
    height: f.height,
    flipX: f.flipX,
    flipY: f.flipY,
    rotationRad: f.rotationRad,
    pivotOffsetX: f.pivotOffsetX,
    pivotOffsetY: f.pivotOffsetY,
    lineMeta: f.lineMeta ? { ...f.lineMeta } : undefined,
  };
}

function restoreFloatingSnapshot(
  f: FloatingSelectionState,
  snap: FloatingTransformSnapshot,
  undoTransforms: FloatingTransformSnapshot[],
  redoTransforms: FloatingTransformSnapshot[],
): FloatingSelectionState {
  if (snap.lineMeta) {
    const built = buildLineFloatingBitmap(snap.lineMeta);
    return {
      ...f,
      ...snap,
      bitmap: built.bitmap,
      width: built.width,
      height: built.height,
      centerX: built.x + built.width / 2,
      centerY: built.y + built.height / 2,
      lineMeta: { ...snap.lineMeta },
      undoTransforms,
      redoTransforms,
    };
  }
  return {
    ...f,
    ...snap,
    undoTransforms,
    redoTransforms,
  };
}

/** Mounts a live straight line onto the active layer with adjustable endpoints. */
export function mountLineFloating(session: EditSession, meta: LineToolMeta): EditSession {
  const built = buildLineFloatingBitmap(meta);
  return mountFloatingBitmap(session, built.bitmap, built.x, built.y, "Draw Line", {
    lineMeta: { ...meta },
  });
}

/** Updates a live straight line's endpoints or stroke, optionally recording an undo step. */
export function updateFloatingLineMeta(
  session: EditSession,
  nextMeta: LineToolMeta,
  origFloatingForUndo?: FloatingSelectionState,
): EditSession {
  const f = origFloatingForUndo ?? session.floating;
  if (!f) return session;
  const built = buildLineFloatingBitmap(nextMeta);
  const updated: FloatingSelectionState = {
    ...f,
    bitmap: built.bitmap,
    width: built.width,
    height: built.height,
    centerX: built.x + built.width / 2,
    centerY: built.y + built.height / 2,
    lineMeta: { ...nextMeta },
  };
  if (origFloatingForUndo) {
    return stepFloatingTransform(session, origFloatingForUndo, updated);
  }
  return applyUpdatedFloating(session, updated);
}

/** Records a completed floating move/resize/rotate gesture so Ctrl+Z undoes step by step. */
export function stepFloatingTransform(
  session: EditSession,
  origFloating: FloatingSelectionState,
  nextFloating: FloatingSelectionState,
): EditSession {
  const lineChanged =
    Boolean(origFloating.lineMeta && nextFloating.lineMeta) &&
    (origFloating.lineMeta!.x1 !== nextFloating.lineMeta!.x1 ||
      origFloating.lineMeta!.y1 !== nextFloating.lineMeta!.y1 ||
      origFloating.lineMeta!.x2 !== nextFloating.lineMeta!.x2 ||
      origFloating.lineMeta!.y2 !== nextFloating.lineMeta!.y2 ||
      origFloating.lineMeta!.strokeWidth !== nextFloating.lineMeta!.strokeWidth ||
      origFloating.lineMeta!.color !== nextFloating.lineMeta!.color);

  const changed =
    lineChanged ||
    Math.abs(origFloating.centerX - nextFloating.centerX) > 0.01 ||
    Math.abs(origFloating.centerY - nextFloating.centerY) > 0.01 ||
    Math.abs(origFloating.width - nextFloating.width) > 0.01 ||
    Math.abs(origFloating.height - nextFloating.height) > 0.01 ||
    Math.abs(origFloating.rotationRad - nextFloating.rotationRad) > 0.0005 ||
    Boolean(origFloating.flipX) !== Boolean(nextFloating.flipX) ||
    Boolean(origFloating.flipY) !== Boolean(nextFloating.flipY) ||
    Math.abs(origFloating.pivotOffsetX - nextFloating.pivotOffsetX) > 0.01 ||
    Math.abs(origFloating.pivotOffsetY - nextFloating.pivotOffsetY) > 0.01;

  if (!changed) return session;

  const undoTransforms = [
    ...(origFloating.undoTransforms ?? []),
    captureFloatingSnapshot(origFloating),
  ];
  return applyUpdatedFloating(session, {
    ...nextFloating,
    priorSelection: origFloating.priorSelection ?? null,
    undoTransforms,
    redoTransforms: [],
  });
}

/**
 * Nudges active floating transform (or lifts selection in Move tool / translates selection outline)
 * by `(dx, dy)` pixels with full per-step undo support.
 */
export function nudgeSelectionOrFloating(
  session: EditSession,
  tool: EditToolId,
  dx: number,
  dy: number,
): EditSession {
  if (dx === 0 && dy === 0) return session;
  if (session.floating) {
    const f = session.floating;
    if (f.lineMeta) {
      return updateFloatingLineMeta(
        session,
        {
          ...f.lineMeta,
          x1: f.lineMeta.x1 + dx,
          y1: f.lineMeta.y1 + dy,
          x2: f.lineMeta.x2 + dx,
          y2: f.lineMeta.y2 + dy,
        },
        f,
      );
    }
    return stepFloatingTransform(session, f, {
      ...f,
      centerX: f.centerX + dx,
      centerY: f.centerY + dy,
    });
  }
  if (!session.selection) return session;

  if (tool === "move") {
    const lifted = liftFloatingSelection(session);
    const f = lifted.floating;
    if (!f) return session;
    return stepFloatingTransform(lifted, f, {
      ...f,
      centerX: f.centerX + dx,
      centerY: f.centerY + dy,
    });
  }

  const nextSel = translateSelection(session.selection, dx, dy);
  if (nextSel === session.selection) return session;
  return {
    ...session,
    selection: nextSel,
    revision: session.revision + 1,
  };
}

function applyUpdatedFloating(
  session: EditSession,
  nextFloating: FloatingSelectionState,
): EditSession {
  const layer = session.layers.find((l) => l.id === nextFloating.layerId);
  if (layer) {
    renderFloatingToCanvas(layer.canvas, nextFloating);
  }
  return {
    ...session,
    floating: nextFloating,
    selection: {
      width: session.width,
      height: session.height,
      bounds: {
        x: Math.round(nextFloating.centerX - nextFloating.width / 2),
        y: Math.round(nextFloating.centerY - nextFloating.height / 2),
        w: Math.max(1, Math.round(nextFloating.width)),
        h: Math.max(1, Math.round(nextFloating.height)),
      },
    },
    dirty: true,
    revision: session.revision + 1,
  };
}

/** Updates an active floating shape or text bitmap live before it is baked/deselected. */
export function syncFloatingFromToolSettings(
  session: EditSession,
  settings: EditToolSettings,
): EditSession {
  const f = session.floating;
  if (!f) return session;

  if (f.shapeMeta) {
    const nextShapeMeta: ShapeToolMeta = {
      template: settings.shapeTemplate,
      mode: settings.shapeMode,
      primaryColor: settings.primaryColor,
      secondaryColor: settings.secondaryColor,
      strokeWidth: settings.shapeStrokeWidth,
      opacity: settings.opacity / 100,
    };
    const nextBitmap = buildShapeFloatingBitmap(f.width, f.height, nextShapeMeta);
    return applyUpdatedFloating(session, {
      ...f,
      label: `Shape: ${settings.shapeTemplate}`,
      shapeMeta: nextShapeMeta,
      bitmap: nextBitmap,
    });
  }

  if (f.textMeta) {
    const nextTextMeta: TextToolMeta = {
      ...f.textMeta,
      fontFamily: settings.textFontFamily,
      fontSize: settings.textFontSize,
      bold: settings.textBold,
      italic: settings.textItalic,
      align: settings.textAlign,
      color: settings.primaryColor,
      strokeColor: settings.secondaryColor,
      strokeWidth: settings.textStrokeWidth,
      opacity: settings.opacity / 100,
    };
    return updateFloatingTextMeta(session, nextTextMeta);
  }

  if (f.lineMeta) {
    const nextLineMeta: LineToolMeta = {
      ...f.lineMeta,
      color: settings.primaryColor,
      strokeWidth: settings.lineWidth,
      opacity: settings.opacity / 100,
    };
    return updateFloatingLineMeta(session, nextLineMeta);
  }

  return session;
}

/** Updates live text content/style inside the active floating text selection without adding layers. */
export function updateFloatingTextMeta(
  session: EditSession,
  nextMeta: TextToolMeta,
): EditSession {
  const f = session.floating;
  if (!f || !f.textMeta) return session;

  const prevLeft = f.centerX - f.width / 2;
  const prevTop = f.centerY - f.height / 2;
  const nextBitmap = buildTextFloatingBitmap(nextMeta);
  const scaleX = f.origBounds.w > 0 ? f.width / f.origBounds.w : 1;
  const scaleY = f.origBounds.h > 0 ? f.height / f.origBounds.h : 1;
  const nextW = Math.max(8, nextBitmap.width * scaleX);
  const nextH = Math.max(8, nextBitmap.height * scaleY);

  return applyUpdatedFloating(session, {
    ...f,
    textMeta: nextMeta,
    bitmap: nextBitmap,
    origBounds: { ...f.origBounds, w: nextBitmap.width, h: nextBitmap.height },
    width: nextW,
    height: nextH,
    centerX: prevLeft + nextW / 2,
    centerY: prevTop + nextH / 2,
  });
}

export type PasteSizeMode = "expand" | "keep" | "resize";

export function createPastedFloatingSessionFromImage(
  srcSession: EditSession,
  img: HTMLImageElement,
  name: string,
  targetPlacement?: { x: number; y: number; expectedW: number; expectedH: number } | null,
  sizeMode: PasteSizeMode = "resize",
): EditSession {
  const baseSession = srcSession.floating
    ? commitFloatingSelection(srcSession, true)
    : srcSession;
  const iw = Math.max(1, img.naturalWidth || img.width);
  const ih = Math.max(1, img.naturalHeight || img.height);

  let session = baseSession;
  if (sizeMode === "expand" && (iw > baseSession.width || ih > baseSession.height)) {
    const targetW = Math.max(baseSession.width, iw);
    const targetH = Math.max(baseSession.height, ih);
    session = resizeCanvasSession(baseSession, targetW, targetH, 0, 0);
  }

  const useExactPlacement =
    targetPlacement != null &&
    iw === targetPlacement.expectedW &&
    ih === targetPlacement.expectedH &&
    iw <= session.width &&
    ih <= session.height;

  let scale = 1;
  if (!useExactPlacement) {
    if (sizeMode === "keep") {
      scale = 1;
    } else {
      scale = Math.min(1, session.width / iw, session.height / ih);
    }
  }

  const dw = Math.max(1, Math.round(iw * scale));
  const dh = Math.max(1, Math.round(ih * scale));
  const dx = useExactPlacement
    ? Math.max(0, Math.min(session.width - dw, targetPlacement.x))
    : Math.round((session.width - dw) / 2);
  const dy = useExactPlacement
    ? Math.max(0, Math.min(session.height - dh, targetPlacement.y))
    : Math.round((session.height - dh) / 2);

  const bitmap = createLayerCanvas(dw, dh);
  const bmCtx = bitmap.getContext("2d");
  if (bmCtx) {
    if (dw !== iw || dh !== ih) {
      bmCtx.imageSmoothingEnabled = true;
      bmCtx.imageSmoothingQuality = "high";
    }
    bmCtx.drawImage(img, 0, 0, dw, dh);
  }
  return mountFloatingBitmap(session, bitmap, dx, dy, `Paste ${name}`);
}

export async function createPastedFloatingSession(
  srcSession: EditSession,
  src: string,
  name: string,
  targetPlacement?: { x: number; y: number; expectedW: number; expectedH: number } | null,
  sizeMode: PasteSizeMode = "resize",
): Promise<EditSession> {
  const img = await loadImageElement(src);
  return createPastedFloatingSessionFromImage(srcSession, img, name, targetPlacement, sizeMode);
}

export function renderFloatingToCanvas(
  targetCanvas: HTMLCanvasElement,
  floating: FloatingSelectionState,
): void {
  const ctx = targetCanvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
  ctx.drawImage(floating.baseCanvas, 0, 0);
  if (floating.width < 0.5 || floating.height < 0.5) return;

  const isUnrotated = Math.abs(floating.rotationRad) < 1e-6;
  ctx.save();
  if (isUnrotated) {
    const dw = Math.max(1, Math.round(floating.width));
    const dh = Math.max(1, Math.round(floating.height));
    const dx = Math.round(floating.centerX - dw / 2);
    const dy = Math.round(floating.centerY - dh / 2);
    const isOneToOne = dw === floating.bitmap.width && dh === floating.bitmap.height;
    ctx.imageSmoothingEnabled = !isOneToOne;

    if (!floating.flipX && !floating.flipY) {
      ctx.drawImage(floating.bitmap, dx, dy, dw, dh);
    } else {
      ctx.translate(dx + dw / 2, dy + dh / 2);
      ctx.scale(floating.flipX ? -1 : 1, floating.flipY ? -1 : 1);
      ctx.drawImage(floating.bitmap, -dw / 2, -dh / 2, dw, dh);
    }
  } else {
    ctx.translate(floating.centerX, floating.centerY);
    ctx.rotate(floating.rotationRad);
    ctx.scale(floating.flipX ? -1 : 1, floating.flipY ? -1 : 1);
    ctx.drawImage(
      floating.bitmap,
      -floating.width / 2,
      -floating.height / 2,
      floating.width,
      floating.height,
    );
  }
  ctx.restore();
}

export function liftFloatingSelection(session: EditSession): EditSession {
  if (session.floating) return session;
  const layer = session.layers.find((l) => l.id === session.activeLayerId) ?? session.layers[0];
  if (!layer) return session;

  const beforeCanvas = cloneLayerCanvas(layer.canvas);
  const baseCanvas = cloneLayerCanvas(layer.canvas);
  const bCtx = baseCanvas.getContext("2d", { willReadFrequently: true });
  const sel = session.selection;
  const origBounds: SelectionRect = sel
    ? sel.bounds
    : { x: 0, y: 0, w: session.width, h: session.height };

  const bitmap = createLayerCanvas(origBounds.w, origBounds.h);
  const bmCtx = bitmap.getContext("2d", { willReadFrequently: true });
  if (bmCtx) {
    bmCtx.drawImage(
      beforeCanvas,
      origBounds.x,
      origBounds.y,
      origBounds.w,
      origBounds.h,
      0,
      0,
      origBounds.w,
      origBounds.h,
    );
    if (sel?.mask) {
      const bmImg = bmCtx.getImageData(0, 0, origBounds.w, origBounds.h);
      for (let r = 0; r < origBounds.h; r++) {
        const gy = origBounds.y + r;
        for (let c = 0; c < origBounds.w; c++) {
          const gx = origBounds.x + c;
          const m = sel.mask[gy * session.width + gx];
          if (m === 0) {
            bmImg.data[(r * origBounds.w + c) * 4 + 3] = 0;
          } else if (m < 255) {
            const idx4 = (r * origBounds.w + c) * 4 + 3;
            bmImg.data[idx4] = Math.round((bmImg.data[idx4] * m) / 255);
          }
        }
      }
      bmCtx.putImageData(bmImg, 0, 0);
    }
  }

  if (bCtx) {
    if (!sel) {
      bCtx.clearRect(0, 0, session.width, session.height);
    } else if (!sel.mask) {
      bCtx.clearRect(origBounds.x, origBounds.y, origBounds.w, origBounds.h);
    } else {
      const baseImg = bCtx.getImageData(origBounds.x, origBounds.y, origBounds.w, origBounds.h);
      for (let r = 0; r < origBounds.h; r++) {
        const gy = origBounds.y + r;
        for (let c = 0; c < origBounds.w; c++) {
          const gx = origBounds.x + c;
          const m = sel.mask[gy * session.width + gx];
          if (m >= 255) {
            baseImg.data[(r * origBounds.w + c) * 4 + 3] = 0;
          } else if (m > 0) {
            const idx4 = (r * origBounds.w + c) * 4 + 3;
            baseImg.data[idx4] = Math.round((baseImg.data[idx4] * (255 - m)) / 255);
          }
        }
      }
      bCtx.putImageData(baseImg, origBounds.x, origBounds.y);
    }
  }

  const floating: FloatingSelectionState = {
    layerId: layer.id,
    beforeCanvas,
    baseCanvas,
    bitmap,
    origBounds,
    centerX: origBounds.x + origBounds.w / 2,
    centerY: origBounds.y + origBounds.h / 2,
    width: origBounds.w,
    height: origBounds.h,
    rotationRad: 0,
    pivotOffsetX: 0,
    pivotOffsetY: 0,
    label: sel ? "Move Selection" : "Move Layer",
    priorSelection: sel ?? null,
    undoTransforms: [],
    redoTransforms: [],
  };
  return { ...session, floating };
}

export function commitFloatingSelection(
  session: EditSession,
  clearSelection = false,
): EditSession {
  const floating = session.floating;
  if (!floating) {
    return clearSelection && session.selection
      ? { ...session, selection: null, revision: session.revision + 1 }
      : session;
  }

  // Empty uncommitted text boxes cancel cleanly without recording a no-op Undo step
  if (floating.textMeta && floating.textMeta.text.trim().length === 0) {
    const cancelled = cancelFloatingSelection(session);
    return clearSelection && cancelled.selection
      ? { ...cancelled, selection: null }
      : cancelled;
  }

  const layer = session.layers.find((l) => l.id === floating.layerId);
  const lCtx = layer?.canvas.getContext("2d", { willReadFrequently: true });
  const bCtx = floating.beforeCanvas.getContext("2d", { willReadFrequently: true });
  if (!layer || !lCtx || !bCtx) {
    return { ...session, floating: null, selection: clearSelection ? null : session.selection };
  }

  renderFloatingToCanvas(layer.canvas, floating);
  const fullBounds: SelectionRect = { x: 0, y: 0, w: session.width, h: session.height };
  const before = bCtx.getImageData(0, 0, session.width, session.height);
  const after = lCtx.getImageData(0, 0, session.width, session.height);
  const patched = commitLayerPatch(
    { ...session, floating: null },
    layer.id,
    fullBounds,
    before,
    after,
    floating.label,
  );
  return {
    ...patched,
    floating: null,
    selection: clearSelection ? null : patched.selection,
  };
}

export function cancelFloatingSelection(session: EditSession): EditSession {
  const floating = session.floating;
  if (!floating) return session;
  const layer = session.layers.find((l) => l.id === floating.layerId);
  const lCtx = layer?.canvas.getContext("2d");
  if (layer && lCtx) {
    lCtx.clearRect(0, 0, session.width, session.height);
    lCtx.drawImage(floating.beforeCanvas, 0, 0);
  }
  return {
    ...session,
    floating: null,
    selection: floating.priorSelection ?? null,
    dirty: Boolean(session.diskOverwritten) || session.undoStack.length > 0,
    revision: session.revision + 1,
  };
}

export async function addImageLayerFromSrc(
  session: EditSession,
  src: string,
  name: string,
  targetPlacement?: { x: number; y: number; expectedW: number; expectedH: number } | null,
): Promise<EditSession> {
  const img = await loadImageElement(src);
  const canvas = createLayerCanvas(session.width, session.height);
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const useExactPlacement =
      targetPlacement != null &&
      iw === targetPlacement.expectedW &&
      ih === targetPlacement.expectedH &&
      iw <= session.width &&
      ih <= session.height;
    const scale = useExactPlacement
      ? 1
      : Math.min(1, session.width / Math.max(1, iw), session.height / Math.max(1, ih));
    const dw = Math.round(iw * scale);
    const dh = Math.round(ih * scale);
    const dx = useExactPlacement
      ? Math.max(0, Math.min(session.width - dw, targetPlacement.x))
      : Math.round((session.width - dw) / 2);
    const dy = useExactPlacement
      ? Math.max(0, Math.min(session.height - dh, targetPlacement.y))
      : Math.round((session.height - dh) / 2);
    ctx.drawImage(img, dx, dy, dw, dh);
  }
  const id = nextLayerId();
  const next: EditLayer[] = [
    ...session.layers,
    { id, name, visible: true, opacity: 100, blendMode: "normal", canvas },
  ];
  return commitLayerChange(session, next, id, `Add ${name}`);
}

/**
 * Extracts either the active selection from the active layer (respecting any
 * ellipse/lasso/magic-wand mask) or the full composited image when unselected.
 */
export function extractSelectionCanvas(
  session: EditSession,
  merged = false,
): { canvas: HTMLCanvasElement; bounds: SelectionRect; hadSelection: boolean } {
  if (session.floating) {
    const f = session.floating;
    const w = Math.max(1, Math.round(f.width));
    const h = Math.max(1, Math.round(f.height));
    const out = createLayerCanvas(w, h);
    const ctx = out.getContext("2d");
    if (ctx) {
      ctx.translate(w / 2, h / 2);
      ctx.scale(f.flipX ? -1 : 1, f.flipY ? -1 : 1);
      ctx.drawImage(f.bitmap, -w / 2, -h / 2, w, h);
    }
    return {
      canvas: out,
      bounds: {
        x: Math.round(f.centerX - w / 2),
        y: Math.round(f.centerY - h / 2),
        w,
        h,
      },
      hadSelection: true,
    };
  }
  const sel = session.selection;
  if (!sel) {
    return {
      canvas: compositeLayersToCanvas(session.layers, session.width, session.height),
      bounds: { x: 0, y: 0, w: session.width, h: session.height },
      hadSelection: false,
    };
  }

  const { x, y, w, h } = sel.bounds;
  const sourceCanvas = merged
    ? compositeLayersToCanvas(session.layers, session.width, session.height)
    : (session.layers.find((l) => l.id === session.activeLayerId) ?? session.layers[0])?.canvas;

  const out = createLayerCanvas(w, h);
  const octx = out.getContext("2d", { willReadFrequently: true });
  if (octx && sourceCanvas) {
    octx.drawImage(sourceCanvas, x, y, w, h, 0, 0, w, h);
    if (sel.mask) {
      const img = octx.getImageData(0, 0, w, h);
      for (let row = 0; row < h; row++) {
        const gy = y + row;
        for (let col = 0; col < w; col++) {
          const gx = x + col;
          const m = sel.mask[gy * session.width + gx];
          if (m === 0) {
            img.data[(row * w + col) * 4 + 3] = 0;
          } else if (m < 255) {
            const idx4 = (row * w + col) * 4 + 3;
            img.data[idx4] = Math.round((img.data[idx4] * m) / 255);
          }
        }
      }
      octx.putImageData(img, 0, 0);
    }
  }
  return { canvas: out, bounds: sel.bounds, hadSelection: true };
}

export function duplicateLayer(session: EditSession, layerId: string): EditSession {
  const idx = session.layers.findIndex((l) => l.id === layerId);
  if (idx < 0) return session;
  const src = session.layers[idx];
  const copyId = nextLayerId();
  const copy: EditLayer = {
    id: copyId,
    name: `${src.name} Copy`,
    visible: src.visible,
    opacity: src.opacity,
    blendMode: src.blendMode,
    canvas: cloneLayerCanvas(src.canvas),
  };
  const next = [...session.layers.slice(0, idx + 1), copy, ...session.layers.slice(idx + 1)];
  return commitLayerChange(session, next, copyId, "Duplicate Layer");
}

export function deleteLayer(session: EditSession, layerId: string): EditSession {
  if (session.layers.length <= 1) return session;
  const idx = session.layers.findIndex((l) => l.id === layerId);
  if (idx < 0) return session;
  const next = session.layers.filter((l) => l.id !== layerId);
  const nextActive =
    session.activeLayerId === layerId
      ? next[Math.max(0, Math.min(idx, next.length - 1))].id
      : session.activeLayerId;
  return commitLayerChange(session, next, nextActive, "Delete Layer");
}

export function moveLayerOrder(
  session: EditSession,
  layerId: string,
  delta: -1 | 1,
): EditSession {
  const idx = session.layers.findIndex((l) => l.id === layerId);
  const swap = idx + delta;
  if (idx < 0 || swap < 0 || swap >= session.layers.length) return session;
  const next = [...session.layers];
  const [moved] = next.splice(idx, 1);
  next.splice(swap, 0, moved);
  return commitLayerChange(session, next, session.activeLayerId, "Reorder Layer");
}

export function mergeLayerDown(session: EditSession, layerId: string): EditSession {
  const idx = session.layers.findIndex((l) => l.id === layerId);
  if (idx <= 0) return session;
  const upper = session.layers[idx];
  const lower = session.layers[idx - 1];
  const mergedCanvas = compositeLayersToCanvas(
    [lower, upper],
    session.width,
    session.height,
  );
  const mergedLower: EditLayer = {
    ...lower,
    opacity: 100,
    blendMode: "normal",
    canvas: mergedCanvas,
  };
  const next = [
    ...session.layers.slice(0, idx - 1),
    mergedLower,
    ...session.layers.slice(idx + 1),
  ];
  return commitLayerChange(session, next, mergedLower.id, "Merge Down");
}

export function flattenAllLayers(session: EditSession): EditSession {
  if (session.layers.length <= 1 && session.layers[0]?.opacity === 100) return session;
  const flatCanvas = compositeLayersToCanvas(session.layers, session.width, session.height);
  const id = nextLayerId();
  const next: EditLayer[] = [
    {
      id,
      name: "Background",
      visible: true,
      opacity: 100,
      blendMode: "normal",
      canvas: flatCanvas,
    },
  ];
  return commitLayerChange(session, next, id, "Flatten Image");
}

export function updateLayerProps(
  session: EditSession,
  layerId: string,
  patch: Partial<Pick<EditLayer, "name" | "visible" | "opacity" | "blendMode">>,
  recordHistory = true,
): EditSession {
  const next = session.layers.map((l) => (l.id === layerId ? { ...l, ...patch } : l));
  if (!recordHistory) {
    return { ...session, layers: next, dirty: true, revision: session.revision + 1 };
  }
  return commitLayerChange(session, next, session.activeLayerId, "Update Layer");
}

export function commitLayerPatch(
  session: EditSession,
  layerId: string,
  bounds: SelectionRect,
  before: ImageData,
  after: ImageData,
  label: string,
): EditSession {
  const op: EditHistoryOp = {
    kind: "patch",
    layerId,
    x: bounds.x,
    y: bounds.y,
    width: bounds.w,
    height: bounds.h,
    before,
    after,
    label,
  };
  return pushOp(session, op);
}

export function clearSelectionPixels(session: EditSession): EditSession {
  if (session.floating) {
    const f = session.floating;
    const layer = session.layers.find((l) => l.id === f.layerId);
    const lCtx = layer?.canvas.getContext("2d", { willReadFrequently: true });
    const bCtx = f.beforeCanvas.getContext("2d", { willReadFrequently: true });
    const baseCtx = f.baseCanvas.getContext("2d", { willReadFrequently: true });
    if (layer && lCtx && bCtx && baseCtx) {
      lCtx.clearRect(0, 0, session.width, session.height);
      lCtx.drawImage(f.baseCanvas, 0, 0);
      const bounds: SelectionRect = { x: 0, y: 0, w: session.width, h: session.height };
      const before = bCtx.getImageData(0, 0, session.width, session.height);
      const after = lCtx.getImageData(0, 0, session.width, session.height);
      return {
        ...commitLayerPatch({ ...session, floating: null }, layer.id, bounds, before, after, "Clear Selection"),
        floating: null,
        selection: null,
      };
    }
  }
  const layer = session.layers.find((l) => l.id === session.activeLayerId);
  if (!layer) return session;
  const ctx = layer.canvas.getContext("2d");
  if (!ctx) return session;

  const sel = session.selection;
  const b: SelectionRect = sel
    ? sel.bounds
    : { x: 0, y: 0, w: session.width, h: session.height };
  if (b.w < 1 || b.h < 1) return session;

  const before = ctx.getImageData(b.x, b.y, b.w, b.h);
  const after = new ImageData(new Uint8ClampedArray(before.data), b.w, b.h);

  if (!sel?.mask) {
    after.data.fill(0);
  } else {
    for (let row = 0; row < b.h; row++) {
      const gy = b.y + row;
      for (let col = 0; col < b.w; col++) {
        const gx = b.x + col;
        const m = sel.mask[gy * session.width + gx];
        if (m >= 255) {
          after.data[(row * b.w + col) * 4 + 3] = 0;
        } else if (m > 0) {
          const idx4 = (row * b.w + col) * 4 + 3;
          after.data[idx4] = Math.round((after.data[idx4] * (255 - m)) / 255);
        }
      }
    }
  }
  ctx.putImageData(after, b.x, b.y);
  return commitLayerPatch(session, layer.id, b, before, after, "Clear Selection");
}

export function cropSessionToSelection(session: EditSession): EditSession {
  const sel = session.selection;
  if (!sel) return session;
  const { x, y, w, h } = sel.bounds;
  if (w < 2 || h < 2) return session;

  const nextLayers: EditLayer[] = session.layers.map((layer) => {
    const c = createLayerCanvas(w, h);
    const ctx = c.getContext("2d");
    if (ctx) {
      ctx.drawImage(layer.canvas, x, y, w, h, 0, 0, w, h);
    }
    return { ...layer, canvas: c };
  });

  const next = commitLayerChange(
    session,
    nextLayers,
    session.activeLayerId,
    "Crop to Selection",
  );
  return {
    ...next,
    width: w,
    height: h,
    selection: null,
  };
}

/**
 * Shared helper that rebuilds all layers at (w, h) using a per-layer Canvas2D
 * draw callback and records a single undoable dimension-changing history op.
 */
function rebuildLayersWithDimensions(
  session: EditSession,
  w: number,
  h: number,
  label: string,
  drawLayer: (ctx: CanvasRenderingContext2D, layer: EditLayer) => void,
): EditSession {
  const safeW = Math.max(1, Math.min(8192, Math.round(w)));
  const safeH = Math.max(1, Math.min(8192, Math.round(h)));
  const nextLayers: EditLayer[] = session.layers.map((layer) => {
    const c = createLayerCanvas(safeW, safeH);
    const ctx = c.getContext("2d");
    if (ctx) drawLayer(ctx, layer);
    return { ...layer, canvas: c };
  });
  const next = commitLayerChange(session, nextLayers, session.activeLayerId, label);
  return { ...next, width: safeW, height: safeH, selection: null };
}

/** Scales every layer to `newW x newH` using bilinear smoothing or nearest-neighbor pixel resize. */
export function resizeImageSession(
  session: EditSession,
  newW: number,
  newH: number,
  smooth = true,
): EditSession {
  if (Math.round(newW) === session.width && Math.round(newH) === session.height) {
    return session;
  }
  return rebuildLayersWithDimensions(session, newW, newH, "Resize Image", (ctx, layer) => {
    ctx.imageSmoothingEnabled = smooth;
    if (smooth) ctx.imageSmoothingQuality = "high";
    ctx.drawImage(layer.canvas, 0, 0, Math.max(1, Math.round(newW)), Math.max(1, Math.round(newH)));
  });
}

/**
 * Expands or crops canvas bounds without scaling pixels.
 * `anchorX` / `anchorY`: -1 (left/top), 0 (center), +1 (right/bottom).
 */
export function resizeCanvasSession(
  session: EditSession,
  newW: number,
  newH: number,
  anchorX: -1 | 0 | 1 = 0,
  anchorY: -1 | 0 | 1 = 0,
): EditSession {
  const safeW = Math.max(1, Math.min(8192, Math.round(newW)));
  const safeH = Math.max(1, Math.min(8192, Math.round(newH)));
  if (safeW === session.width && safeH === session.height) return session;

  const dx = anchorX === -1 ? 0 : anchorX === 1 ? safeW - session.width : Math.round((safeW - session.width) / 2);
  const dy = anchorY === -1 ? 0 : anchorY === 1 ? safeH - session.height : Math.round((safeH - session.height) / 2);

  return rebuildLayersWithDimensions(session, safeW, safeH, "Resize Canvas", (ctx, layer) => {
    ctx.drawImage(layer.canvas, dx, dy);
  });
}

export function applyEditUndo(session: EditSession): EditSession {
  if (session.floating) {
    const f = session.floating;
    const undoStack = f.undoTransforms ?? [];
    if (undoStack.length > 0) {
      const prevSnap = undoStack[undoStack.length - 1];
      const nextRedo = [...(f.redoTransforms ?? []), captureFloatingSnapshot(f)];
      return applyUpdatedFloating(
        session,
        restoreFloatingSnapshot(f, prevSnap, undoStack.slice(0, -1), nextRedo),
      );
    }
    return cancelFloatingSelection(session);
  }
  if (session.undoStack.length === 0) return session;
  const op = session.undoStack[session.undoStack.length - 1];
  const nextUndo = session.undoStack.slice(0, -1);
  const nextRedo = [...session.redoStack, op];

  if (op.kind === "patch") {
    const target = session.layers.find((l) => l.id === op.layerId);
    const ctx = target?.canvas.getContext("2d");
    if (ctx) {
      ctx.putImageData(op.before, op.x, op.y);
    }
    return {
      ...session,
      undoStack: nextUndo,
      redoStack: nextRedo,
      dirty: Boolean(session.diskOverwritten) || nextUndo.length > 0,
      revision: session.revision + 1,
    };
  }

  const restored = restoreFromSnapshot(op.before);
  const w = restored[0]?.canvas.width ?? session.width;
  const h = restored[0]?.canvas.height ?? session.height;
  return {
    ...session,
    width: w,
    height: h,
    layers: restored,
    activeLayerId: op.beforeActiveId,
    selection: session.width !== w || session.height !== h ? null : session.selection,
    undoStack: nextUndo,
    redoStack: nextRedo,
    dirty: Boolean(session.diskOverwritten) || nextUndo.length > 0,
    revision: session.revision + 1,
  };
}

export function applyEditRedo(session: EditSession): EditSession {
  if (session.floating) {
    const f = session.floating;
    const redoStack = f.redoTransforms ?? [];
    if (redoStack.length > 0) {
      const nextSnap = redoStack[redoStack.length - 1];
      const nextUndo = [...(f.undoTransforms ?? []), captureFloatingSnapshot(f)];
      return applyUpdatedFloating(
        session,
        restoreFloatingSnapshot(f, nextSnap, nextUndo, redoStack.slice(0, -1)),
      );
    }
  }
  if (session.redoStack.length === 0) return session;
  const op = session.redoStack[session.redoStack.length - 1];
  const nextRedo = session.redoStack.slice(0, -1);
  const nextUndo = [...session.undoStack, op];

  if (op.kind === "patch") {
    const target = session.layers.find((l) => l.id === op.layerId);
    const ctx = target?.canvas.getContext("2d");
    if (ctx) {
      ctx.putImageData(op.after, op.x, op.y);
    }
    return {
      ...session,
      undoStack: nextUndo,
      redoStack: nextRedo,
      dirty: true,
      revision: session.revision + 1,
    };
  }

  const restored = restoreFromSnapshot(op.after);
  const w = restored[0]?.canvas.width ?? session.width;
  const h = restored[0]?.canvas.height ?? session.height;
  return {
    ...session,
    width: w,
    height: h,
    layers: restored,
    activeLayerId: op.afterActiveId,
    selection: session.width !== w || session.height !== h ? null : session.selection,
    undoStack: nextUndo,
    redoStack: nextRedo,
    dirty: true,
    revision: session.revision + 1,
  };
}
