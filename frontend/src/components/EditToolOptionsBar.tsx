import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  ChevronDown,
  Contrast,
  Crop,
  Italic,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { drawStyledShape, SHAPE_TEMPLATES } from "../editor/shapes";
import { TEXT_FONT_FAMILIES } from "../editor/textLayer";
import type {
  EditSelection,
  EditToolSettings,
  FloatingSelectionState,
  ShapeDrawMode,
  ShapeTemplateId,
  TextAlignMode,
} from "../editor/types";

interface EditToolOptionsBarProps {
  settings: EditToolSettings;
  selection: EditSelection | null;
  floating?: FloatingSelectionState | null;
  spacePanning: boolean;
  onChange: (next: EditToolSettings) => void;
  onClearSelection: () => void;
  onDeleteSelectionPixels: () => void;
  onCropToSelection: () => void;
  onInvertSelection?: () => void;
  onCommitFloating?: () => void;
  onCancelFloating?: () => void;
}

const TOOL_NAMES: Record<EditToolSettings["tool"], string> = {
  hand: "Pan / View",
  move: "Move Pixels",
  select_rect: "Rect Select",
  select_ellipse: "Ellipse Select",
  select_lasso: "Lasso Select",
  wand: "Magic Wand",
  brush: "Brush",
  pencil: "Pixel Pencil",
  eraser: "Eraser",
  bucket: "Paint Bucket",
  eyedropper: "Eyedropper",
  shape: "Shapes",
  text: "Text",
};

const SHAPE_MODES: Array<{ id: ShapeDrawMode; label: string }> = [
  { id: "filled", label: "Filled" },
  { id: "outline", label: "Outline" },
  { id: "both", label: "Both" },
];

const TEXT_ALIGNS: Array<{
  id: TextAlignMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "left", label: "Align Left", icon: AlignLeft },
  { id: "center", label: "Align Center", icon: AlignCenter },
  { id: "right", label: "Align Right", icon: AlignRight },
];

function ShapeMiniPreview({
  template,
  mode,
  primaryColor,
  secondaryColor,
}: {
  template: ShapeTemplateId;
  mode: ShapeDrawMode;
  primaryColor: string;
  secondaryColor: string;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    drawStyledShape(ctx, 2, 2, c.width - 4, c.height - 4, {
      template,
      mode,
      primaryColor,
      secondaryColor,
      strokeWidth: 1.8,
    });
  }, [template, mode, primaryColor, secondaryColor]);

  return <canvas ref={ref} width={18} height={18} className="w-[18px] h-[18px] shrink-0" />;
}

