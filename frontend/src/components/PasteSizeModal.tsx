import { ClipboardPaste, Maximize2, Minimize2, Move, X } from "lucide-react";
import type { PasteSizeMode } from "../editor/composite";

interface PasteSizeModalProps {
  open: boolean;
  imageWidth: number;
  imageHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  onSelect: (mode: PasteSizeMode) => void;
  onCancel: () => void;
}

export function PasteSizeModal({
  open,
  imageWidth,
  imageHeight,
  canvasWidth,
  canvasHeight,
  onSelect,
  onCancel,
}: PasteSizeModalProps) {
  if (!open) return null;

  const expandedW = Math.min(8192, Math.max(canvasWidth, imageWidth));
  const expandedH = Math.min(8192, Math.max(canvasHeight, imageHeight));
  const fitScale = Math.min(1, canvasWidth / Math.max(1, imageWidth), canvasHeight / Math.max(1, imageHeight));
  const fittedW = Math.max(1, Math.round(imageWidth * fitScale));
  const fittedH = Math.max(1, Math.round(imageHeight * fitScale));

  return (
    <div
      onClick={onCancel}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-neutral-900 border border-neutral-800 shadow-2xl overflow-hidden text-xs"
      >
        <div className="px-4 py-3 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-neutral-100">
            <ClipboardPaste className="w-4 h-4 text-sky-400" />
            <span>Pasted Image Larger Than Canvas</span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1 rounded hover:bg-neutral-800 text-neutral-400 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <p className="text-neutral-300 leading-relaxed">
            The clipboard image (
            <span className="font-mono font-medium text-neutral-100">
              {imageWidth} × {imageHeight} px
            </span>
            ) is larger than the current canvas (
            <span className="font-mono font-medium text-neutral-100">
              {canvasWidth} × {canvasHeight} px
            </span>
            ). How would you like to paste it?
          </p>

          <div className="space-y-2">
            <button
              type="button"
              autoFocus
              onClick={() => onSelect("expand")}
              className="w-full px-3.5 py-2.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-left flex items-center gap-3 cursor-pointer transition-colors"
            >
              <Maximize2 className="w-4 h-4 text-sky-400 shrink-0" />
              <div>
                <div className="font-semibold text-sky-200">Expand canvas</div>
                <div className="text-[11px] text-neutral-400">
                  Enlarge the canvas to{" "}
                  <span className="font-mono text-neutral-300">
                    {expandedW} × {expandedH} px
                  </span>{" "}
                  to fit the full pasted image.
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onSelect("keep")}
              className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-950/70 hover:bg-neutral-800/80 border border-neutral-800 text-left flex items-center gap-3 cursor-pointer transition-colors"
            >
              <Move className="w-4 h-4 text-emerald-400 shrink-0" />
              <div>
                <div className="font-semibold text-emerald-200">Keep canvas size</div>
                <div className="text-[11px] text-neutral-400">
                  Keep{" "}
                  <span className="font-mono text-neutral-300">
                    {canvasWidth} × {canvasHeight} px
                  </span>{" "}
                  and move the full-size pasted image inside the canvas window.
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onSelect("resize")}
              className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-950/70 hover:bg-neutral-800/80 border border-neutral-800 text-left flex items-center gap-3 cursor-pointer transition-colors"
            >
              <Minimize2 className="w-4 h-4 text-amber-400 shrink-0" />
              <div>
                <div className="font-semibold text-amber-200">Resize to canvas size</div>
                <div className="text-[11px] text-neutral-400">
                  Scale the pasted image down to{" "}
                  <span className="font-mono text-neutral-300">
                    {fittedW} × {fittedH} px
                  </span>{" "}
                  to fit within the canvas.
                </div>
              </div>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
