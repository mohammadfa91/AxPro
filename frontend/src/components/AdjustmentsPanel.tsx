import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Link2,
  Maximize2,
  RotateCcw,
  Sliders,
  Sparkles,
  Unlink2,
} from "lucide-react";
import { commitLayerPatch, resizeCanvasSession, resizeImageSession } from "../editor/composite";
import {
  applyAutoLevelsFilter,
  applyColorAdjustmentsToImageData,
  applyGaussianBlurFilter,
  applySepiaFilter,
  applySharpenFilter,
  DEFAULT_COLOR_ADJUSTMENTS,
  getTargetBounds,
  isDefaultAdjustments,
  type ColorAdjustmentParams,
} from "../editor/filters";
import type { EditLayer, EditSession, SelectionRect } from "../editor/types";

interface AdjustmentsPanelProps {
  session: EditSession | null;
  busy: boolean;
  onUpdateSession?: (next: EditSession) => void;
}

interface PreviewBaseline {
  sourceKey: string;
  layer: EditLayer;
  bounds: SelectionRect;
  before: ImageData;
}

type AdjustPopoverKind = "color" | "effects" | "resize";

const COLOR_SLIDERS: Array<{
  key: "brightness" | "contrast" | "saturation" | "hue" | "gamma";
  label: string;
  min: number;
  max: number;
  step: number;
  suffix: string;
}> = [
  { key: "brightness", label: "Brightness", min: -100, max: 100, step: 1, suffix: "" },
  { key: "contrast", label: "Contrast", min: -100, max: 100, step: 1, suffix: "" },
  { key: "saturation", label: "Saturation", min: -100, max: 100, step: 1, suffix: "" },
  { key: "hue", label: "Hue Shift", min: -180, max: 180, step: 1, suffix: "°" },
  { key: "gamma", label: "Gamma", min: 0.2, max: 3.0, step: 0.05, suffix: "" },
];

const ANCHOR_GRID: Array<Array<{ ax: -1 | 0 | 1; ay: -1 | 0 | 1; label: string }>> = [
  [
    { ax: -1, ay: -1, label: "Top-Left" },
    { ax: 0, ay: -1, label: "Top" },
    { ax: 1, ay: -1, label: "Top-Right" },
  ],
  [
    { ax: -1, ay: 0, label: "Left" },
    { ax: 0, ay: 0, label: "Center" },
    { ax: 1, ay: 0, label: "Right" },
  ],
  [
    { ax: -1, ay: 1, label: "Bottom-Left" },
    { ax: 0, ay: 1, label: "Bottom" },
    { ax: 1, ay: 1, label: "Bottom-Right" },
  ],
];