export function EditToolOptionsBar({
  settings,
  selection,
  floating = null,
  spacePanning,
  onChange,
  onClearSelection,
  onDeleteSelectionPixels,
  onCropToSelection,
  onInvertSelection,
  onCommitFloating,
  onCancelFloating,
}: EditToolOptionsBarProps) {
  const t = settings.tool;
  const showShapeControls = t === "shape" || (t === "move" && Boolean(floating?.shapeMeta));
  const showTextControls = t === "text" || (t === "move" && Boolean(floating?.textMeta));
  const showSize = t === "brush" || t === "pencil" || t === "eraser";
  const showHardness = t === "brush" || t === "eraser";
  const showOpacity =
    t === "brush" ||
    t === "pencil" ||
    t === "eraser" ||
    t === "bucket" ||
    showShapeControls ||
    showTextControls;
  const showTolerance = t === "bucket" || t === "wand";

  const [shapeMenuOpen, setShapeMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);
  const shapeBtnRef = useRef<HTMLButtonElement | null>(null);
  const shapeMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!shapeMenuOpen) return;
    const closeOnOutside = (ev: MouseEvent) => {
      if (
        shapeMenuRef.current?.contains(ev.target as Node) ||
        shapeBtnRef.current?.contains(ev.target as Node)
      ) {
        return;
      }
      setShapeMenuOpen(false);
    };
    window.addEventListener("mousedown", closeOnOutside);
    return () => window.removeEventListener("mousedown", closeOnOutside);
  }, [shapeMenuOpen]);

  useEffect(() => {
    if (!showShapeControls && shapeMenuOpen) setShapeMenuOpen(false);
  }, [showShapeControls, shapeMenuOpen]);

  const currentShapeSpec =
    SHAPE_TEMPLATES.find((s) => s.id === settings.shapeTemplate) ?? SHAPE_TEMPLATES[0];
  const shapeCategories = ["Basic", "Polygons & Stars", "Arrows", "Callouts & Symbols"] as const;

  return (
    <div className="h-9 shrink-0 border-b border-neutral-800 bg-neutral-950/90 px-3 flex items-center justify-between gap-3 text-[11px] overflow-x-auto select-none">
      <div className="flex items-center gap-3 shrink-0">
        <span className="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 font-semibold text-sky-300">
          {spacePanning ? "Pan (Space)" : TOOL_NAMES[t]}
        </span>

        {showSize && (
          <label className="flex items-center gap-1.5 text-neutral-300">
            <span className="text-neutral-400">Size</span>
            <input
              type="range"
              min={1}
              max={t === "pencil" ? 32 : 128}
              value={settings.brushSize}
              onChange={(e) => onChange({ ...settings, brushSize: Number(e.target.value) })}
              className="w-20 accent-sky-400 cursor-pointer"
            />
            <span className="font-mono text-sky-300 w-8">{settings.brushSize}px</span>
          </label>
        )}

        {showHardness && (
          <label className="flex items-center gap-1.5 text-neutral-300">
            <span className="text-neutral-400">Hardness</span>
            <input
              type="range"
              min={0}
              max={100}
              value={settings.hardness}
              onChange={(e) => onChange({ ...settings, hardness: Number(e.target.value) })}
              className="w-16 accent-sky-400 cursor-pointer"
            />
            <span className="font-mono text-sky-300 w-7">{settings.hardness}%</span>
          </label>
        )}

        {showOpacity && (
          <label className="flex items-center gap-1.5 text-neutral-300">
            <span className="text-neutral-400">Opacity</span>
            <input
              type="range"
              min={5}
              max={100}
              value={settings.opacity}
              onChange={(e) => onChange({ ...settings, opacity: Number(e.target.value) })}
              className="w-16 accent-sky-400 cursor-pointer"
            />
            <span className="font-mono text-sky-300 w-7">{settings.opacity}%</span>
          </label>
        )}

        {showTolerance && (
          <label className="flex items-center gap-1.5 text-neutral-300">
            <span className="text-neutral-400">Tolerance</span>
            <input
              type="range"
              min={0}
              max={160}
              value={settings.tolerance}
              onChange={(e) => onChange({ ...settings, tolerance: Number(e.target.value) })}
              className="w-20 accent-sky-400 cursor-pointer"
            />
            <span className="font-mono text-sky-300 w-6">{settings.tolerance}</span>
          </label>
        )}

        {(t === "select_rect" || t === "select_ellipse" || t === "select_lasso" || t === "wand") && (
          <span className="text-neutral-500">
            Ctrl = Add · Alt = Subtract
            {t === "select_rect" || t === "select_ellipse" ? " · Shift = 1:1 Square/Circle" : ""}
          </span>
        )}
        {t === "hand" && (
          <span className="text-neutral-500">
            Drag to pan · Wheel to zoom · Hold Alt in paint tools to pick color
          </span>
        )}
        {t === "move" && !showShapeControls && !showTextControls && (
          <span className="text-neutral-400">
            Drag inside to move · Edge/corner handles resize · Center circle = pivot · Drag outside corners to rotate
          </span>
        )}
        {t === "eyedropper" && (
          <div className="flex items-center gap-2 text-neutral-400">
            <span className="inline-flex items-center gap-1">
              <span
                className="w-3.5 h-3.5 rounded-xs border border-neutral-500"
                style={{ backgroundColor: settings.primaryColor }}
              />
              <span className="font-mono text-neutral-200">{settings.primaryColor.toUpperCase()}</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span
                className="w-3.5 h-3.5 rounded-xs border border-neutral-500"
                style={{ backgroundColor: settings.secondaryColor }}
              />
              <span className="font-mono text-neutral-400">{settings.secondaryColor.toUpperCase()}</span>
            </span>
            <span className="text-neutral-500">
              Hover to preview pixel · Click/Drag = Primary · Right-Click = Secondary
            </span>
          </div>
        )}

        {showShapeControls && (
          <div className="flex items-center gap-2.5">
            <button
              ref={shapeBtnRef}
              type="button"
              onClick={() => {
                if (!shapeMenuOpen && shapeBtnRef.current) {
                  const r = shapeBtnRef.current.getBoundingClientRect();
                  setMenuPos({
                    left: Math.min(window.innerWidth - 320, Math.max(8, r.left)),
                    top: r.bottom + 4,
                  });
                }
                setShapeMenuOpen((v) => !v);
              }}
              className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-neutral-100 cursor-pointer"
              title="Choose Shape Template"
            >
              <ShapeMiniPreview
                template={settings.shapeTemplate}
                mode="both"
                primaryColor="#38bdf8"
                secondaryColor="#e2e8f0"
              />
              <span className="font-medium">{currentShapeSpec.label}</span>
              <ChevronDown className="w-3 h-3 text-neutral-400" />
            </button>

            <div className="flex items-center rounded bg-neutral-900 border border-neutral-800 p-0.5">
              {SHAPE_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onChange({ ...settings, shapeMode: m.id })}
                  className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer transition-colors ${
                    settings.shapeMode === m.id
                      ? "bg-sky-500 text-neutral-950"
                      : "text-neutral-400 hover:text-neutral-200"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {settings.shapeMode !== "filled" && (
              <label className="flex items-center gap-1.5 text-neutral-300">
                <span className="text-neutral-400">Border</span>
                <input
                  type="range"
                  min={1}
                  max={48}
                  value={settings.shapeStrokeWidth}
                  onChange={(e) =>
                    onChange({ ...settings, shapeStrokeWidth: Number(e.target.value) })
                  }
                  className="w-16 accent-sky-400 cursor-pointer"
                />
                <span className="font-mono text-sky-300 w-7">{settings.shapeStrokeWidth}px</span>
              </label>
            )}

            <span className="text-neutral-500 hidden xl:inline">
              Drag to place · Shift = 1:1 · Alt = From center
            </span>
          </div>
        )}

        {showTextControls && (
          <div className="flex items-center gap-2">
            <select
              value={settings.textFontFamily}
              onChange={(e) => onChange({ ...settings, textFontFamily: e.target.value })}
              aria-label="Font family"
              className="rounded bg-neutral-900 border border-neutral-800 px-1.5 py-0.5 text-[11px] text-neutral-200 focus:outline-none focus:border-sky-500 cursor-pointer"
            >
              {TEXT_FONT_FAMILIES.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>

            <label className="flex items-center gap-1 text-neutral-300">
              <span className="text-neutral-400">Size</span>
              <input
                type="range"
                min={8}
                max={220}
                value={settings.textFontSize}
                onChange={(e) =>
                  onChange({ ...settings, textFontSize: Number(e.target.value) })
                }
                className="w-16 accent-sky-400 cursor-pointer"
              />
              <span className="font-mono text-sky-300 w-8">{settings.textFontSize}px</span>
            </label>

            <div className="flex items-center rounded bg-neutral-900 border border-neutral-800 p-0.5 gap-0.5">
              <button
                type="button"
                onClick={() => onChange({ ...settings, textBold: !settings.textBold })}
                title="Bold"
                className={`p-1 rounded cursor-pointer ${
                  settings.textBold
                    ? "bg-sky-500 text-neutral-950"
                    : "text-neutral-400 hover:text-neutral-100"
                }`}
              >
                <Bold className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => onChange({ ...settings, textItalic: !settings.textItalic })}
                title="Italic"
                className={`p-1 rounded cursor-pointer ${
                  settings.textItalic
                    ? "bg-sky-500 text-neutral-950"
                    : "text-neutral-400 hover:text-neutral-100"
                }`}
              >
                <Italic className="w-3 h-3" />
              </button>
            </div>

            <div className="flex items-center rounded bg-neutral-900 border border-neutral-800 p-0.5 gap-0.5">
              {TEXT_ALIGNS.map(({ id, label, icon: AlignIcon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onChange({ ...settings, textAlign: id })}
                  title={label}
                  className={`p-1 rounded cursor-pointer ${
                    settings.textAlign === id
                      ? "bg-sky-500 text-neutral-950"
                      : "text-neutral-400 hover:text-neutral-100"
                  }`}
                >
                  <AlignIcon className="w-3 h-3" />
                </button>
              ))}
            </div>

            <label className="flex items-center gap-1 text-neutral-300" title="Uses Secondary color">
              <span className="text-neutral-400">Outline</span>
              <input
                type="range"
                min={0}
                max={12}
                value={settings.textStrokeWidth}
                onChange={(e) =>
                  onChange({ ...settings, textStrokeWidth: Number(e.target.value) })
                }
                className="w-12 accent-sky-400 cursor-pointer"
              />
              <span className="font-mono text-sky-300 w-6">{settings.textStrokeWidth}px</span>
            </label>

            <span className="text-neutral-500 hidden xl:inline">
              Click canvas to add · Click existing text layer to edit
            </span>
          </div>
        )}

        {shapeMenuOpen && menuPos && (
          <div
            ref={shapeMenuRef}
            style={{ left: `${menuPos.left}px`, top: `${menuPos.top}px` }}
            className="fixed z-50 w-[308px] max-h-[340px] overflow-y-auto rounded-xl border border-neutral-700 bg-neutral-950/98 backdrop-blur-md shadow-2xl p-2.5 space-y-2"
          >
            {shapeCategories.map((cat) => {
              const items = SHAPE_TEMPLATES.filter((s) => s.category === cat);
              return (
                <div key={cat} className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400 px-1">
                    {cat}
                  </div>
                  <div className="grid grid-cols-6 gap-1">
                    {items.map((item) => {
                      const active = settings.shapeTemplate === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          title={item.label}
                          onClick={() => {
                            onChange({ ...settings, shapeTemplate: item.id });
                            setShapeMenuOpen(false);
                          }}
                          className={`h-9 rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
                            active
                              ? "bg-sky-500/20 border-sky-400"
                              : "bg-neutral-900/90 border-neutral-800 hover:border-neutral-600"
                          }`}
                        >
                          <ShapeMiniPreview
                            template={item.id}
                            mode="both"
                            primaryColor={active ? "#38bdf8" : "#94a3b8"}
                            secondaryColor={active ? "#f8fafc" : "#cbd5e1"}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Active Floating Move / Paste Transform or Selection Actions */}
      {(floating || selection) && (
        <div className="flex items-center gap-1.5 shrink-0">
          {floating ? (
            <>
              <span className="font-mono text-[10px] text-sky-300 bg-sky-500/15 border border-sky-400/35 px-1.5 py-0.5 rounded">
                {Math.round(floating.width)}×{Math.round(floating.height)} ·{" "}
                {Math.round((floating.rotationRad * 180) / Math.PI)}°
              </span>
              {onCommitFloating && (
                <button
                  type="button"
                  onClick={onCommitFloating}
                  title="Commit move & finish (Enter)"
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500 hover:bg-sky-400 text-neutral-950 font-semibold cursor-pointer"
                >
                  <Check className="w-3 h-3" />
                  <span>Done</span>
                </button>
              )}
              {onCancelFloating && (
                <button
                  type="button"
                  onClick={onCancelFloating}
                  title="Cancel floating move"
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Revert</span>
                </button>
              )}
            </>
          ) : (
            selection && (
              <span className="font-mono text-[10px] text-amber-300 bg-amber-500/10 border border-amber-500/30 px-1.5 py-0.5 rounded">
                Sel {selection.bounds.w}×{selection.bounds.h}
              </span>
            )
          )}
          {selection && !floating && (
            <>
              <button
                type="button"
                onClick={onCropToSelection}
                title="Crop all layers to selection (Ctrl+Shift+X)"
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 cursor-pointer"
              >
                <Crop className="w-3 h-3" />
                <span>Crop</span>
              </button>
              {onInvertSelection && (
                <button
                  type="button"
                  onClick={onInvertSelection}
                  title="Invert selection (Ctrl+I)"
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-200 cursor-pointer"
                >
                  <Contrast className="w-3 h-3" />
                  <span>Invert</span>
                </button>
              )}
            </>
          )}
          <button
            type="button"
            onClick={onDeleteSelectionPixels}
            title="Erase selected pixels (Delete)"
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/30 border border-rose-400/40 text-rose-200 cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
            <span>Clear</span>
          </button>
          <button
            type="button"
            onClick={onClearSelection}
            title="Finish & Deselect (Ctrl+D / Esc)"
            className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 cursor-pointer"
          >
            <X className="w-3 h-3" />
            <span>Deselect</span>
          </button>
        </div>
      )}
    </div>
  );
}
