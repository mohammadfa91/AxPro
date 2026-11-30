import { useEffect, useState } from "react";
import { Image as ImageIcon, Maximize, MousePointer2, Pipette } from "lucide-react";
import type { EditLiveTelemetry, EditSession, EditToolSettings } from "../editor/types";

interface EditStatusBarProps {
  paneLabel: string;
  paneIndex: number;
  session: EditSession | null;
  zoom: number;
  toolSettings: EditToolSettings;
  subscribeTelemetry: (fn: (t: EditLiveTelemetry | null) => void) => () => void;
}

export function EditStatusBar({
  paneLabel,
  paneIndex,
  session,
  zoom,
  toolSettings,
  subscribeTelemetry,
}: EditStatusBarProps) {
  const [telemetry, setTelemetry] = useState<EditLiveTelemetry | null>(null);

  useEffect(() => {
    return subscribeTelemetry((next) => {
      if (!next || next.paneIndex === paneIndex) {
        setTelemetry(next);
      }
    });
  }, [paneIndex, subscribeTelemetry]);

  const activeSelection = telemetry?.liveSelection ?? session?.selection?.bounds ?? null;
  const activeTransform =
    telemetry?.liveTransform ??
    (session?.floating
      ? {
          x: Math.round(session.floating.centerX - session.floating.width / 2),
          y: Math.round(session.floating.centerY - session.floating.height / 2),
          w: Math.round(session.floating.width),
          h: Math.round(session.floating.height),
          angleDeg: Math.round((session.floating.rotationRad * 180) / Math.PI),
        }
      : null);

  const hoverColor = telemetry?.hoverColor ?? null;

  return (
    <div className="h-6 shrink-0 border-t border-neutral-800 bg-neutral-950/95 px-3 flex items-center justify-between gap-4 text-[11px] text-neutral-300 select-none overflow-x-auto">
      <div className="flex items-center gap-4 shrink-0">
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
