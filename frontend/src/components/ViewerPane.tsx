import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  GripVertical,
  ImagePlus,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BackdropMode, EngineStatus, ImageEntry, MaskEditorState, OverlayBox } from "../api/axpro";
import { parentDirOf, resolveImageSrc } from "../api/axpro";
import { compositeLayersToCanvas } from "../editor/composite";
import type { EditLiveTelemetry, EditSession, EditToolSettings } from "../editor/types";
import { EditCanvasOverlay } from "./EditCanvasOverlay";
import type { MaskCanvasHandle } from "./MaskCanvasLayer";
import { MaskCanvasLayer } from "./MaskCanvasLayer";

export interface ViewportTransform {
  zoom: number;
  panX: number;
  panY: number;
  fitMode: boolean;
}

export interface CropSelection {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ViewerPaneProps {
  paneIndex?: number;
  paneLabel?: string;
  isActive?: boolean;
  showPaneChrome?: boolean;
  entry: ImageEntry | null;
  previewSrc?: string | null;
  compareEntry?: ImageEntry | null;
  compareSrcOverride?: string | null;
  beforeLabel?: string;
  afterLabel?: string;
  overlays?: OverlayBox[];
  onOverlayClick?: (box: OverlayBox, index: number) => void;
  onExitPreview?: () => void;
  cropActive?: boolean;
  cropRect?: CropSelection | null;
  onCropChange?: (crop: CropSelection) => void;
  maskEditor?: MaskEditorState;
  maskRestoreSrc?: string | null;
  maskCanvasRef?: React.RefObject<MaskCanvasHandle | null>;
  onCanUndoMaskStroke?: (canUndo: boolean) => void;
  engine: EngineStatus;
  backdrop: BackdropMode;
  transform: ViewportTransform;
  canPrev?: boolean;
  canNext?: boolean;
  isDraggingOver?: boolean;
  isPaneDragSource?: boolean;
  paneDropKind?: "swap" | "move" | null;
  onStartPaneDrag?: (e: React.PointerEvent<HTMLDivElement>) => void;
  editSession?: EditSession | null;
  isEditMode?: boolean;
  toolSettings?: EditToolSettings;
  spacePanning?: boolean;
  onUpdateEditSession?: (next: EditSession) => void;
  onPickColor?: (hex: string, target: "primary" | "secondary") => void;
  onEditTelemetry?: (telemetry: EditLiveTelemetry | null) => void;
  onDeselectEdit?: () => void;
  onFocus?: () => void;
  onClearPane?: () => void;
  onTransformChange: (
    next: ViewportTransform,
    delta?: { zoomRatio: number; dPanX: number; dPanY: number },
  ) => void;
  onNaturalSize?: (size: { width: number; height: number } | null) => void;
  onPrev?: () => void;
  onNext?: () => void;
  onOpenFile?: () => void;
  onOpenFolder?: () => void;
}

const BACKDROP_CLASS: Record<BackdropMode, string> = {
  "checker-dark": "bg-checker-dark",
  "checker-light": "bg-checker-light",
  "solid-black": "bg-black",
  "solid-white": "bg-white",
};

const MIN_ZOOM = 0.04;
const MAX_ZOOM = 32;

export function ViewerPane({
  paneIndex = 0,
  paneLabel,
  isActive = true,
  showPaneChrome = false,
  entry,
  previewSrc = null,
  compareEntry = null,
  compareSrcOverride = null,
  beforeLabel = "Before",
  afterLabel = "After",
  overlays = [],
  onOverlayClick,
  onExitPreview,
  cropActive = false,
  cropRect = null,
  onCropChange,
  maskEditor,
  maskRestoreSrc = null,
  maskCanvasRef,
  onCanUndoMaskStroke,
  engine,
  backdrop,
  transform,
  canPrev = false,
  canNext = false,
  isDraggingOver = false,
  isPaneDragSource = false,
  paneDropKind = null,
  onStartPaneDrag,
  editSession = null,
  isEditMode = false,
  toolSettings,
  spacePanning = false,
  onUpdateEditSession,
  onPickColor,
  onEditTelemetry,
  onDeselectEdit,
  onFocus,
  onClearPane,
  onTransformChange,
  onNaturalSize,
  onPrev,
  onNext,
  onOpenFile,
  onOpenFolder,
}: ViewerPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const imageBoxRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const compositeCanvasRef = useRef<HTMLCanvasElement>(null);
  const editOverlayCanvasRef = useRef<HTMLCanvasElement>(null);

  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [decodeError, setDecodeError] = useState<string | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [curtainRatio, setCurtainRatio] = useState(0.5);
  const [draggingCurtain, setDraggingCurtain] = useState(false);

  const dragStartRef = useRef<{
    x: number;
    y: number;
    panX: number;
    panY: number;
    moved: boolean;
    clickedOutsideImage: boolean;
  } | null>(null);
  const cropDragRef = useRef<{
    startX: number;
    startY: number;
    orig: CropSelection;
    mode: "move" | "se";
  } | null>(null);

  const transformRef = useRef(transform);
  transformRef.current = transform;
  const onTransformChangeRef = useRef(onTransformChange);
  onTransformChangeRef.current = onTransformChange;
  const onNaturalSizeRef = useRef(onNaturalSize);
  onNaturalSizeRef.current = onNaturalSize;

  const src = previewSrc ?? (entry ? resolveImageSrc(entry, engine) : null);
  const compareSrc =
    compareSrcOverride ?? (compareEntry ? resolveImageSrc(compareEntry, engine) : null);
  const hasCurtain = Boolean(src && compareSrc);
  const showLayerCanvas = Boolean(
    editSession && natural && !maskEditor?.active && !previewSrc,
  );
  const displaySize =
    showLayerCanvas && editSession
      ? { width: editSession.width, height: editSession.height }
      : natural;

  const redrawComposite = useCallback(() => {
    if (!showLayerCanvas || !editSession || !compositeCanvasRef.current) return;
    compositeLayersToCanvas(
      editSession.layers,
      editSession.width,
      editSession.height,
      compositeCanvasRef.current,
    );
  }, [showLayerCanvas, editSession]);

  useLayoutEffect(() => {
    redrawComposite();
  }, [redrawComposite, editSession?.revision]);

  const computeFitZoom = useCallback(
    (imgW: number, imgH: number) => {
      const el = containerRef.current;
      if (!el || imgW <= 0 || imgH <= 0) return 1;
      const pad = showPaneChrome ? 20 : 28;
      const availW = Math.max(64, el.clientWidth - pad * 2);
      const availH = Math.max(64, el.clientHeight - pad * 2);
      return Math.min(1, availW / imgW, availH / imgH);
    },
    [showPaneChrome],
  );

  useEffect(() => {
    setNatural(null);
    setDecodeError(null);
    onNaturalSizeRef.current?.(null);
  }, [entry?.path, entry?.objectUrl]);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (el && (el.clientWidth !== viewportSize.width || el.clientHeight !== viewportSize.height)) {
      setViewportSize({ width: el.clientWidth, height: el.clientHeight });
    }
    if (!transform.fitMode || !displaySize) return;
    const fit = computeFitZoom(displaySize.width, displaySize.height);
    if (
      Math.abs(fit - transform.zoom) > 0.001 ||
      transform.panX !== 0 ||
      transform.panY !== 0
    ) {
      onTransformChangeRef.current({ zoom: fit, panX: 0, panY: 0, fitMode: true });
    }
  }, [transform.fitMode, transform.zoom, transform.panX, transform.panY, displaySize?.width, displaySize?.height, computeFitZoom, viewportSize.width, viewportSize.height]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setViewportSize({ width: el.clientWidth, height: el.clientHeight });
    const ro = new ResizeObserver(() => {
      setViewportSize({ width: el.clientWidth, height: el.clientHeight });
      const cur = transformRef.current;
      if (cur.fitMode && displaySize) {
        const fit = computeFitZoom(displaySize.width, displaySize.height);
        onTransformChangeRef.current({ zoom: fit, panX: 0, panY: 0, fitMode: true });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [displaySize?.width, displaySize?.height, computeFitZoom]);

  const handleImageLoad = () => {
    const img = imgRef.current;
    if (!img) return;
    const size = { width: img.naturalWidth, height: img.naturalHeight };
    setNatural(size);
    setDecodeError(null);
    onNaturalSizeRef.current?.(size);
    if (transformRef.current.fitMode) {
      const fit = computeFitZoom(size.width, size.height);
      onTransformChangeRef.current({ zoom: fit, panX: 0, panY: 0, fitMode: true });
    }
  };

  // Recover `natural` synchronously if cached `<img>` completed before onLoad bound
  useLayoutEffect(() => {
    const img = imgRef.current;
    if (!natural && img && img.complete && img.naturalWidth > 0) {
      handleImageLoad();
    }
  });

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!entry || !natural) return;
    e.preventDefault();
    onFocus?.();
    const el = containerRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const cursorX = e.clientX - rect.left - rect.width / 2;
    const cursorY = e.clientY - rect.top - rect.height / 2;

    const cur = transformRef.current;
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, cur.zoom * factor));
    const ratio = nextZoom / cur.zoom;
    const nextPanX = cursorX - (cursorX - cur.panX) * ratio;
    const nextPanY = cursorY - (cursorY - cur.panY) * ratio;

    onTransformChange(
      { zoom: nextZoom, panX: nextPanX, panY: nextPanY, fitMode: false },
      { zoomRatio: ratio, dPanX: nextPanX - cur.panX, dPanY: nextPanY - cur.panY },
    );
  };

  const isEditInteractive = Boolean(
    isEditMode &&
      showLayerCanvas &&
      !cropActive &&
      !spacePanning &&
      toolSettings &&
      toolSettings.tool !== "hand",
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    onFocus?.();
    const allowPanBtn = isEditInteractive ? e.button === 1 : e.button === 0 || e.button === 1;
    if (!entry || !allowPanBtn || draggingCurtain || cropDragRef.current) return;
    let clickedOutsideImage = false;
    if (e.button === 0 && imageBoxRef.current) {
      const r = imageBoxRef.current.getBoundingClientRect();
      clickedOutsideImage =
        e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsPanning(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: transformRef.current.panX,
      panY: transformRef.current.panY,
      moved: false,
      clickedOutsideImage,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingCurtain && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const pct = (e.clientX - rect.left) / Math.max(1, rect.width);
      setCurtainRatio(Math.min(0.98, Math.max(0.02, pct)));
      return;
    }

    if (cropDragRef.current && natural && onCropChange) {
      const cd = cropDragRef.current;
      const dx = Math.round((e.clientX - cd.startX) / transformRef.current.zoom);
      const dy = Math.round((e.clientY - cd.startY) / transformRef.current.zoom);
      if (cd.mode === "move") {
        const nx = Math.max(0, Math.min(natural.width - cd.orig.w, cd.orig.x + dx));
        const ny = Math.max(0, Math.min(natural.height - cd.orig.h, cd.orig.y + dy));
        onCropChange({ ...cd.orig, x: nx, y: ny });
      } else {
        const nw = Math.max(16, Math.min(natural.width - cd.orig.x, cd.orig.w + dx));
        const nh = Math.max(16, Math.min(natural.height - cd.orig.y, cd.orig.h + dy));
        onCropChange({ ...cd.orig, w: nw, h: nh });
      }
      return;
    }

    const start = dragStartRef.current;
    if (!start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) >= 4) {
      start.moved = true;
    }
    const cur = transformRef.current;
    const nextPanX = start.panX + (e.clientX - start.x);
    const nextPanY = start.panY + (e.clientY - start.y);
    onTransformChange(
      { ...cur, panX: nextPanX, panY: nextPanY, fitMode: false },
      { zoomRatio: 1, dPanX: nextPanX - cur.panX, dPanY: nextPanY - cur.panY },
    );
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingCurtain) setDraggingCurtain(false);
    if (cropDragRef.current) cropDragRef.current = null;
    if (dragStartRef.current) {
      const { moved, clickedOutsideImage } = dragStartRef.current;
      dragStartRef.current = null;
      setIsPanning(false);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (
        !moved &&
        clickedOutsideImage &&
        isEditMode &&
        showLayerCanvas &&
        (editSession?.selection || editSession?.floating)
      ) {
        onDeselectEdit?.();
      }
    }
  };

  const handleAutoPanBy = useCallback((dPanX: number, dPanY: number) => {
    const cur = transformRef.current;
    const nextPanX = cur.panX + dPanX;
    const nextPanY = cur.panY + dPanY;
    const next = { ...cur, panX: nextPanX, panY: nextPanY, fitMode: false };
    transformRef.current = next;
    onTransformChangeRef.current(next, { zoomRatio: 1, dPanX, dPanY });
  }, []);

  const handleDoubleClick = () => {
    if (!natural || cropActive || isEditInteractive) return;
    if (transformRef.current.fitMode) {
      onTransformChange({ zoom: 1, panX: 0, panY: 0, fitMode: false });
    } else {
      const fit = computeFitZoom(natural.width, natural.height);
      onTransformChange({ zoom: fit, panX: 0, panY: 0, fitMode: true });
    }
  };

  const waitingForEngine = Boolean(entry && !entry.browser_native && !engine.ready && !engine.error);

  const imgStyle: React.CSSProperties = {
    transform: `translate(${transform.panX}px, ${transform.panY}px) scale(${transform.zoom})`,
    transformOrigin: "center center",
    imageRendering: transform.zoom >= 2 ? "pixelated" : "auto",
  };

  return (
    <div
      ref={containerRef}
      data-pane-index={paneIndex}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onDoubleClick={handleDoubleClick}
      className={`relative w-full h-full overflow-hidden flex items-center justify-center ${
        isEditMode && showLayerCanvas ? "bg-[#2b2d31]" : BACKDROP_CLASS[backdrop]
      } ${showPaneChrome ? (isActive ? "ring-2 ring-inset ring-sky-500/75" : "ring-1 ring-inset ring-neutral-800") : ""} ${
        entry ? (isPanning ? "cursor-grabbing" : "cursor-grab") : "cursor-default"
      }`}
    >
      {/* Multi-pane Top Pill Header */}
      {showPaneChrome && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-2 left-2 right-2 z-20 flex items-start justify-between gap-2 pointer-events-none"
        >
          <div
            onPointerDown={(e) => {
              if (e.button !== 0 || !entry || !onStartPaneDrag) return;
              e.stopPropagation();
              onFocus?.();
              onStartPaneDrag(e);
            }}
            title={
              entry && onStartPaneDrag
                ? `Drag to move or swap Pane ${paneLabel ?? ""} with another pane\n${entry.originPath ?? entry.path}`
                : entry
                  ? entry.originPath ?? entry.path
                  : undefined
            }
            className={`pointer-events-auto flex items-start gap-1.5 px-2 py-1 rounded-md bg-neutral-950/85 border border-neutral-800 backdrop-blur text-[11px] max-w-[85%] min-w-0 transition-opacity ${
              entry && onStartPaneDrag
                ? "cursor-grab active:cursor-grabbing hover:border-neutral-600"
                : ""
            } ${isPaneDragSource ? "opacity-50 border-sky-400/60" : ""}`}
          >
            {entry && onStartPaneDrag && (
              <GripVertical className="mt-0.5 w-3.5 h-3.5 text-neutral-500 shrink-0 -ml-0.5" />
            )}
            {paneLabel && (
              <span
                className={`mt-0.5 px-1.5 py-0.2 rounded font-semibold shrink-0 ${
                  isActive ? "bg-sky-500 text-neutral-950" : "bg-neutral-800 text-neutral-300"
                }`}
              >
                {paneLabel}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="truncate text-neutral-200 font-medium">
                  {entry ? entry.name : "Empty Pane — click & pick from filmstrip"}
                </span>
                {editSession?.dirty && (
                  <span
                    title="Unsaved layer/image edits"
                    className="w-2 h-2 rounded-full bg-amber-400 shrink-0"
                  />
                )}
                {isEditMode && entry && (
                  <span className="px-1 py-0.2 rounded bg-sky-500/20 border border-sky-400/35 text-[9px] font-semibold text-sky-300 shrink-0">
                    EDIT
                  </span>
                )}
                {displaySize && (
                  <span className="text-neutral-400 font-mono shrink-0">
                    {displaySize.width}×{displaySize.height}
                  </span>
                )}
              </div>
              {entry && (
                <div className="text-[10px] text-neutral-400 truncate">
                  {entry.objectUrl
                    ? entry.originPath
                      ? `Edited · ${parentDirOf(entry.originPath) ?? entry.originPath}`
                      : "Clipboard"
                    : parentDirOf(entry.path) ?? entry.path}
                </div>
              )}
            </div>
          </div>
          {entry && onClearPane && (
            <button
              onClick={onClearPane}
              title="Close Pane"
              className="pointer-events-auto p-1 rounded-md bg-neutral-950/80 hover:bg-neutral-800 border border-neutral-800 text-neutral-400 hover:text-neutral-100 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Single-View Close Button */}
      {!showPaneChrome && entry && onClearPane && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-2.5 right-2.5 z-20"
        >
          <button
            type="button"
            onClick={onClearPane}
            title="Close Image"
            aria-label="Close Image"
            className="flex items-center gap-1 px-2 py-1 rounded-md bg-neutral-950/85 hover:bg-neutral-800 border border-neutral-800 text-[11px] text-neutral-300 hover:text-white shadow-lg backdrop-blur cursor-pointer transition-colors"
          >
            <X className="w-3.5 h-3.5" />
            <span>Close</span>
          </button>
        </div>
      )}

      {/* Empty Welcome / Empty Pane State */}
      {!entry && (
        <div
          onPointerDown={(e) => {
            e.stopPropagation();
            onFocus?.();
          }}
          className="max-w-sm w-full mx-4 rounded-2xl border border-neutral-800 bg-neutral-900/90 backdrop-blur p-6 text-center shadow-2xl"
        >
          <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/30 mx-auto mb-3 flex items-center justify-center">
            <ImagePlus className="w-5 h-5 text-sky-400" />
          </div>
          <h2 className="text-sm font-semibold text-neutral-100">
            {showPaneChrome ? `Pane ${paneLabel ?? ""}` : "AxPro Viewer"}
          </h2>
          <p className="mt-1 text-xs text-neutral-400 leading-relaxed">
            {showPaneChrome
              ? "Click a thumbnail below, drop an image here, or open a file."
              : "Drop images or a folder here, paste with Ctrl+V, or open a file."}
          </p>
          {(onOpenFile || onOpenFolder) && (
            <div className="mt-4 flex items-center justify-center gap-2">
              {onOpenFile && (
                <button
                  onClick={onOpenFile}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-neutral-950 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  Open
                </button>
              )}
              {onOpenFolder && (
                <button
                  onClick={onOpenFolder}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs font-medium transition-colors cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Folder
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {waitingForEngine && (
        <div className="px-4 py-2.5 rounded-lg bg-neutral-900/90 border border-neutral-800 text-xs text-neutral-300 shadow-lg z-10">
          Decoding {entry?.ext.toUpperCase()} via Python engine...
        </div>
      )}

      {decodeError && (
        <div className="px-4 py-3 rounded-lg bg-rose-950/90 border border-rose-800 text-xs text-rose-200 max-w-md text-center z-10">
          {decodeError}
        </div>
      )}

      {/* Full-pane Edit Interaction Overlay (allows starting select / rotate / brush outside image edge) */}
      {showLayerCanvas &&
        isEditMode &&
        !cropActive &&
        editSession &&
        toolSettings &&
        onUpdateEditSession &&
        onPickColor && (
          <EditCanvasOverlay
            paneIndex={paneIndex}
            session={editSession}
            toolSettings={toolSettings}
            zoom={transform.zoom}
            panX={transform.panX}
            panY={transform.panY}
            spacePanning={spacePanning}
            compositeCanvasRef={compositeCanvasRef}
            overlayCanvasRef={editOverlayCanvasRef}
            imageBoxRef={imageBoxRef}
            onRedrawComposite={redrawComposite}
            onUpdateSession={onUpdateEditSession}
            onPickColor={onPickColor}
            onPanBy={handleAutoPanBy}
            onFocusPane={onFocus}
            onTelemetry={onEditTelemetry}
          />
        )}

      {/* Primary Image + Pixel-Aligned Overlays & Crop Box */}
      {entry && src && !decodeError && (
        <div
          ref={imageBoxRef}
          style={{
            ...imgStyle,
            width: displaySize?.width,
            height: displaySize?.height,
          }}
          className={`relative shrink-0 will-change-transform ${
            isEditMode && showLayerCanvas
              ? `${BACKDROP_CLASS[backdrop]} ring-1 ring-neutral-500/45 shadow-[0_10px_36px_rgba(0,0,0,0.65)]`
              : ""
          }`}
        >
          <img
            ref={imgRef}
            src={src}
            alt={entry.name}
            draggable={false}
            onLoad={handleImageLoad}
            onError={() => setDecodeError(`Could not render ${entry.name}`)}
            className={`block max-w-none max-h-none select-none pointer-events-none ${
              (maskEditor?.active && natural) || showLayerCanvas ? "opacity-0 w-full h-full" : ""
            }`}
          />

          {/* Per-Pane Live Composited Layer Canvas */}
          {showLayerCanvas && editSession && (
            <canvas
              ref={compositeCanvasRef}
              width={editSession.width}
              height={editSession.height}
              style={{ imageRendering: transform.zoom >= 2 ? "pixelated" : "auto" }}
              className="absolute inset-0 w-full h-full pointer-events-none select-none"
            />
          )}

          {/* Per-Pane Selection & Transform Handle Overlay Canvas */}
          {showLayerCanvas && isEditMode && editSession && (
            <canvas
              ref={editOverlayCanvasRef}
              width={editSession.width}
              height={editSession.height}
              style={{ imageRendering: transform.zoom >= 2 ? "pixelated" : "auto" }}
              className="absolute inset-0 w-full h-full pointer-events-none select-none z-20"
            />
          )}

          {/* Interactive Brush / Lasso Mask Touch-Up Canvas */}
          {natural && maskEditor?.active && (
            <MaskCanvasLayer
              ref={maskCanvasRef}
              width={natural.width}
              height={natural.height}
              zoom={transform.zoom}
              currentSrc={src}
              restoreSrc={maskRestoreSrc ?? src}
              editor={maskEditor}
              onCanUndoStrokeChange={onCanUndoMaskStroke}
            />
          )}
        </div>
      )}

      {/* Unscaled Screen-Space Item Separator & Crop Overlays (always razor-sharp at any zoom) */}
      {entry && src && !decodeError && natural && displaySize && viewportSize.width > 0 && (overlays.length > 0 || (cropActive && cropRect)) && (
        <div className="absolute inset-0 overflow-hidden pointer-events-none z-[15]">
          {overlays.map((box, idx) => {
            const left =
              viewportSize.width / 2 +
              transform.panX +
              (box.x0 - displaySize.width / 2) * transform.zoom;
            const top =
              viewportSize.height / 2 +
              transform.panY +
              (box.y0 - displaySize.height / 2) * transform.zoom;
            const width = Math.max(2, (box.x1 - box.x0) * transform.zoom);
            const height = Math.max(2, (box.y1 - box.y0) * transform.zoom);
            return (
              <div
                key={box.id}
                onPointerDown={(e) => {
                  if (onOverlayClick) e.stopPropagation();
                }}
                onClick={(e) => {
                  if (!onOverlayClick) return;
                  e.stopPropagation();
                  onOverlayClick(box, idx);
                }}
                title={onOverlayClick ? `Click to inspect & rename ${box.label}` : box.label}
                style={{
                  left,
                  top,
                  width,
                  height,
                  borderColor: box.color || "#38bdf8",
                  borderWidth: "1.5px",
                }}
                className={`absolute border bg-sky-400/10 ${
                  onOverlayClick
                    ? "pointer-events-auto cursor-pointer hover:bg-sky-400/25 transition-colors"
                    : "pointer-events-none"
                }`}
              >
                <span className="inline-block px-1.5 py-0.5 bg-sky-500 text-neutral-950 text-[10px] font-bold leading-none rounded-br whitespace-nowrap shadow-xs">
                  {box.label}
                </span>
              </div>
            );
          })}

          {cropActive && cropRect && (
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                onFocus?.();
                containerRef.current?.setPointerCapture(e.pointerId);
                cropDragRef.current = {
                  startX: e.clientX,
                  startY: e.clientY,
                  orig: cropRect,
                  mode: "move",
                };
              }}
              style={{
                left:
                  viewportSize.width / 2 +
                  transform.panX +
                  (cropRect.x - displaySize.width / 2) * transform.zoom,
                top:
                  viewportSize.height / 2 +
                  transform.panY +
                  (cropRect.y - displaySize.height / 2) * transform.zoom,
                width: Math.max(4, cropRect.w * transform.zoom),
                height: Math.max(4, cropRect.h * transform.zoom),
              }}
              className="pointer-events-auto absolute border-2 border-amber-400 bg-amber-400/10 cursor-move shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
            >
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  containerRef.current?.setPointerCapture(e.pointerId);
                  cropDragRef.current = {
                    startX: e.clientX,
                    startY: e.clientY,
                    orig: cropRect,
                    mode: "se",
                  };
                }}
                className="absolute right-0 bottom-0 translate-x-1/2 translate-y-1/2 w-3.5 h-3.5 bg-amber-400 border border-neutral-950 rounded-sm cursor-nwse-resize"
              />
            </div>
          )}
        </div>
      )}

      {/* After Layer when Before/After Curtain Comparison is Active */}
      {hasCurtain && compareSrc && (
        <div
          style={{ clipPath: `inset(0 0 0 ${curtainRatio * 100}%)` }}
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
        >
          <div
            style={{
              ...imgStyle,
              width: natural?.width,
              height: natural?.height,
            }}
            className="relative shrink-0 will-change-transform"
          >
            <img
              src={compareSrc}
              alt={afterLabel}
              draggable={false}
              className="block w-full h-full max-w-none max-h-none select-none pointer-events-none"
            />
          </div>
        </div>
      )}

      {hasCurtain && (
        <>
          <div className="absolute bottom-3 left-3 z-20 px-2 py-0.5 rounded bg-neutral-950/80 border border-neutral-700 text-[11px] font-medium text-neutral-200 pointer-events-none">
            {beforeLabel}
          </div>
          <div className="absolute bottom-3 right-3 z-20 px-2 py-0.5 rounded bg-neutral-950/80 border border-sky-500/50 text-[11px] font-medium text-sky-300 pointer-events-none">
            {afterLabel}
          </div>
          <div
            onPointerDown={(e) => {
              e.stopPropagation();
              setDraggingCurtain(true);
              containerRef.current?.setPointerCapture(e.pointerId);
            }}
            style={{ left: `${curtainRatio * 100}%` }}
            className="absolute inset-y-0 -translate-x-1/2 w-5 z-30 flex items-center justify-center cursor-ew-resize group"
          >
            <div className="w-0.5 h-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.7)]" />
            <div className="absolute w-7 h-7 rounded-full bg-sky-500 border-2 border-neutral-950 shadow-lg flex items-center justify-center text-[10px] font-bold text-neutral-950 group-hover:scale-110 transition-transform">
              ↔
            </div>
          </div>
        </>
      )}

      {!showPaneChrome && entry && canPrev && onPrev && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onPrev();
          }}
          title="Previous Image (Left Arrow)"
          className="absolute left-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-neutral-950/65 hover:bg-neutral-900 border border-neutral-700/70 text-neutral-200 flex items-center justify-center opacity-0 hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
      )}
      {!showPaneChrome && entry && canNext && onNext && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onNext();
          }}
          title="Next Image (Right Arrow)"
          className="absolute right-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-neutral-950/65 hover:bg-neutral-900 border border-neutral-700/70 text-neutral-200 flex items-center justify-center opacity-0 hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      )}

      {/* Floating Preview Mode Bar */}
      {(previewSrc || overlays.length > 0) && onExitPreview && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 px-3 py-1.5 rounded-full bg-neutral-950/90 border border-sky-500/40 backdrop-blur shadow-xl text-xs"
        >
          <span className="text-sky-300 font-medium">
            Preview Mode{overlays.length > 0 ? ` · ${overlays.length} items (click box to inspect)` : ""}
          </span>
          <button
            onClick={onExitPreview}
            className="px-2 py-0.5 rounded-full bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-[11px] font-medium cursor-pointer"
          >
            Exit (Esc)
          </button>
        </div>
      )}

      {paneDropKind && (
        <div className="absolute inset-2 z-40 rounded-xl border-2 border-dashed border-sky-400 bg-sky-500/12 backdrop-blur-[1px] flex flex-col items-center justify-center pointer-events-none">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-neutral-950/90 border border-sky-400/60 text-xs font-semibold text-sky-200 shadow-xl">
            <ArrowLeftRight className="w-3.5 h-3.5 text-sky-400" />
            <span>
              {paneDropKind === "swap"
                ? `Swap with Pane ${paneLabel ?? ""}`
                : `Move to Pane ${paneLabel ?? ""}`}
            </span>
          </div>
        </div>
      )}

      {isDraggingOver && (
        <div className="absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-sky-400 bg-sky-500/10 backdrop-blur-[2px] flex flex-col items-center justify-center pointer-events-none">
          <Upload className="w-8 h-8 text-sky-300 mb-2" />
          <p className="text-sm font-semibold text-sky-200">
            Drop images (multi-select opens side-by-side) or folder
          </p>
        </div>
      )}
    </div>
  );
}
