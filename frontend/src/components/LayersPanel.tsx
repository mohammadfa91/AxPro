import {
  ArrowDown,
  ArrowUp,
  Combine,
  CopyPlus,
  Eye,
  EyeOff,
  Layers,
  Plus,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { EditBlendMode, EditLayer, EditSession } from "../editor/types";

const BLEND_MODES: { id: EditBlendMode; label: string }[] = [
  { id: "normal", label: "Normal" },
  { id: "multiply", label: "Multiply" },
  { id: "screen", label: "Screen" },
  { id: "overlay", label: "Overlay" },
  { id: "darken", label: "Darken" },
  { id: "lighten", label: "Lighten" },
];

function LayerThumb({ canvas, revision }: { canvas: HTMLCanvasElement; revision: number }) {
  const thumbRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const dst = thumbRef.current;
    if (!dst) return;
    const ctx = dst.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, dst.width, dst.height);
    const scale = Math.min(dst.width / Math.max(1, canvas.width), dst.height / Math.max(1, canvas.height));
    const dw = canvas.width * scale;
    const dh = canvas.height * scale;
    ctx.drawImage(canvas, (dst.width - dw) / 2, (dst.height - dh) / 2, dw, dh);
  }, [canvas, revision]);

  return (
    <canvas
      ref={thumbRef}
      width={28}
      height={28}
      className="w-7 h-7 rounded bg-checker-dark border border-neutral-800 shrink-0"
    />
  );
}

interface LayersPanelProps {
  session: EditSession | null;
  busy: boolean;
  onSelectLayer: (layerId: string) => void;
  onAddLayer: () => void;
  onDuplicateLayer: (layerId: string) => void;
  onDeleteLayer: (layerId: string) => void;
  onMoveLayer: (layerId: string, delta: -1 | 1) => void;
  onMergeDown: (layerId: string) => void;
  onFlatten: () => void;
  onUpdateLayer: (
    layerId: string,
    patch: Partial<Pick<EditLayer, "name" | "visible" | "opacity" | "blendMode">>,
    recordHistory?: boolean,
  ) => void;
}

