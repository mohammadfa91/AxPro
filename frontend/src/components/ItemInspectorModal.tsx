import { ChevronLeft, ChevronRight, Columns2, Download, Loader2, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type {
  AIModelInfo,
  AIStatusResponse,
  BackdropMode,
  EngineStatus,
  ExportFormatSpec,
  OverlayBox,
  SeparatedItemMeta,
} from "../api/axpro";
import { formatAIModelLabel, isTauriRuntime, pickSaveFile, requestAIAutoName, requestExportSave } from "../api/axpro";
import { GeminiKeyBox } from "./GeminiKeyBox";

interface ItemInspectorModalProps {
  open: boolean;
  items: SeparatedItemMeta[];
  overlays: OverlayBox[];
  activeIndex: number;
  previewDataUrl: string | null;
  sourceDir?: string;
  defaultFormat: string;
  defaultQuality: number;
  customNames: Record<string, string>;
  formats: ExportFormatSpec[];
  engine: EngineStatus;
  backdrop: BackdropMode;
  aiStatus?: AIStatusResponse | null;
  captionModels?: AIModelInfo[];
  captionModelId?: string;
  onChangeCaptionModel?: (modelId: string) => void;
  onAIStatusUpdated?: (next: AIStatusResponse) => void;
  onChangeIndex: (idx: number) => void;
  onRename: (itemId: string, newName: string) => void;
  onOpenInPane: (dataUrl: string, fileName: string, targetPane: "active" | "paneB") => void;
  onClose: () => void;
}

const BACKDROP_CLASS: Record<BackdropMode, string> = {
  "checker-dark": "bg-checker-dark",
  "checker-light": "bg-checker-light",
  "solid-black": "bg-black",
  "solid-white": "bg-white",
};

export function ItemInspectorModal({
  open,
  items,
  overlays,
  activeIndex,
  previewDataUrl,
  sourceDir,
  defaultFormat,
  defaultQuality,
  customNames,
  formats,
  engine,
  backdrop,
  aiStatus = null,
  captionModels = [],
  captionModelId = "florence-2-base",
  onChangeCaptionModel,
  onAIStatusUpdated,
  onChangeIndex,
  onRename,
  onOpenInPane,
  onClose,
}: ItemInspectorModalProps) {
  const [croppedDataUrl, setCroppedDataUrl] = useState<string | null>(null);
  const [cropDims, setCropDims] = useState<{ w: number; h: number } | null>(null);
  const [formatId, setFormatId] = useState(defaultFormat || "png");
  const [quality, setQuality] = useState(defaultQuality || 92);
  const [saving, setSaving] = useState(false);
  const [namingAI, setNamingAI] = useState(false);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const item = items[activeIndex] ?? null;
  const overlay = overlays[activeIndex] ?? null;

  const box = useMemo(() => {
    if (item) return item;
    if (overlay) {
      return {
        id: overlay.id,
        index: activeIndex + 1,
        row: 1,
        col: activeIndex + 1,
        x0: overlay.x0,
        y0: overlay.y0,
        x1: overlay.x1,
        y1: overlay.y1,
        default_name: overlay.id,
      };
    }
    return null;
  }, [item, overlay, activeIndex]);

  useEffect(() => {
    if (open) {
      setFormatId(defaultFormat || "png");
      setQuality(defaultQuality || 92);
      setSavedNote(null);
      setError(null);
    }
  }, [open, defaultFormat, defaultQuality]);

  // Slice individual RGBA item directly from the background-cleared sheet preview
  useEffect(() => {
    if (!open || !box || !previewDataUrl) {
      setCroppedDataUrl(null);
      setCropDims(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const x0 = Math.max(0, box.x0);
      const y0 = Math.max(0, box.y0);
      const w = Math.max(1, Math.min(img.naturalWidth - x0, box.x1 - x0));
      const h = Math.max(1, Math.min(img.naturalHeight - y0, box.y1 - y0));

      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, x0, y0, w, h, 0, 0, w, h);
      setCroppedDataUrl(canvas.toDataURL("image/png"));
      setCropDims({ w, h });
    };
    img.src = previewDataUrl;
    return () => {
      cancelled = true;
    };
  }, [open, box, previewDataUrl]);

  if (!open || !box) return null;

  const currentName = customNames[box.id] ?? box.default_name;
  const activeSpec = formats.find((f) => f.id === formatId) ?? formats[0] ?? null;

  const canSaveLocally = Boolean(croppedDataUrl && (engine.ready || isTauriRuntime()));

  const handleSaveSingle = async () => {
    if (!croppedDataUrl || !canSaveLocally) return;
    const ext = activeSpec?.default_ext ?? formatId;
    const chosen = await pickSaveFile({
      defaultDir: sourceDir,
      defaultName: `${currentName || box.default_name}.${ext}`,
      formatLabel: activeSpec?.label ?? ext.toUpperCase(),
      extensions: activeSpec?.extensions ?? [ext],
    });
    if (!chosen) return;
    setSaving(true);
    setError(null);
    setSavedNote(null);
    try {
      const res = await requestExportSave(engine, {
        image_b64: croppedDataUrl,
        output_path: chosen,
        format: formatId,
        quality,
        lossless: false,
        matte_color: "#ffffff",
        strip_metadata: false,
      });
      setSavedNote(`Saved ${res.saved_path.split(/[\\/]/).pop()}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-2xl border border-neutral-800 bg-neutral-900 shadow-2xl overflow-hidden flex flex-col"
      >
        {/* Header */}
        <div className="h-11 px-4 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 text-xs font-semibold">
              Item #{box.index}
            </span>
            <span className="text-xs text-neutral-400">
              Row {box.row}, Col {box.col}
              {cropDims ? ` · ${cropDims.w}×${cropDims.h}px` : ""}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => onChangeIndex(Math.max(0, activeIndex - 1))}
              disabled={activeIndex <= 0}
              title="Previous Item"
              className="p-1.5 rounded-md hover:bg-neutral-800 disabled:opacity-30 text-neutral-300 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-[11px] font-mono text-neutral-400 px-1">
              {activeIndex + 1}/{Math.max(items.length, overlays.length)}
            </span>
            <button
              onClick={() =>
                onChangeIndex(Math.min(Math.max(items.length, overlays.length) - 1, activeIndex + 1))
              }
              disabled={activeIndex >= Math.max(items.length, overlays.length) - 1}
              title="Next Item"
              className="p-1.5 rounded-md hover:bg-neutral-800 disabled:opacity-30 text-neutral-300 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              className="ml-2 p-1.5 rounded-md hover:bg-neutral-800 text-neutral-400 hover:text-neutral-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="grid grid-cols-1 md:grid-cols-2">
          {/* Left: Checkerboard Preview */}
          <div
            className={`h-72 md:h-80 p-6 flex items-center justify-center border-b md:border-b-0 md:border-r border-neutral-800 ${BACKDROP_CLASS[backdrop]}`}
          >
            {croppedDataUrl ? (
              <img
                src={croppedDataUrl}
                alt={currentName}
                className="max-w-full max-h-full object-contain drop-shadow-lg"
              />
            ) : (
              <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
            )}
          </div>

          {/* Right: Options (Name, Format, Quality, Actions) */}
          <div className="p-4 flex flex-col gap-3.5">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-400 mb-1">
                Item Name (used on Extract & Save)
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={currentName}
                  onChange={(e) => {
                    setSavedNote(null);
                    onRename(box.id, e.target.value);
                  }}
                  placeholder={box.default_name}
                  className="flex-1 min-w-0 rounded-lg bg-neutral-950 border border-neutral-700 px-2.5 py-1.5 text-xs text-neutral-100 focus:outline-none focus:border-sky-400"
                />
                <button
                  onClick={async () => {
                    if (!croppedDataUrl || !engine.ready) return;
                    setNamingAI(true);
                    setError(null);
                    try {
                      const res = await requestAIAutoName(engine, {
                        image_b64: croppedDataUrl,
                        model_id: captionModelId,
                        gemini_model: aiStatus?.gemini_model,
                      });
                      if (res.suggested_name) {
                        onRename(box.id, res.suggested_name);
                        setSavedNote(res.caption ? `Caption: "${res.caption}"` : null);
                      }
                    } catch (err) {
                      setError(err instanceof Error ? err.message : String(err));
                    } finally {
                      setNamingAI(false);
                    }
                  }}
                  disabled={!croppedDataUrl || !engine.ready || namingAI}
                  title="Generate smart filename using selected Caption Model"
                  className="px-2.5 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-indigo-200 text-xs flex items-center gap-1 cursor-pointer disabled:opacity-45 shrink-0"
                >
                  {namingAI ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  <span>AI</span>
                </button>
              </div>
              {captionModels.length > 0 && onChangeCaptionModel && (
                <div className="mt-1.5 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] text-neutral-500 shrink-0">Caption Model:</span>
                    <select
                      value={captionModelId}
                      onChange={(e) => onChangeCaptionModel(e.target.value)}
                      className="flex-1 min-w-0 rounded-md bg-neutral-950 border border-neutral-800 px-2 py-1 text-[11px] text-neutral-200 focus:outline-none focus:border-sky-400"
                    >
                      {captionModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {formatAIModelLabel(m, aiStatus)}
                        </option>
                      ))}
                    </select>
                  </div>
                  {captionModelId === "gemini-flash-latest" && aiStatus && onAIStatusUpdated && (
                    <GeminiKeyBox
                      engine={engine}
                      aiStatus={aiStatus}
                      onUpdated={onAIStatusUpdated}
                      compact
                    />
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-neutral-400 mb-1">Format</label>
                <select
                  value={formatId}
                  onChange={(e) => setFormatId(e.target.value)}
                  className="w-full rounded-lg bg-neutral-950 border border-neutral-800 px-2 py-1.5 text-xs text-neutral-200 focus:outline-none focus:border-sky-400"
                >
                  {(formats.length > 0
                    ? formats
                    : [
                        { id: "png", label: "PNG" },
                        { id: "webp", label: "WebP" },
                        { id: "avif", label: "AVIF" },
                        { id: "jpg", label: "JPEG" },
                      ]
                  ).map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.id.toUpperCase()}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="flex justify-between text-[11px] text-neutral-400 mb-1">
                  <span>Quality</span>
                  <span className="font-mono text-sky-300">{quality}%</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={100}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  disabled={activeSpec ? !activeSpec.supports_quality : false}
                  className="w-full accent-sky-400 mt-1 cursor-pointer disabled:opacity-35"
                />
              </div>
            </div>

            {savedNote && (
              <div className="px-2.5 py-1.5 rounded-md bg-emerald-950/70 border border-emerald-800 text-[11px] text-emerald-300">
                {savedNote}
              </div>
            )}
            {error && (
              <div className="px-2.5 py-1.5 rounded-md bg-rose-950/70 border border-rose-800 text-[11px] text-rose-200">
                {error}
              </div>
            )}

            <div className="mt-auto space-y-2 pt-2">
              <button
                onClick={() => void handleSaveSingle()}
                disabled={!canSaveLocally || saving}
                className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-45 text-neutral-950 text-xs font-semibold cursor-pointer"
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Save This Item As...</span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    if (croppedDataUrl) {
                      onOpenInPane(croppedDataUrl, `${currentName || box.default_name}.png`, "active");
                      onClose();
                    }
                  }}
                  disabled={!croppedDataUrl}
                  className="py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40 text-[11px] font-medium text-neutral-200 cursor-pointer"
                >
                  Edit in Active Pane
                </button>
                <button
                  onClick={() => {
                    if (croppedDataUrl) {
                      onOpenInPane(croppedDataUrl, `${currentName || box.default_name}.png`, "paneB");
                      onClose();
                    }
                  }}
                  disabled={!croppedDataUrl}
                  className="flex items-center justify-center gap-1 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 disabled:opacity-40 text-[11px] font-medium text-indigo-200 cursor-pointer"
                >
                  <Columns2 className="w-3 h-3" />
                  <span>Open in Pane B</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
