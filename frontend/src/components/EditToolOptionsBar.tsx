import { Check, Contrast, Crop, RotateCcw, Trash2, X } from "lucide-react";
import type { EditSelection, EditToolSettings, FloatingSelectionState } from "../editor/types";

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
};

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
  const showSize = t === "brush" || t === "pencil" || t === "eraser";
  const showHardness = t === "brush" || t === "eraser";
  const showOpacity = t === "brush" || t === "pencil" || t === "eraser" || t === "bucket";
  const showTolerance = t === "bucket" || t === "wand";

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
        {t === "move" && (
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