export function LayersPanel({
  session,
  busy,
  onSelectLayer,
  onAddLayer,
  onDuplicateLayer,
  onDeleteLayer,
  onMoveLayer,
  onMergeDown,
  onFlatten,
  onUpdateLayer,
}: LayersPanelProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");

  if (!session) {
    return (
      <div className="p-3 rounded-xl border border-neutral-800 bg-neutral-950/60 text-xs text-neutral-400">
        Open an image in this pane to edit layers.
      </div>
    );
  }

  const activeLayer =
    session.layers.find((l) => l.id === session.activeLayerId) ?? session.layers[0];
  const activeIdx = session.layers.findIndex((l) => l.id === activeLayer?.id);
  // Display top-most layer first in the UI stack
  const displayLayers = [...session.layers].reverse();

  return (
    <div className="p-3 space-y-3 text-xs">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-sky-400" />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-300">
            Layers ({session.layers.length})
          </span>
        </div>
        <span className="font-mono text-[10px] text-neutral-500">
          {session.width}×{session.height}
        </span>
      </div>

      {/* Active Layer Blend Mode & Opacity */}
      {activeLayer && (
        <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-2.5 space-y-2">
          <div className="flex items-center gap-2">
            <select
              value={activeLayer.blendMode}
              disabled={busy}
              onChange={(e) =>
                onUpdateLayer(activeLayer.id, { blendMode: e.target.value as EditBlendMode }, true)
              }
              aria-label="Blend mode"
              className="flex-1 min-w-0 rounded-md bg-neutral-900 border border-neutral-800 px-2 py-1 text-[11px] text-neutral-200 focus:outline-none focus:border-sky-500"
            >
              {BLEND_MODES.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
            </select>
            <span className="font-mono text-[11px] text-sky-300 w-9 text-right shrink-0">
              {activeLayer.opacity}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={activeLayer.opacity}
            disabled={busy}
            onChange={(e) =>
              onUpdateLayer(activeLayer.id, { opacity: Number(e.target.value) }, false)
            }
            className="w-full accent-sky-400 cursor-pointer"
          />
        </div>
      )}

      {/* Layer Stack List */}
      <div className="space-y-1 max-h-64 overflow-y-auto pr-0.5">
        {displayLayers.map((layer) => {
          const isSelected = layer.id === activeLayer?.id;
          const isEditingName = renamingId === layer.id;
          return (
            <div
              key={layer.id}
              onClick={() => onSelectLayer(layer.id)}
              onDoubleClick={() => {
                setRenamingId(layer.id);
                setDraftName(layer.name);
              }}
              className={`flex items-center gap-2 px-2 py-1.5 rounded-lg border transition-colors cursor-pointer ${
                isSelected
                  ? "bg-sky-500/15 border-sky-500/60 text-neutral-100"
                  : "bg-neutral-950/60 border-neutral-800 text-neutral-300 hover:border-neutral-700"
              }`}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onUpdateLayer(layer.id, { visible: !layer.visible }, true);
                }}
                title={layer.visible ? "Hide layer" : "Show layer"}
                className="p-1 rounded text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800 cursor-pointer shrink-0"
              >
                {layer.visible ? (
                  <Eye className="w-3.5 h-3.5 text-sky-300" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5 opacity-50" />
                )}
              </button>

              <LayerThumb canvas={layer.canvas} revision={session.revision} />

              <div className="flex-1 min-w-0">
                {isEditingName ? (
                  <input
                    autoFocus
                    value={draftName}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setDraftName(e.target.value)}
                    onBlur={() => {
                      const clean = draftName.trim();
                      if (clean && clean !== layer.name) {
                        onUpdateLayer(layer.id, { name: clean }, true);
                      }
                      setRenamingId(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        const clean = draftName.trim();
                        if (clean && clean !== layer.name) {
                          onUpdateLayer(layer.id, { name: clean }, true);
                        }
                        setRenamingId(null);
                      } else if (e.key === "Escape") {
                        setRenamingId(null);
                      }
                    }}
                    className="w-full rounded bg-neutral-900 border border-sky-500 px-1.5 py-0.5 text-[11px] text-neutral-100 focus:outline-none"
                  />
                ) : (
                  <div className="flex items-center gap-1 min-w-0">
                    {layer.textMeta && (
                      <span
                        title="Editable Text Layer (select Text tool T and click text to edit)"
                        className="px-1 rounded bg-sky-500/20 border border-sky-400/40 text-[9px] font-bold text-sky-300 shrink-0"
                      >
                        T
                      </span>
                    )}
                    <span className="text-[11px] font-medium truncate" title="Double-click to rename">
                      {layer.name}
                    </span>
                  </div>
                )}
                <div className="text-[9px] text-neutral-500 font-mono">
                  {layer.blendMode} · {layer.opacity}%
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Layer Stack Action Bar */}
      <div className="grid grid-cols-6 gap-1">
        <button
          type="button"
          disabled={busy}
          onClick={onAddLayer}
          title="Add Empty Layer"
          className="py-1.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 flex items-center justify-center text-sky-300 cursor-pointer disabled:opacity-40"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={busy || !activeLayer}
          onClick={() => activeLayer && onDuplicateLayer(activeLayer.id)}
          title="Duplicate Layer"
          className="py-1.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 flex items-center justify-center text-neutral-300 cursor-pointer disabled:opacity-40"
        >
          <CopyPlus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={busy || !activeLayer || activeIdx >= session.layers.length - 1}
          onClick={() => activeLayer && onMoveLayer(activeLayer.id, 1)}
          title="Move Layer Up"
          className="py-1.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 flex items-center justify-center text-neutral-300 cursor-pointer disabled:opacity-40"
        >
          <ArrowUp className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={busy || !activeLayer || activeIdx <= 0}
          onClick={() => activeLayer && onMoveLayer(activeLayer.id, -1)}
          title="Move Layer Down"
          className="py-1.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 flex items-center justify-center text-neutral-300 cursor-pointer disabled:opacity-40"
        >
          <ArrowDown className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={busy || !activeLayer || activeIdx <= 0}
          onClick={() => activeLayer && onMergeDown(activeLayer.id)}
          title="Merge Down"
          className="py-1.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 flex items-center justify-center text-emerald-300 cursor-pointer disabled:opacity-40"
        >
          <Combine className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={busy || !activeLayer || session.layers.length <= 1}
          onClick={() => activeLayer && onDeleteLayer(activeLayer.id)}
          title="Delete Layer"
          className="py-1.5 rounded-md bg-neutral-900 hover:bg-rose-950/60 border border-neutral-800 flex items-center justify-center text-rose-300 cursor-pointer disabled:opacity-40"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {session.layers.length > 1 && (
        <button
          type="button"
          disabled={busy}
          onClick={onFlatten}
          className="w-full py-1.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-[11px] font-medium text-neutral-300 cursor-pointer disabled:opacity-40"
        >
          Flatten All Layers ({session.layers.length})
        </button>
      )}
    </div>
  );
}
