import { useEffect, useState } from "react";
import {
  Check,
  Contrast,
  Crop,
  Image as ImageIcon,
  Maximize,
  MousePointer2,
  Pipette,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import type {
  EditLiveTelemetry,
  EditSession,
  EditToolSettings,
  FloatingSelectionState,
} from "../editor/types";

interface EditStatusBarProps {
  paneLabel: string;
  paneIndex: number;
  session: EditSession | null;
  floating?: FloatingSelectionState | null;
  zoom: number;
  toolSettings: EditToolSettings;
  subscribeTelemetry: (fn: (t: EditLiveTelemetry | null) => void) => () => void;
  onClearSelection?: () => void;
  onDeleteSelectionPixels?: () => void;
  onCropToSelection?: () => void;
  onInvertSelection?: () => void;
  onCommitFloating?: () => void;
  onCancelFloating?: () => void;
}

export function EditStatusBar({
  paneLabel,
  paneIndex,
  session,
  floating: floatingProp,
  zoom,
  toolSettings,
  subscribeTelemetry,
  onClearSelection,
  onDeleteSelectionPixels,
  onCropToSelection,
  onInvertSelection,
  onCommitFloating,
  onCancelFloating,
}: EditStatusBarProps) {
  const [telemetry, setTelemetry] = useState<EditLiveTelemetry | null>(null);

  useEffect(() => {
    return subscribeTelemetry((next) => {
      if (!next || next.paneIndex === paneIndex) {
        setTelemetry(next);
      }
    });
  }, [paneIndex, subscribeTelemetry]);

  useEffect(() => {
    setTelemetry((prev) =>
      prev && (prev.liveSelection !== null || prev.liveTransform !== null)
        ? { ...prev, liveSelection: null, liveTransform: null }
        : prev,
    );
  }, [session?.revision]);

  const selection = session?.selection ?? null;
  const floating = floatingProp ?? session?.floating ?? null;
  const activeSelection = telemetry?.liveSelection ?? selection?.bounds ?? null;
  const activeTransform =
    telemetry?.liveTransform ??
    (floating
      ? {
          x: Math.round(floating.centerX - floating.width / 2),
          y: Math.round(floating.centerY - floating.height / 2),
          w: Math.round(floating.width),
          h: Math.round(floating.height),
          angleDeg: Math.round((floating.rotationRad * 180) / Math.PI),
        }
      : null);

  const hoverColor = telemetry?.hoverColor ?? null;

  return (
    <div className="h-8 shrink-0 border-t border-neutral-800 bg-neutral-950/95 px-3 flex items-center justify-between gap-4 text-[11px] text-neutral-300 select-none overflow-x-auto">
      <div className="flex items-center gap-3 shrink-0">
        {/* Active Pane & Photo Dimensions */}
        <div className="flex items-center gap-1.5">
          <ImageIcon className="w-3 h-3 text-sky-400" />
          <span className="text-neutral-400">Pane {paneLabel}:</span>
          <span className="font-mono text-neutral-100 font-medium">
            {session ? `${session.width} × ${session.height} px` : "—"}
          </span>
          <span className="font-mono text-neutral-500 ml-1">{Math.round(zoom * 100)}%</span>
        </div>

        {/* Live Selection / Floating Transform Readout */}
        {(activeTransform || activeSelection) && (
          <div className="flex items-center gap-1.5 pl-3 border-l border-neutral-800">
            <Maximize className="w-3 h-3 text-amber-400" />
            {activeTransform ? (
              <span className="font-mono text-sky-300">
                {activeTransform.w} × {activeTransform.h} @ ({activeTransform.x}, {activeTransform.y}) ·{" "}
                {activeTransform.angleDeg}°
              </span>
            ) : activeSelection ? (
              <span className="font-mono text-amber-300">
                Sel: {activeSelection.w} × {activeSelection.h} @ ({activeSelection.x},{" "}
                {activeSelection.y})
              </span>
            ) : null}
          </div>
        )}

        {/* Active Floating Move / Paste Transform or Selection Actions */}
        {(floating || selection) && (
          <div className="flex items-center gap-1.5 pl-3 border-l border-neutral-800">
            {floating && (
              <>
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
            )}
            {selection && !floating && (
              <>
                {onCropToSelection && (
                  <button
                    type="button"
                    onClick={onCropToSelection}
                    title="Crop all layers to selection (Ctrl+Shift+X)"
                    className="flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 cursor-pointer"
                  >
                    <Crop className="w-3 h-3" />
                    <span>Crop</span>
                  </button>
                )}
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
            {onDeleteSelectionPixels && (
              <button
                type="button"
                onClick={onDeleteSelectionPixels}
                title="Erase selected pixels (Delete)"
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/30 border border-rose-400/40 text-rose-200 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear</span>
              </button>
            )}
            {onClearSelection && (
              <button
                type="button"
                onClick={onClearSelection}
                title="Finish & Deselect (Ctrl+D / Esc)"
                className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 cursor-pointer"
              >
                <X className="w-3 h-3" />
                <span>Deselect</span>
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center gap-4 shrink-0">
        {/* Live Eyedropper / Pixel Color Preview or Active Color */}
        <div className="flex items-center gap-1.5 pl-3 border-l border-neutral-800">
          <Pipette className="w-3 h-3 text-emerald-400" />
          {hoverColor ? (
            <>
              <span
                className="w-3.5 h-3.5 rounded-xs border border-neutral-500 shrink-0"
                style={{ backgroundColor: hoverColor.hex }}
              />
              <span className="font-mono text-emerald-300 font-medium">
                {hoverColor.hex.toUpperCase()}
              </span>
              <span className="font-mono text-neutral-400 text-[10px]">
                rgba({hoverColor.r}, {hoverColor.g}, {hoverColor.b}, {hoverColor.a})
              </span>
            </>
          ) : (
            <>
              <span
                className="w-3 h-3 rounded-xs border border-neutral-600 shrink-0"
                style={{ backgroundColor: toolSettings.primaryColor }}
              />
              <span className="font-mono text-neutral-400 text-[10px]">
                {toolSettings.primaryColor.toUpperCase()}
              </span>
            </>
          )}
        </div>

        {/* Live Cursor Coordinates */}
        <div className="flex items-center gap-1 pl-3 border-l border-neutral-800 font-mono text-neutral-400 min-w-[96px]">
          <MousePointer2 className="w-3 h-3 text-neutral-500" />
          <span>
            {telemetry?.cursorX != null && telemetry?.cursorY != null
              ? `${Math.floor(telemetry.cursorX)}, ${Math.floor(telemetry.cursorY)}`
              : "—, —"}
          </span>
        </div>
      </div>
    </div>
  );
}
