import { AlignCenter, AlignLeft, AlignRight, Bold, ChevronDown, Italic } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { drawStyledShape, SHAPE_TEMPLATES } from "../editor/shapes";
import { TEXT_FONT_FAMILIES } from "../editor/textLayer";
import type {
  EditSession,
  EditToolSettings,
  FloatingSelectionState,
  ShapeDrawMode,
  ShapeTemplateId,
  TextAlignMode,
} from "../editor/types";
import { AdjustmentsPanel } from "./AdjustmentsPanel";
import { LayersPanel } from "./LayersPanel";

interface EditToolOptionsBarProps {
  settings: EditToolSettings;
  session: EditSession | null;
  busy?: boolean;
  floating?: FloatingSelectionState | null;
  spacePanning: boolean;
  onChange: (next: EditToolSettings) => void;
  onUpdateSession?: (next: EditSession) => void;
}

const TOOL_NAMES: Record<EditToolSettings["tool"], string> = {
  hand: "Pan / View",
  move: "Move Pixels",
  select_rect: "Rect Select",
  select_ellipse: "Ellipse Select",
  select_lasso: "Lasso Select",
  select_bspline: "B-Spline Select",
  wand: "Magic Wand",
  brush: "Brush",
  pencil: "Pixel Pencil",
  eraser: "Eraser",
  bucket: "Paint Bucket",
  eyedropper: "Eyedropper",
  line: "Straight Line",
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
  session,
  busy = false,
  floating = null,
  spacePanning,
  onChange,
  onUpdateSession,
}: EditToolOptionsBarProps) {
  const t = settings.tool;
  const showLineControls = t === "line" || (t === "move" && Boolean(floating?.lineMeta));
  const showShapeControls = t === "shape" || (t === "move" && Boolean(floating?.shapeMeta));
  const showTextControls = t === "text" || (t === "move" && Boolean(floating?.textMeta));
  const showSize = t === "brush" || t === "pencil" || t === "eraser";
  const showHardness = t === "brush" || t === "eraser";
  const showOpacity =
    t === "brush" ||
    t === "pencil" ||
    t === "eraser" ||
    t === "bucket" ||
    showLineControls ||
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

        {(t === "select_lasso" || t === "select_bspline") && (
          <>
            <label className="flex items-center gap-1.5 text-neutral-300">
              <span className="text-neutral-400">Feather</span>
              <input
                type="range"
                min={0}
                max={25}
                value={settings.selectionFeather}
                onChange={(e) =>
                  onChange({ ...settings, selectionFeather: Number(e.target.value) })
                }
                className="w-16 accent-sky-400 cursor-pointer"
              />
              <span className="font-mono text-sky-300 w-7">{settings.selectionFeather}px</span>
            </label>
            <label className="flex items-center gap-1 text-neutral-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.antialiased}
                onChange={(e) => onChange({ ...settings, antialiased: e.target.checked })}
                className="accent-sky-400"
              />
              <span>Smooth Edge</span>
            </label>
          </>
        )}

        {t === "select_bspline" ? (
          <span className="text-neutral-500">
            Click = Add · Shift+Click / R-Click Node = Corner · Drag Node = Adjust · Dbl-Click /
            Enter = Select · Ctrl = Add · Alt = Sub
          </span>
        ) : (
          (t === "select_rect" || t === "select_ellipse" || t === "select_lasso" || t === "wand") && (
            <span className="text-neutral-500">
              Ctrl = Add · Alt = Subtract
              {t === "select_rect" || t === "select_ellipse" ? " · Shift = 1:1 Square/Circle" : ""}
            </span>
          )
        )}
        {t === "hand" && (
          <span className="text-neutral-500">
            Drag to pan · Wheel to zoom · Hold Alt in paint tools to pick color
          </span>
        )}
        {t === "move" && !showShapeControls && !showTextControls && !showLineControls && (
          <span className="text-neutral-400">
            Drag inside to move · Edge/corner handles resize · Dbl-Click = Pivot · Drag outside to rotate
          </span>
        )}
        {showLineControls && (
          <div className="flex items-center gap-2.5">
            <label className="flex items-center gap-1.5 text-neutral-300">
              <span className="text-neutral-400">Width</span>
              <input
                type="range"
                min={1}
                max={64}
                value={settings.lineWidth}
                onChange={(e) => onChange({ ...settings, lineWidth: Number(e.target.value) })}
                className="w-20 accent-sky-400 cursor-pointer"
              />
              <span className="font-mono text-sky-300 w-7">{settings.lineWidth}px</span>
            </label>
            <span className="text-neutral-500 hidden xl:inline">
              Drag to draw · Drag Start/End handles to adjust · Shift = Snap 15° · Enter / Click outside = Done
            </span>
          </div>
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

      <div className="flex items-center gap-1.5 shrink-0 pl-2 border-l border-neutral-800">
        <AdjustmentsPanel session={session} busy={busy} onUpdateSession={onUpdateSession} />
        <LayersPanel session={session} busy={busy} onUpdateSession={onUpdateSession} />
      </div>
    </div>
  );
}