export function AdjustmentsPanel({ session, busy, onUpdateSession }: AdjustmentsPanelProps) {
  const [params, setParams] = useState<ColorAdjustmentParams>(DEFAULT_COLOR_ADJUSTMENTS);
  const [blurRadius, setBlurRadius] = useState(3);
  const [sharpenPct, setSharpenPct] = useState(80);

  const [resizeMode, setResizeMode] = useState<"image" | "canvas">("image");
  const [targetW, setTargetW] = useState(session?.width ?? 0);
  const [targetH, setTargetH] = useState(session?.height ?? 0);
  const [lockAspect, setLockAspect] = useState(true);
  const [smoothScale, setSmoothScale] = useState(true);
  const [anchor, setAnchor] = useState<{ ax: -1 | 0 | 1; ay: -1 | 0 | 1 }>({ ax: 0, ay: 0 });

  const [openMenu, setOpenMenu] = useState<AdjustPopoverKind | null>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);

  const colorBtnRef = useRef<HTMLButtonElement | null>(null);
  const effectsBtnRef = useRef<HTMLButtonElement | null>(null);
  const resizeBtnRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const baselineRef = useRef<PreviewBaseline | null>(null);
  const ownRevRef = useRef<number | null>(null);
  const latestSessionRef = useRef<EditSession | null>(session);
  latestSessionRef.current = session;
  const onUpdateRef = useRef(onUpdateSession);
  onUpdateRef.current = onUpdateSession;

  const restoreBaselinePixelsOnly = (): boolean => {
    const base = baselineRef.current;
    if (!base) return false;
    const ctx = base.layer.canvas.getContext("2d");
    if (ctx) {
      ctx.putImageData(base.before, base.bounds.x, base.bounds.y);
    }
    baselineRef.current = null;
    return true;
  };

  // Sync dimension fields when session changes, and clear stale preview baselines
  useEffect(() => {
    if (!session) {
      restoreBaselinePixelsOnly();
      setParams(DEFAULT_COLOR_ADJUSTMENTS);
      setOpenMenu(null);
      return;
    }
    setTargetW(session.width);
    setTargetH(session.height);

    if (ownRevRef.current !== null && session.revision === ownRevRef.current) {
      ownRevRef.current = null;
      return;
    }

    if (baselineRef.current) {
      const sameTarget =
        baselineRef.current.sourceKey === session.sourceKey &&
        baselineRef.current.layer.id === session.activeLayerId;
      if (!sameTarget) {
        restoreBaselinePixelsOnly();
        setParams(DEFAULT_COLOR_ADJUSTMENTS);
      }
    }
  }, [session?.sourceKey, session?.activeLayerId, session?.width, session?.height, session?.revision]);

  // Discard unapplied preview pixels cleanly when leaving Edit Mode
  useEffect(() => {
    return () => {
      if (restoreBaselinePixelsOnly() && latestSessionRef.current) {
        const s = latestSessionRef.current;
        queueMicrotask(() => {
          onUpdateRef.current?.({ ...s, revision: s.revision + 1 });
        });
      }
    };
  }, []);

  // Close open adjustment popover when clicking outside or pressing Escape
  useEffect(() => {
    if (!openMenu) return;
    const onMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (
        popoverRef.current?.contains(target) ||
        colorBtnRef.current?.contains(target) ||
        effectsBtnRef.current?.contains(target) ||
        resizeBtnRef.current?.contains(target)
      ) {
        return;
      }
      setOpenMenu(null);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setOpenMenu(null);
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenu]);

  const hasPendingPreview = Boolean(session && !isDefaultAdjustments(params));
  const activeLayer =
    session?.layers.find((l) => l.id === session.activeLayerId) ?? session?.layers[0] ?? null;

  const togglePopover = (kind: AdjustPopoverKind, btn: HTMLButtonElement | null) => {
    if (!session) return;
    if (openMenu === kind) {
      setOpenMenu(null);
      return;
    }
    if (btn) {
      const rect = btn.getBoundingClientRect();
      const width = kind === "resize" ? 284 : 276;
      setMenuPos({
        left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
        top: rect.bottom + 6,
      });
    }
    setOpenMenu(kind);
  };

  const updateColorPreview = (nextParams: ColorAdjustmentParams) => {
    if (!session || !onUpdateSession) return;
    setParams(nextParams);
    if (!activeLayer) return;
    const ctx = activeLayer.canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    if (
      !baselineRef.current ||
      baselineRef.current.sourceKey !== session.sourceKey ||
      baselineRef.current.layer.id !== activeLayer.id
    ) {
      const bounds = getTargetBounds(session);
      const before = ctx.getImageData(bounds.x, bounds.y, bounds.w, bounds.h);
      baselineRef.current = {
        sourceKey: session.sourceKey,
        layer: activeLayer,
        bounds,
        before,
      };
    }

    const base = baselineRef.current;
    const nextImg = applyColorAdjustmentsToImageData(
      base.before,
      nextParams,
      base.bounds,
      session.selection,
      session.width,
    );
    ctx.putImageData(nextImg, base.bounds.x, base.bounds.y);
    const nextRev = session.revision + 1;
    ownRevRef.current = nextRev;
    onUpdateSession({ ...session, revision: nextRev });
  };

  const handleCancelPreview = () => {
    if (!session || !onUpdateSession) return;
    const base = baselineRef.current;
    if (base) {
      restoreBaselinePixelsOnly();
      const nextRev = session.revision + 1;
      ownRevRef.current = nextRev;
      onUpdateSession({ ...session, revision: nextRev });
    }
    setParams(DEFAULT_COLOR_ADJUSTMENTS);
  };

  const handleApplyPreview = () => {
    if (!session || !onUpdateSession) return;
    const base = baselineRef.current;
    if (!base || isDefaultAdjustments(params)) {
      handleCancelPreview();
      return;
    }
    const ctx = base.layer.canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    const after = ctx.getImageData(base.bounds.x, base.bounds.y, base.bounds.w, base.bounds.h);
    baselineRef.current = null;
    ownRevRef.current = null;
    setParams(DEFAULT_COLOR_ADJUSTMENTS);
    onUpdateSession(
      commitLayerPatch(session, base.layer.id, base.bounds, base.before, after, "Color Adjust"),
    );
  };

  const runDirectEffect = (fn: (s: EditSession) => EditSession) => {
    if (!session || !onUpdateSession) return;
    if (hasPendingPreview) handleCancelPreview();
    onUpdateSession(fn(session));
  };

  const handleWidthInput = (val: number) => {
    if (!session) return;
    const w = Math.max(1, Math.min(8192, Math.round(val || 1)));
    setTargetW(w);
    if (lockAspect && session.width > 0) {
      setTargetH(Math.max(1, Math.round((w * session.height) / session.width)));
    }
  };

  const handleHeightInput = (val: number) => {
    if (!session) return;
    const h = Math.max(1, Math.min(8192, Math.round(val || 1)));
    setTargetH(h);
    if (lockAspect && session.height > 0) {
      setTargetW(Math.max(1, Math.round((h * session.width) / session.height)));
    }
  };

  const handleApplyResize = () => {
    if (!session || !onUpdateSession) return;
    if (hasPendingPreview) handleCancelPreview();
    if (resizeMode === "image") {
      onUpdateSession(resizeImageSession(session, targetW, targetH, smoothScale));
    } else {
      onUpdateSession(resizeCanvasSession(session, targetW, targetH, anchor.ax, anchor.ay));
    }
    setOpenMenu(null);
  };

  const triggerCls = (active: boolean) =>
    `flex items-center gap-1 px-2 py-0.5 rounded border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
      active
        ? "bg-sky-500/20 border-sky-400/50 text-sky-200 font-medium"
        : "bg-neutral-900 border-neutral-800 text-neutral-300 hover:bg-neutral-800 hover:border-neutral-700"
    }`;

  return (
    <div className="flex items-center gap-1.5 shrink-0 pl-2 border-l border-neutral-800">
      <button
        ref={colorBtnRef}
        type="button"
        disabled={!session || busy}
        onClick={() => togglePopover("color", colorBtnRef.current)}
        title="Color & Tone live adjustments"
        className={triggerCls(openMenu === "color" || hasPendingPreview)}
      >
        <Sliders className="w-3 h-3 text-sky-400" />
        <span>Color &amp; Tone</span>
        {hasPendingPreview && <span className="w-1.5 h-1.5 rounded-full bg-sky-400" />}
        <ChevronDown className="w-3 h-3 text-neutral-400" />
      </button>

      {hasPendingPreview && (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={handleApplyPreview}
            title="Apply color adjustments"
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500 hover:bg-sky-400 text-neutral-950 font-semibold cursor-pointer"
          >
            <Check className="w-3 h-3" />
            <span>Apply</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleCancelPreview}
            title="Reset color adjustments"
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
        </>
      )}

      <button
        ref={effectsBtnRef}
        type="button"
        disabled={!session || busy}
        onClick={() => togglePopover("effects", effectsBtnRef.current)}
        title="Pixel Effects & Quick Filters"
        className={triggerCls(openMenu === "effects")}
      >
        <Sparkles className="w-3 h-3 text-amber-400" />
        <span>Effects</span>
        <ChevronDown className="w-3 h-3 text-neutral-400" />
      </button>

      <button
        ref={resizeBtnRef}
        type="button"
        disabled={!session || busy}
        onClick={() => togglePopover("resize", resizeBtnRef.current)}
        title={session ? `Resize Image / Canvas (${session.width}×${session.height})` : "Resize"}
        className={triggerCls(openMenu === "resize")}
      >
        <Maximize2 className="w-3 h-3 text-emerald-400" />
        <span>Resize</span>
        <ChevronDown className="w-3 h-3 text-neutral-400" />
      </button>

      {session && openMenu && menuPos && (
        <div
          ref={popoverRef}
          style={{ left: `${menuPos.left}px`, top: `${menuPos.top}px` }}
          className={`fixed z-50 rounded-xl border border-neutral-700 bg-neutral-950/98 backdrop-blur-md shadow-2xl p-3 space-y-2.5 text-[11px] max-h-[80vh] overflow-y-auto ${
            openMenu === "resize" ? "w-[284px]" : "w-[276px]"
          }`}
        >
          {openMenu === "color" && (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-neutral-200">
                  <Sliders className="w-3.5 h-3.5 text-sky-400" />
                  <span>Color &amp; Tone</span>
                </div>
                <span className="text-[10px] font-mono text-neutral-500 truncate max-w-[130px]">
                  {session.selection
                    ? `Sel ${session.selection.bounds.w}×${session.selection.bounds.h}`
                    : activeLayer?.name ?? "Layer"}
                </span>
              </div>

              <div className="space-y-2">
                {COLOR_SLIDERS.map(({ key, label, min, max, step, suffix }) => {
                  const val = params[key];
                  return (
                    <div key={key}>
                      <div className="flex justify-between text-neutral-400 mb-0.5">
                        <span>{label}</span>
                        <span className="font-mono text-sky-300">
                          {key === "gamma" ? val.toFixed(2) : val}
                          {suffix}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={min}
                        max={max}
                        step={step}
                        disabled={busy}
                        value={val}
                        onChange={(e) =>
                          updateColorPreview({ ...params, [key]: Number(e.target.value) })
                        }
                        className="w-full accent-sky-400 cursor-pointer"
                      />
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => updateColorPreview({ ...params, grayscale: !params.grayscale })}
                  className={`py-1 rounded-md border font-medium transition-colors cursor-pointer ${
                    params.grayscale
                      ? "bg-sky-500/20 border-sky-400 text-sky-200"
                      : "bg-neutral-900 border-neutral-800 text-neutral-300 hover:bg-neutral-800"
                  }`}
                >
                  Grayscale
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => updateColorPreview({ ...params, invert: !params.invert })}
                  className={`py-1 rounded-md border font-medium transition-colors cursor-pointer ${
                    params.invert
                      ? "bg-sky-500/20 border-sky-400 text-sky-200"
                      : "bg-neutral-900 border-neutral-800 text-neutral-300 hover:bg-neutral-800"
                  }`}
                >
                  Invert Colors
                </button>
              </div>

              {hasPendingPreview && (
                <div className="flex gap-1.5 pt-1 border-t border-neutral-800">
                  <button
                    type="button"
                    onClick={handleCancelPreview}
                    className="flex-1 py-1.5 rounded-md bg-neutral-800 hover:bg-neutral-700 text-neutral-300 flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset
                  </button>
                  <button
                    type="button"
                    onClick={handleApplyPreview}
                    className="flex-1 py-1.5 rounded-md bg-sky-500 hover:bg-sky-400 text-neutral-950 font-semibold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Check className="w-3 h-3" />
                    Apply
                  </button>
                </div>
              )}
            </>
          )}

          {openMenu === "effects" && (
            <>
              <div className="flex items-center gap-1.5 font-semibold text-neutral-200">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                <span>Effects &amp; Filters</span>
              </div>

              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <div className="flex-1">
                    <div className="flex justify-between text-neutral-400 mb-0.5">
                      <span>Gaussian Blur</span>
                      <span className="font-mono text-sky-300">{blurRadius}px</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={20}
                      value={blurRadius}
                      disabled={busy}
                      onChange={(e) => setBlurRadius(Number(e.target.value))}
                      className="w-full accent-sky-400 cursor-pointer"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runDirectEffect((s) => applyGaussianBlurFilter(s, blurRadius))}
                    className="mt-3 px-2.5 py-1 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-medium cursor-pointer shrink-0"
                  >
                    Blur
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <div className="flex-1">
                    <div className="flex justify-between text-neutral-400 mb-0.5">
                      <span>Sharpen</span>
                      <span className="font-mono text-sky-300">{sharpenPct}%</span>
                    </div>
                    <input
                      type="range"
                      min={20}
                      max={200}
                      step={10}
                      value={sharpenPct}
                      disabled={busy}
                      onChange={(e) => setSharpenPct(Number(e.target.value))}
                      className="w-full accent-sky-400 cursor-pointer"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runDirectEffect((s) => applySharpenFilter(s, sharpenPct))}
                    className="mt-3 px-2.5 py-1 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-medium cursor-pointer shrink-0"
                  >
                    Sharpen
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runDirectEffect(applyAutoLevelsFilter)}
                  className="py-1 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-200 font-medium cursor-pointer"
                >
                  Auto Levels
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runDirectEffect(applySepiaFilter)}
                  className="py-1 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-200 font-medium cursor-pointer"
                >
                  Sepia Tone
                </button>
              </div>
            </>
          )}

          {openMenu === "resize" && (
            <>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 font-semibold text-neutral-200">
                  <Maximize2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Resize</span>
                </div>
                <div className="flex rounded-md bg-neutral-900 border border-neutral-800 p-0.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => setResizeMode("image")}
                    className={`px-2 py-0.5 rounded cursor-pointer ${
                      resizeMode === "image"
                        ? "bg-sky-500/20 text-sky-300 font-semibold"
                        : "text-neutral-400 hover:text-neutral-200"
                    }`}
                  >
                    Image
                  </button>
                  <button
                    type="button"
                    onClick={() => setResizeMode("canvas")}
                    className={`px-2 py-0.5 rounded cursor-pointer ${
                      resizeMode === "canvas"
                        ? "bg-sky-500/20 text-sky-300 font-semibold"
                        : "text-neutral-400 hover:text-neutral-200"
                    }`}
                  >
                    Canvas
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <label className="flex-1">
                  <span className="block text-[10px] text-neutral-500 mb-0.5">Width</span>
                  <input
                    type="number"
                    min={1}
                    max={8192}
                    value={targetW}
                    onChange={(e) => handleWidthInput(Number(e.target.value))}
                    className="w-full px-2 py-1 rounded bg-neutral-900 border border-neutral-800 text-neutral-200 font-mono text-[11px]"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setLockAspect((v) => !v)}
                  title={lockAspect ? "Aspect Ratio Locked" : "Aspect Ratio Unlocked"}
                  className={`mt-4 p-1.5 rounded border cursor-pointer ${
                    lockAspect
                      ? "bg-sky-500/15 border-sky-500/40 text-sky-300"
                      : "bg-neutral-900 border-neutral-800 text-neutral-500"
                  }`}
                >
                  {lockAspect ? <Link2 className="w-3 h-3" /> : <Unlink2 className="w-3 h-3" />}
                </button>
                <label className="flex-1">
                  <span className="block text-[10px] text-neutral-500 mb-0.5">Height</span>
                  <input
                    type="number"
                    min={1}
                    max={8192}
                    value={targetH}
                    onChange={(e) => handleHeightInput(Number(e.target.value))}
                    className="w-full px-2 py-1 rounded bg-neutral-900 border border-neutral-800 text-neutral-200 font-mono text-[11px]"
                  />
                </label>
              </div>

              {resizeMode === "image" ? (
                <label className="flex items-center gap-2 text-neutral-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={smoothScale}
                    onChange={(e) => setSmoothScale(e.target.checked)}
                    className="accent-sky-400"
                  />
                  <span>Smooth Resampling (uncheck for Pixel Art)</span>
                </label>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] text-neutral-400">Canvas Anchor:</span>
                  <div className="grid grid-cols-3 gap-0.5 bg-neutral-900 p-1 rounded border border-neutral-800">
                    {ANCHOR_GRID.flat().map((cell) => {
                      const selected = anchor.ax === cell.ax && anchor.ay === cell.ay;
                      return (
                        <button
                          key={cell.label}
                          type="button"
                          title={cell.label}
                          onClick={() => setAnchor({ ax: cell.ax, ay: cell.ay })}
                          className={`w-4 h-4 rounded-xs cursor-pointer ${
                            selected ? "bg-sky-400" : "bg-neutral-800 hover:bg-neutral-700"
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={busy || (targetW === session.width && targetH === session.height)}
                onClick={handleApplyResize}
                className="w-full py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-neutral-950 font-semibold cursor-pointer"
              >
                Apply {resizeMode === "image" ? "Image" : "Canvas"} Size ({targetW}×{targetH})
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
