import { useCallback, useEffect, useImperativeHandle, useRef, useState, forwardRef } from "react";
import type { MaskEditorState } from "../api/axpro";

export interface MaskCanvasHandle {
  exportPngDataUrl: () => string | null;
  undoStroke: () => void;
}

interface MaskCanvasLayerProps {
  width: number;
  height: number;
  zoom: number;
  currentSrc: string;
  restoreSrc: string;
  editor: MaskEditorState;
  onCanUndoStrokeChange?: (canUndo: boolean) => void;
}

export const MaskCanvasLayer = forwardRef<MaskCanvasHandle, MaskCanvasLayerProps>(
  function MaskCanvasLayer(
    { width, height, zoom, currentSrc, restoreSrc, editor, onCanUndoStrokeChange },
    ref,
  ) {
    const workCanvasRef = useRef<HTMLCanvasElement>(null);
    const restoreCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const stampCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const undoStackRef = useRef<ImageData[]>([]);
    const paintingRef = useRef(false);
    const lastPtRef = useRef<{ x: number; y: number } | null>(null);

    const [lassoPoints, setLassoPoints] = useState<{ x: number; y: number }[]>([]);
    const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null);
    const [loaded, setLoaded] = useState(false);

    const notifyUndo = useCallback(() => {
      onCanUndoStrokeChange?.(undoStackRef.current.length > 0);
    }, [onCanUndoStrokeChange]);

    // Initialize working canvas and restore-source offscreen canvas
    useEffect(() => {
      let cancelled = false;
      setLoaded(false);
      undoStackRef.current = [];
      notifyUndo();

      const loadImage = (src: string) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const im = new Image();
          im.crossOrigin = "anonymous";
          im.onload = () => resolve(im);
          im.onerror = () => reject(new Error("Failed to load mask image"));
          im.src = src;
        });

      Promise.all([loadImage(currentSrc), loadImage(restoreSrc)])
        .then(([curImg, restImg]) => {
          if (cancelled) return;
          const work = workCanvasRef.current;
          if (!work) return;
          work.width = width;
          work.height = height;
          const wctx = work.getContext("2d");
          if (!wctx) return;
          wctx.clearRect(0, 0, width, height);
          wctx.drawImage(curImg, 0, 0, width, height);

          const restCanvas = document.createElement("canvas");
          restCanvas.width = width;
          restCanvas.height = height;
          const rctx = restCanvas.getContext("2d");
          if (rctx) {
            rctx.drawImage(restImg, 0, 0, width, height);
          }
          restoreCanvasRef.current = restCanvas;
          setLoaded(true);
        })
        .catch(() => {});

      return () => {
        cancelled = true;
      };
    }, [currentSrc, restoreSrc, width, height, notifyUndo]);

    useImperativeHandle(
      ref,
      () => ({
        exportPngDataUrl: () => {
          const work = workCanvasRef.current;
          if (!work || !loaded) return null;
          return work.toDataURL("image/png");
        },
        undoStroke: () => {
          const work = workCanvasRef.current;
          const snapshot = undoStackRef.current.pop();
          if (!work || !snapshot) return;
          const ctx = work.getContext("2d");
          if (ctx) {
            ctx.putImageData(snapshot, 0, 0);
          }
          notifyUndo();
        },
      }),
      [loaded, notifyUndo],
    );

    const pushUndoSnapshot = () => {
      const work = workCanvasRef.current;
      if (!work) return;
      const ctx = work.getContext("2d");
      if (!ctx) return;
      const snap = ctx.getImageData(0, 0, width, height);
      undoStackRef.current.push(snap);
      if (undoStackRef.current.length > 20) {
        undoStackRef.current.shift();
      }
      notifyUndo();
    };

    const toCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
      const work = workCanvasRef.current;
      if (!work) return { x: 0, y: 0 };
      const rect = work.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * width,
        y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * height,
      };
    };

    const stampBrushAt = (cx: number, cy: number) => {
      const work = workCanvasRef.current;
      const rest = restoreCanvasRef.current;
      if (!work) return;
      const ctx = work.getContext("2d");
      if (!ctx) return;

      const r = Math.max(1, editor.brushSize / 2);
      const innerR = r * Math.min(0.98, Math.max(0.0, editor.hardness / 100));

      if (editor.mode === "erase") {
        ctx.save();
        ctx.globalCompositeOperation = "destination-out";
        const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, r);
        grad.addColorStop(0, "rgba(0,0,0,1)");
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (editor.mode === "restore" && rest) {
        const size = Math.ceil(r * 2 + 2);
        let stamp = stampCanvasRef.current;
        if (!stamp) {
          stamp = document.createElement("canvas");
          stampCanvasRef.current = stamp;
        }
        if (stamp.width !== size || stamp.height !== size) {
          stamp.width = size;
          stamp.height = size;
        }
        const sctx = stamp.getContext("2d");
        if (!sctx) return;

        const half = size / 2;
        sctx.clearRect(0, 0, size, size);
        const grad = sctx.createRadialGradient(half, half, innerR, half, half, r);
        grad.addColorStop(0, "rgba(0,0,0,1)");
        grad.addColorStop(1, "rgba(0,0,0,0)");
        sctx.globalCompositeOperation = "source-over";
        sctx.fillStyle = grad;
        sctx.beginPath();
        sctx.arc(half, half, r, 0, Math.PI * 2);
        sctx.fill();

        sctx.globalCompositeOperation = "source-in";
        sctx.drawImage(rest, cx - half, cy - half, size, size, 0, 0, size, size);
        ctx.drawImage(stamp, cx - half, cy - half);
      }
    };

    const stampLine = (a: { x: number; y: number }, b: { x: number; y: number }) => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      const step = Math.max(1, editor.brushSize * 0.2);
      const steps = Math.max(1, Math.ceil(dist / step));
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        stampBrushAt(a.x + dx * t, a.y + dy * t);
      }
    };

    const applyLasso = (pts: { x: number; y: number }[]) => {
      const work = workCanvasRef.current;
      const rest = restoreCanvasRef.current;
      if (!work || pts.length < 3) return;
      const ctx = work.getContext("2d");
      if (!ctx) return;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.closePath();

      if (editor.mode === "lasso-erase") {
        ctx.globalCompositeOperation = "destination-out";
        ctx.fillStyle = "#000000";
        ctx.fill();
      } else if (editor.mode === "lasso-restore" && rest) {
        ctx.clip();
        ctx.drawImage(rest, 0, 0, width, height);
      }
      ctx.restore();
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
      // Allow middle/right drag to pass through for panning while zoomed in
      if (e.button !== 0 || !loaded) return;
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      const pt = toCanvasCoords(e);
      setCursorPos(pt);
      pushUndoSnapshot();
      paintingRef.current = true;

      if (editor.mode === "erase" || editor.mode === "restore") {
        lastPtRef.current = pt;
        stampBrushAt(pt.x, pt.y);
      } else {
        setLassoPoints([pt]);
      }
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
      const pt = toCanvasCoords(e);
      setCursorPos(pt);
      if (!paintingRef.current) return;
      e.stopPropagation();

      if (editor.mode === "erase" || editor.mode === "restore") {
        const prev = lastPtRef.current ?? pt;
        stampLine(prev, pt);
        lastPtRef.current = pt;
      } else {
        setLassoPoints((prev) => [...prev, pt]);
      }
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!paintingRef.current) return;
      e.stopPropagation();
      paintingRef.current = false;
      lastPtRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (editor.mode === "lasso-erase" || editor.mode === "lasso-restore") {
        applyLasso(lassoPoints);
        setLassoPoints([]);
      }
    };

    const isBrush = editor.mode === "erase" || editor.mode === "restore";

    return (
      <div className="absolute inset-0">
        <canvas
          ref={workCanvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => setCursorPos(null)}
          className={`block w-full h-full ${isBrush ? "cursor-none" : "cursor-crosshair"}`}
        />

        {/* Brush Circle Reticle */}
        {isBrush && cursorPos && (
          <div
            style={{
              left: cursorPos.x - editor.brushSize / 2,
              top: cursorPos.y - editor.brushSize / 2,
              width: editor.brushSize,
              height: editor.brushSize,
              borderWidth: `${Math.max(1, 1.5 / zoom)}px`,
            }}
            className={`absolute rounded-full pointer-events-none border ${
              editor.mode === "erase"
                ? "border-rose-400 bg-rose-500/10"
                : "border-emerald-400 bg-emerald-500/10"
            }`}
          />
        )}

        {/* Lasso Polygon Preview */}
        {lassoPoints.length > 1 && (
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="absolute inset-0 w-full h-full pointer-events-none"
          >
            <polygon
              points={lassoPoints.map((p) => `${p.x},${p.y}`).join(" ")}
              fill={editor.mode === "lasso-erase" ? "rgba(244,63,94,0.22)" : "rgba(16,185,129,0.22)"}
              stroke={editor.mode === "lasso-erase" ? "#fb7185" : "#34d399"}
              strokeWidth={Math.max(1, 2 / zoom)}
              strokeDasharray={`${Math.max(2, 5 / zoom)} ${Math.max(2, 4 / zoom)}`}
            />
          </svg>
        )}
      </div>
    );
  },
);
