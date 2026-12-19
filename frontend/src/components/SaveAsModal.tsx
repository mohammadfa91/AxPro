import { AlertTriangle, Check, Download, Loader2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type {
  BackdropMode,
  EngineStatus,
  ExportFormatSpec,
  ExportPreviewResult,
  ImageEntry,
  ImageInfo,
} from "../api/axpro";
import {
  entryToImageB64IfNeeded,
  fileExists,
  fileStemOf,
  formatBytes,
  isTauriRuntime,
  parentDirOf,
  pickSaveFile,
  requestExportPreview,
  requestExportSave,
} from "../api/axpro";
import type { ViewportTransform } from "./ViewerPane";
import { ViewerPane } from "./ViewerPane";

interface SaveAsModalProps {
  open: boolean;
  entry: ImageEntry | null;
  imageInfo: ImageInfo | null;
  formats: ExportFormatSpec[];
  engine: EngineStatus;
  backdrop: BackdropMode;
  suggestSameFormat?: boolean;
  hasFreeSplitPane?: boolean;
  onClose: () => void;
  onSaved: (savedPath: string, openInComparePane: boolean) => void;
}

const MATTE_PRESETS = ["#ffffff", "#000000", "#808080", "#f4f4f5"];

export function SaveAsModal({
  open,
  entry,
  imageInfo,
  formats,
  engine,
  backdrop,
  suggestSameFormat = false,
  hasFreeSplitPane = true,
  onClose,
  onSaved,
}: SaveAsModalProps) {
  const [formatId, setFormatId] = useState("webp");
  const [quality, setQuality] = useState(88);
  const [lossless, setLossless] = useState(false);
  const [matteColor, setMatteColor] = useState("#ffffff");
  const [stripMetadata, setStripMetadata] = useState(false);
  const [resizeMode, setResizeMode] = useState("none");
  const [resizeValue, setResizeValue] = useState(1024);
  const [openComparePane, setOpenComparePane] = useState(false);

  const [preview, setPreview] = useState<ExportPreviewResult | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingOverwritePath, setPendingOverwritePath] = useState<string | null>(null);

  const [transform, setTransform] = useState<ViewportTransform>({
    zoom: 1,
    panX: 0,
    panY: 0,
    fitMode: true,
  });

  // Reset default format when modal opens
  useEffect(() => {
    if (!open || !entry) return;
    setError(null);
    setPendingOverwritePath(null);
    setResizeMode("none");
    setOpenComparePane(false);
    setTransform({ zoom: 1, panX: 0, panY: 0, fitMode: true });

    if (suggestSameFormat) {
      const ext = entry.ext.toLowerCase();
      const matched = formats.find((f) => f.extensions.includes(ext));
      if (matched) {
        setFormatId(matched.id);
        return;
      }
    }
    if (formats.length > 0 && !formats.some((f) => f.id === formatId)) {
      setFormatId(formats[0].id);
    }
  }, [open, entry, formats, suggestSameFormat]);

  const activeSpec = useMemo(
    () => formats.find((f) => f.id === formatId) ?? null,
    [formats, formatId],
  );

  const canExportLocally = engine.ready || isTauriRuntime();

  // Debounced live export preview (re-decoded output + byte size)
  useEffect(() => {
    if (!open || !entry || !canExportLocally) return;
    let cancelled = false;
    setLoadingPreview(true);
    setError(null);

    const timer = setTimeout(async () => {
      try {
        const source = await entryToImageB64IfNeeded(entry, engine);
        const res = await requestExportPreview(engine, {
          ...source,
          format: formatId,
          quality,
          lossless,
          matte_color: matteColor,
          strip_metadata: stripMetadata,
          resize_mode: resizeMode,
          resize_value: resizeValue,
          preview_max_dim: 1600,
        });
        if (!cancelled) {
          setPreview(res);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) setLoadingPreview(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, entry, engine, formatId, quality, lossless, matteColor, stripMetadata, resizeMode, resizeValue]);

  if (!open || !entry) return null;

  const hasAlpha = imageInfo?.has_alpha ?? false;
  const needsMatte = Boolean(hasAlpha && activeSpec && !activeSpec.supports_alpha);
  const origBytes = preview?.original_size_bytes ?? entry.size_bytes;
  const deltaPct =
    preview && origBytes > 0
      ? Math.round(((preview.size_bytes - origBytes) / origBytes) * 100)
      : null;

  const executeSave = async (targetPath: string) => {
    setSaving(true);
    setError(null);
    try {
      const source = await entryToImageB64IfNeeded(entry, engine);
      const saved = await requestExportSave(engine, {
        ...source,
        output_path: targetPath,
        format: formatId,
        quality,
        lossless,
        matte_color: matteColor,
        strip_metadata: stripMetadata,
        resize_mode: resizeMode,
        resize_value: resizeValue,
      });
      setPendingOverwritePath(null);
      onSaved(saved.saved_path, openComparePane);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleChooseAndSave = async () => {
    if (!activeSpec) return;
    const diskSourcePath = entry.originPath ?? (entry.objectUrl ? undefined : entry.path);
    const stem = fileStemOf(entry.name);
    const defaultName = `${stem}.${activeSpec.default_ext}`;
    const chosen = await pickSaveFile({
      defaultDir: diskSourcePath ? parentDirOf(diskSourcePath) : undefined,
      defaultName,
      formatLabel: activeSpec.label,
      extensions: activeSpec.extensions,
    });
    if (!chosen) return;

    // Extra safeguard when saving over the currently open file
    const isSameAsSource = Boolean(
      diskSourcePath && chosen.toLowerCase() === diskSourcePath.toLowerCase(),
    );
    if (isSameAsSource && (await fileExists(chosen))) {
      setPendingOverwritePath(chosen);
      return;
    }

    await executeSave(chosen);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-[94vw] max-w-5xl h-[86vh] max-h-[760px] rounded-2xl border border-neutral-800 bg-neutral-900 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="h-12 shrink-0 px-4 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2 className="text-sm font-semibold text-neutral-100">Save As & Convert Format</h2>
            <span className="text-xs text-neutral-400 truncate max-w-[280px]">{entry.name}</span>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Curtain Preview + Settings */}
        <div className="flex-1 min-h-0 min-w-0 flex flex-col md:flex-row overflow-hidden">
          {/* Left: Interactive Before/After Curtain Preview */}
          <div className="flex-1 min-w-0 min-h-[240px] relative overflow-hidden border-b md:border-b-0 md:border-r border-neutral-800">
            <ViewerPane
              entry={entry}
              compareSrcOverride={preview?.preview_data_url ?? null}
              beforeLabel="Original"
              afterLabel={activeSpec ? `${activeSpec.label} Preview` : "Preview"}
              engine={engine}
              backdrop={backdrop}
              transform={transform}
              onTransformChange={(next) => setTransform(next)}
            />
            {loadingPreview && (
              <div className="absolute top-3 left-3 z-30 flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-neutral-950/85 border border-neutral-800 text-[11px] text-neutral-300">
                <Loader2 className="w-3 h-3 animate-spin text-sky-400" />
                Encoding preview...
              </div>
            )}
          </div>

          {/* Right: Format & Export Options */}
          <div className="w-full md:w-80 shrink-0 min-h-0 max-h-full p-4 overflow-y-auto flex flex-col gap-4">
            {!canExportLocally && (
              <div className="p-2.5 rounded-lg bg-amber-950/60 border border-amber-800 text-xs text-amber-200">
                Waiting for desktop/Python runtime...
              </div>
            )}

            {/* Format Grid */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-400 mb-2">
                Target Format
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {formats.map((fmt) => {
                  const selected = fmt.id === formatId;
                  return (
                    <button
                      key={fmt.id}
                      onClick={() => setFormatId(fmt.id)}
                      className={`px-2 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                        selected
                          ? "bg-sky-500/20 border-sky-400 text-sky-200"
                          : "bg-neutral-950/60 border-neutral-800 text-neutral-300 hover:border-neutral-700"
                      }`}
                    >
                      {fmt.id.toUpperCase()}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Quality & Lossless */}
            {activeSpec?.supports_lossless && (
              <label className="flex items-center justify-between text-xs text-neutral-200 cursor-pointer">
                <span>Lossless Compression</span>
                <input
                  type="checkbox"
                  checked={lossless}
                  onChange={(e) => setLossless(e.target.checked)}
                  className="accent-sky-400 w-4 h-4 cursor-pointer"
                />
              </label>
            )}

            {activeSpec?.supports_quality && !lossless && (
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-neutral-300">Quality</span>
                  <span className="font-mono text-sky-300">{quality}%</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={100}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="w-full accent-sky-400 cursor-pointer"
                />
              </div>
            )}

            {/* Alpha -> Opaque Matte Color */}
            {needsMatte && (
              <div className="p-3 rounded-xl bg-amber-950/30 border border-amber-800/60 space-y-2">
                <div className="flex items-start gap-2 text-[11px] text-amber-200">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
                  <span>
                    {activeSpec?.label} has no alpha channel. Transparent pixels will be composited onto:
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {MATTE_PRESETS.map((hex) => (
                    <button
                      key={hex}
                      onClick={() => setMatteColor(hex)}
                      style={{ backgroundColor: hex }}
                      title={hex}
                      className={`w-6 h-6 rounded-md border cursor-pointer ${
                        matteColor.toLowerCase() === hex
                          ? "border-sky-400 ring-2 ring-sky-400/40"
                          : "border-neutral-700"
                      }`}
                    />
                  ))}
                  <input
                    type="color"
                    value={matteColor}
                    onChange={(e) => setMatteColor(e.target.value)}
                    className="w-7 h-6 rounded bg-transparent border-0 cursor-pointer"
                  />
                </div>
              </div>
            )}

            {/* Resize on Export */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-neutral-400 mb-1">Resize</label>
                <select
                  value={resizeMode}
                  onChange={(e) => {
                    const next = e.target.value;
                    setResizeMode(next);
                    if (next === "scale_pct") setResizeValue(50);
                    else if (resizeValue <= 100 && next !== "none") setResizeValue(1024);
                  }}
                  className="w-full rounded-md bg-neutral-950 border border-neutral-800 px-2 py-1.5 text-xs text-neutral-200 focus:outline-none focus:border-sky-500"
                >
                  <option value="none">Original Size</option>
                  <option value="max_dim">Fit Max Side (px)</option>
                  <option value="width">Exact Width (px)</option>
                  <option value="height">Exact Height (px)</option>
                  <option value="scale_pct">Scale (%)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-neutral-400 mb-1">
                  {resizeMode === "scale_pct" ? "Scale %" : "Pixels"}
                </label>
                <input
                  type="number"
                  min={1}
                  max={16384}
                  disabled={resizeMode === "none"}
                  value={resizeValue}
                  onChange={(e) => setResizeValue(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full rounded-md bg-neutral-950 border border-neutral-800 px-2 py-1.5 text-xs text-neutral-200 font-mono disabled:opacity-40 focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            {/* Metadata */}
            {activeSpec?.supports_metadata && (
              <label className="flex items-center justify-between text-xs text-neutral-300 cursor-pointer">
                <span>Strip EXIF / ICC Metadata</span>
                <input
                  type="checkbox"
                  checked={stripMetadata}
                  onChange={(e) => setStripMetadata(e.target.checked)}
                  className="accent-sky-400 w-4 h-4 cursor-pointer"
                />
              </label>
            )}

            <label
              className={`flex items-center justify-between text-xs ${
                hasFreeSplitPane
                  ? "text-neutral-300 cursor-pointer"
                  : "text-neutral-500 cursor-not-allowed"
              }`}
            >
              <span>
                {hasFreeSplitPane
                  ? "Open saved file in a free split pane"
                  : "Open in split pane (all 6 occupied)"}
              </span>
              <input
                type="checkbox"
                disabled={!hasFreeSplitPane}
                checked={hasFreeSplitPane && openComparePane}
                onChange={(e) => setOpenComparePane(e.target.checked)}
                className="accent-sky-400 w-4 h-4 cursor-pointer disabled:cursor-not-allowed"
              />
            </label>

            {/* Estimated Size Summary */}
            <div className="rounded-xl border border-neutral-800 bg-neutral-950/70 p-3 space-y-1.5 text-xs">
              <div className="flex justify-between text-neutral-400">
                <span>Output Dimensions</span>
                <span className="font-mono text-neutral-200">
                  {preview ? `${preview.width}×${preview.height}` : "—"}
                </span>
              </div>
              <div className="flex justify-between text-neutral-400">
                <span>Original Size</span>
                <span className="font-mono text-neutral-200">{formatBytes(origBytes)}</span>
              </div>
              <div className="flex justify-between text-neutral-400">
                <span>Estimated Output</span>
                <span className="font-mono text-sky-300">
                  {preview ? formatBytes(preview.size_bytes) : "—"}
                </span>
              </div>
              {deltaPct !== null && (
                <div className="flex justify-between text-neutral-400">
                  <span>Size Change</span>
                  <span
                    className={`font-mono font-semibold ${
                      deltaPct <= 0 ? "text-emerald-400" : "text-amber-300"
                    }`}
                  >
                    {deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`}
                  </span>
                </div>
              )}
            </div>

            {error && (
              <div className="p-2.5 rounded-lg bg-rose-950/80 border border-rose-800 text-[11px] text-rose-200">
                {error}
              </div>
            )}

            {/* Overwrite Safety Confirmation */}
            {pendingOverwritePath && (
              <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-700 space-y-2">
                <p className="text-[11px] text-rose-200">
                  Overwrite original file <span className="font-semibold">{entry.name}</span>?
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={() => void executeSave(pendingOverwritePath)}
                    disabled={saving}
                    className="flex-1 py-1.5 rounded-md bg-rose-500 hover:bg-rose-400 text-neutral-950 text-xs font-semibold cursor-pointer"
                  >
                    Overwrite
                  </button>
                  <button
                    onClick={() => setPendingOverwritePath(null)}
                    className="flex-1 py-1.5 rounded-md bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div className="mt-auto pt-2 flex gap-2">
              <button
                onClick={onClose}
                className="px-3 py-2 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-xs font-medium text-neutral-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleChooseAndSave()}
                disabled={!canExportLocally || !activeSpec || saving}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-neutral-950 text-xs font-semibold cursor-pointer"
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>{saving ? "Saving..." : "Save As..."}</span>
                {!saving && <Check className="w-3 h-3 opacity-60 hidden" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
