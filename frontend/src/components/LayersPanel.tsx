import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Combine,
  CopyPlus,
  Eye,
  EyeOff,
  Layers,
  Plus,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  addBlankLayer,
  commitFloatingSelection,
  deleteLayer,
  duplicateLayer,
  flattenAllLayers,
  mergeLayerDown,
  moveLayerOrder,
  updateLayerProps,
} from "../editor/composite";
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
    const scale = Math.min(
      dst.width / Math.max(1, canvas.width),
      dst.height / Math.max(1, canvas.height),
    );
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
  onUpdateSession?: (next: EditSession) => void;
}

export function LayersPanel({ session, busy, onUpdateSession }: LayersPanelProps) {
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");

  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!session && open) setOpen(false);
  }, [session, open]);

  // Close layers popover on outside click or Escape (unless renaming inline)
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (popoverRef.current?.contains(target) || btnRef.current?.contains(target)) {
        return;
      }
      setRenamingId(null);
      setOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && !renamingId) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, renamingId]);

  const togglePopover = () => {
    if (!session) return;
    if (open) {
      setOpen(false);
      return;
    }
    if (btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      const width = 296;
      setMenuPos({
        left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
        top: rect.bottom + 6,
      });
    }
    setOpen(true);
  };

  const runLayerOp = (op: (s: EditSession) => EditSession) => {
    if (!session || !onUpdateSession) return;
    const settled = session.floating ? commitFloatingSelection(session, false) : session;
    onUpdateSession(op(settled));
  };

  const updateLayer = (
    layerId: string,
    patch: Partial<Pick<EditLayer, "name" | "visible" | "opacity" | "blendMode">>,
    recordHistory?: boolean,
  ) => {
    if (!session || !onUpdateSession) return;
    onUpdateSession(updateLayerProps(session, layerId, patch, recordHistory));
  };

  const activeLayer =
    session?.layers.find((l) => l.id === session.activeLayerId) ?? session?.layers[0] ?? null;
  const activeIdx = session ? session.layers.findIndex((l) => l.id === activeLayer?.id) : -1;
  const displayLayers = session ? [...session.layers].reverse() : [];

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        disabled={!session || busy}
        onClick={togglePopover}
        title={session ? `Manage Layers (${session.layers.length})` : "Layers"}
        className={`flex items-center gap-1 px-2 py-0.5 rounded border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
          open
            ? "bg-sky-500/20 border-sky-400/50 text-sky-200 font-medium"
            : "bg-neutral-900 border-neutral-800 text-neutral-300 hover:bg-neutral-800 hover:border-neutral-700"
        }`}
      >
        <Layers className="w-3 h-3 text-sky-400" />
        <span>Layers{session ? ` (${session.layers.length})` : ""}</span>
        <ChevronDown className="w-3 h-3 text-neutral-400" />
      </button>

      {session && open && menuPos && (
        <div
          ref={popoverRef}
          style={{ left: `${menuPos.left}px`, top: `${menuPos.top}px` }}
          className="fixed z-50 w-[296px] max-h-[80vh] overflow-y-auto rounded-xl border border-neutral-700 bg-neutral-950/98 backdrop-blur-md shadow-2xl p-3 space-y-2.5 text-xs"
        >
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
                    updateLayer(activeLayer.id, { blendMode: e.target.value as EditBlendMode }, true)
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
                  updateLayer(activeLayer.id, { opacity: Number(e.target.value) }, false)
                }
                className="w-full accent-sky-400 cursor-pointer"
              />
            </div>
          )}

          {/* Layer Stack List */}
          <div className="space-y-1 max-h-60 overflow-y-auto pr-0.5">
            {displayLayers.map((layer) => {
              const isSelected = layer.id === activeLayer?.id;
              const isEditingName = renamingId === layer.id;
              return (
                <div
                  key={layer.id}
                  onClick={() => runLayerOp((s) => ({ ...s, activeLayerId: layer.id }))}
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
                      updateLayer(layer.id, { visible: !layer.visible }, true);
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
                            updateLayer(layer.id, { name: clean }, true);
                          }
                          setRenamingId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            const clean = draftName.trim();
                            if (clean && clean !== layer.name) {
                              updateLayer(layer.id, { name: clean }, true);
                            }
                            setRenamingId(null);
                          } else if (e.key === "Escape") {
                            setRenamingId(null);
                          }
                        }}
                        className="w-full rounded bg-neutral-900 border border-sky-500 px-1.5 py-0.5 text-[11px] text-neutral-100 focus:outline-none"
                      />
                    ) : (
                      <div className="text-[11px] font-medium truncate" title="Double-click to rename">
                        {layer.name}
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
              onClick={() => runLayerOp((s) => addBlankLayer(s))}
              title="Add Empty Layer"
              className="py-1.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 flex items-center justify-center text-sky-300 cursor-pointer disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={busy || !activeLayer}
              onClick={() => activeLayer && runLayerOp((s) => duplicateLayer(s, activeLayer.id))}
              title="Duplicate Layer"
              className="py-1.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 flex items-center justify-center text-neutral-300 cursor-pointer disabled:opacity-40"
            >
              <CopyPlus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={busy || !activeLayer || activeIdx >= session.layers.length - 1}
              onClick={() => activeLayer && runLayerOp((s) => moveLayerOrder(s, activeLayer.id, 1))}
              title="Move Layer Up"
              className="py-1.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 flex items-center justify-center text-neutral-300 cursor-pointer disabled:opacity-40"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={busy || !activeLayer || activeIdx <= 0}
              onClick={() => activeLayer && runLayerOp((s) => moveLayerOrder(s, activeLayer.id, -1))}
              title="Move Layer Down"
              className="py-1.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 flex items-center justify-center text-neutral-300 cursor-pointer disabled:opacity-40"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={busy || !activeLayer || activeIdx <= 0}
              onClick={() => activeLayer && runLayerOp((s) => mergeLayerDown(s, activeLayer.id))}
              title="Merge Down"
              className="py-1.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 flex items-center justify-center text-emerald-300 cursor-pointer disabled:opacity-40"
            >
              <Combine className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={busy || !activeLayer || session.layers.length <= 1}
              onClick={() => activeLayer && runLayerOp((s) => deleteLayer(s, activeLayer.id))}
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
              onClick={() => runLayerOp((s) => flattenAllLayers(s))}
              className="w-full py-1.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-[11px] font-medium text-neutral-300 cursor-pointer disabled:opacity-40"
            >
              Flatten All Layers ({session.layers.length})
            </button>
          )}
        </div>
      )}
    </>
  );
}
