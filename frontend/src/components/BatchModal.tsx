import { Columns2, FolderOpen, FolderSearch, ImagePlus, Layers, Loader2, Play, X } from "lucide-react";
import { useEffect, useState } from "react";
import type {
  AIModelInfo,
  AIStatusResponse,
  BatchJobStatus,
  EngineStatus,
  ExportFormatSpec,
  ImageEntry,
} from "../api/axpro";
import {
  cancelBatchJob,
  formatAIModelLabel,
  isTauriRuntime,
  parentDirOf,
  pickFolder,
  pickImageFiles,
  startBatchJob,
} from "../api/axpro";
import { GeminiKeyBox } from "./GeminiKeyBox";

interface BatchModalProps {
  open: boolean;
  folderFiles: ImageEntry[];
  formats: ExportFormatSpec[];
  engine: EngineStatus;
  activeBatchJob: BatchJobStatus | null;
  aiStatus?: AIStatusResponse | null;
  captionModels?: AIModelInfo[];
  captionModelId?: string;
  onChangeCaptionModel?: (modelId: string) => void;
  onAIStatusUpdated?: (next: AIStatusResponse) => void;
  onBatchJobChange: (job: BatchJobStatus | null) => void;
  onOpenOutputsInSplit: (paths: string[]) => void;
  onClose: () => void;
}

export function BatchModal({
  open,
  folderFiles,
  formats,
  engine,
  activeBatchJob,
  aiStatus = null,
  captionModels = [],
  captionModelId = "florence-2-base",
  onChangeCaptionModel,
  onAIStatusUpdated,
  onBatchJobChange,
  onOpenOutputsInSplit,
  onClose,
}: BatchModalProps) {
  const [sourceMode, setSourceMode] = useState<"current" | "files" | "folder">("current");
  const [pickedFiles, setPickedFiles] = useState<string[]>([]);
  const [inputDir, setInputDir] = useState("");
  const [recursive, setRecursive] = useState(false);
  const [outputDir, setOutputDir] = useState("");

  const [formatId, setFormatId] = useState("webp");
  const [quality, setQuality] = useState(88);
  const [lossless, setLossless] = useState(false);
  const [matteColor, setMatteColor] = useState("#ffffff");
  const [stripMetadata, setStripMetadata] = useState(false);
  const [dpi, setDpi] = useState<string>("");

  const [resizeMode, setResizeMode] = useState("none");
  const [resizeValue, setResizeValue] = useState(1024);
  const [preset, setPreset] = useState("none");
  const [renameTemplate, setRenameTemplate] = useState("{stem}");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (folderFiles.length > 0 && sourceMode === "current") {
      const firstDisk = folderFiles.find((f) => !f.objectUrl);
      if (firstDisk && !inputDir) {
        setInputDir(parentDirOf(firstDisk.path) ?? "");
      }
    }
  }, [open, folderFiles, sourceMode, inputDir]);

  if (!open) return null;

  const activeSpec = formats.find((f) => f.id === formatId) ?? null;
  const diskFolderPaths = folderFiles.filter((f) => !f.objectUrl).map((f) => f.path);
  const isRunning = activeBatchJob?.status === "running" || activeBatchJob?.status === "cancelling";

  const sourceCountLabel =
    sourceMode === "current"
      ? `${diskFolderPaths.length} file(s) from current folder`
      : sourceMode === "files"
        ? `${pickedFiles.length} selected file(s)`
        : inputDir
          ? `Folder: ${inputDir}`
          : "No folder selected";

  const exampleOutName = renameTemplate
    .replace("{stem}", "photo")
    .replace("{ext}", activeSpec?.default_ext ?? formatId)
    .replace("{width}", "1024")
    .replace("{height}", "1024")
    .replace(/\{index(?::0?(\d+)d)?\}/g, (_m, w) => (w ? "1".padStart(Number(w), "0") : "1"));

  const handleStart = async () => {
    setError(null);
    const payload: Record<string, unknown> = {
      paths: sourceMode === "current" ? diskFolderPaths : sourceMode === "files" ? pickedFiles : [],
      input_dir: sourceMode === "folder" ? inputDir : null,
      recursive,
      output_dir: outputDir,
      format: formatId,
      quality,
      lossless,
      matte_color: matteColor,
      strip_metadata: stripMetadata,
      dpi: dpi.trim() ? Number(dpi) : null,
      resize_mode: resizeMode,
      resize_value: resizeValue,
      preset,
      caption_model_id: captionModelId,
      gemini_model: aiStatus?.gemini_model,
      rename_template: renameTemplate,
    };

    try {
      const job = await startBatchJob(engine, payload);
      onBatchJobChange(job);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[94vw] max-w-3xl max-h-[88vh] rounded-2xl border border-neutral-800 bg-neutral-900 shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="h-12 shrink-0 px-4 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-neutral-100">Batch Convert, Resize & Presets</h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Source Selection */}
          <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                1. Input Source
              </span>
              <div className="flex gap-1.5">
                <button
                  onClick={() => setSourceMode("current")}
                  className={`px-2.5 py-1 rounded-md border text-[11px] cursor-pointer ${
                    sourceMode === "current"
                      ? "bg-sky-500/20 border-sky-400 text-sky-200"
                      : "bg-neutral-900 border-neutral-800 text-neutral-300"
                  }`}
                >
                  Current Folder ({diskFolderPaths.length})
                </button>
                <button
                  onClick={async () => {
                    if (!isTauriRuntime()) return;
                    const picked = await pickImageFiles();
                    if (picked.length > 0) {
                      setPickedFiles(picked.map((p) => p.path));
                      setSourceMode("files");
                    }
                  }}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] cursor-pointer ${
                    sourceMode === "files"
                      ? "bg-sky-500/20 border-sky-400 text-sky-200"
                      : "bg-neutral-900 border-neutral-800 text-neutral-300"
                  }`}
                >
                  <ImagePlus className="w-3 h-3" />
                  Pick Files
                </button>
                <button
                  onClick={async () => {
                    if (!isTauriRuntime()) return;
                    const dir = await pickFolder();
                    if (dir) {
                      setInputDir(dir);
                      setSourceMode("folder");
                    }
                  }}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] cursor-pointer ${
                    sourceMode === "folder"
                      ? "bg-sky-500/20 border-sky-400 text-sky-200"
                      : "bg-neutral-900 border-neutral-800 text-neutral-300"
                  }`}
                >
                  <FolderOpen className="w-3 h-3" />
                  Pick Folder
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] text-neutral-400">
              <span className="truncate">{sourceCountLabel}</span>
              {sourceMode === "folder" && (
                <label className="flex items-center gap-1.5 text-neutral-300 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={recursive}
                    onChange={(e) => setRecursive(e.target.checked)}
                    className="accent-sky-400"
                  />
                  <span>Include Subfolders</span>
                </label>
              )}
            </div>
          </div>

          {/* Options Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Format & Quality */}
            <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-3 space-y-2.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                2. Format & Compression
              </span>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-neutral-400 mb-1">Format</label>
                  <select
                    value={formatId}
                    onChange={(e) => setFormatId(e.target.value)}
                    className="w-full rounded-md bg-neutral-900 border border-neutral-800 px-2 py-1.5 text-neutral-200"
                  >
                    {formats.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.id.toUpperCase()} ({f.label})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-neutral-400 mb-1">DPI (blank = keep)</label>
                  <input
                    type="number"
                    min={1}
                    max={2400}
                    placeholder="e.g. 300"
                    value={dpi}
                    onChange={(e) => setDpi(e.target.value)}
                    className="w-full rounded-md bg-neutral-900 border border-neutral-800 px-2 py-1.5 text-neutral-200"
                  />
                </div>
              </div>

              {activeSpec?.supports_lossless && (
                <label className="flex items-center justify-between text-neutral-300 cursor-pointer">
                  <span>Lossless</span>
                  <input
                    type="checkbox"
                    checked={lossless}
                    onChange={(e) => setLossless(e.target.checked)}
                    className="accent-sky-400"
                  />
                </label>
              )}

              {activeSpec?.supports_quality && !lossless && (
                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-neutral-400">Quality</span>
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

              <div className="flex items-center justify-between">
                <span className="text-neutral-400">Matte Color (opaque formats)</span>
                <input
                  type="color"
                  value={matteColor}
                  onChange={(e) => setMatteColor(e.target.value)}
                  className="w-7 h-6 bg-transparent border-0 cursor-pointer"
                />
              </div>

              <label className="flex items-center justify-between text-neutral-300 cursor-pointer">
                <span>Strip EXIF / ICC Metadata</span>
                <input
                  type="checkbox"
                  checked={stripMetadata}
                  onChange={(e) => setStripMetadata(e.target.checked)}
                  className="accent-sky-400"
                />
              </label>
            </div>

            {/* Resize, Preset & Naming */}
            <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-3 space-y-2.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                3. Resize, Preset & Output
              </span>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-neutral-400 mb-1">Resize</label>
                  <select
                    value={resizeMode}
                    onChange={(e) => setResizeMode(e.target.value)}
                    className="w-full rounded-md bg-neutral-900 border border-neutral-800 px-2 py-1.5 text-neutral-200"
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
                    onChange={(e) => setResizeValue(Number(e.target.value) || 1024)}
                    className="w-full rounded-md bg-neutral-900 border border-neutral-800 px-2 py-1.5 text-neutral-200 disabled:opacity-40"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-neutral-400 mb-1">Pre-Export Tool Preset</label>
                <select
                  value={preset}
                  onChange={(e) => setPreset(e.target.value)}
                  className="w-full rounded-md bg-neutral-900 border border-neutral-800 px-2 py-1.5 text-neutral-200"
                >
                  <option value="none">None (Convert / Resize only)</option>
                  <option value="trim_alpha">Smart Trim Transparent Edges</option>
                  <option value="pad_square">Trim & Pad to Square</option>
                  <option value="pad_pow2">Trim & Pad to Power-of-2</option>
                  <option value="bg_remove_parametric" disabled={!engine.ready}>
                    Remove Background (Parametric){!engine.ready ? " — Python Engine" : ""}
                  </option>
                  <option value="bg_remove_ai" disabled={!engine.ready}>
                    Remove Background (AI ONNX){!engine.ready ? " — Python Engine" : ""}
                  </option>
                  <option value="ai_upscale_2x" disabled={!engine.ready}>
                    AI Upscale 2× (SPAN Fast){!engine.ready ? " — Python Engine" : ""}
                  </option>
                  <option value="ai_upscale_4x" disabled={!engine.ready}>
                    AI Upscale 4× (Lite){!engine.ready ? " — Python Engine" : ""}
                  </option>
                </select>
              </div>

              <div>
                <div className="flex justify-between text-[11px] text-neutral-400 mb-1">
                  <span>Rename Template</span>
                  <span className="font-mono text-sky-300">
                    {exampleOutName}.{activeSpec?.default_ext ?? formatId}
                  </span>
                </div>
                <input
                  type="text"
                  value={renameTemplate}
                  onChange={(e) => setRenameTemplate(e.target.value)}
                  placeholder="{stem}_{index:03d}"
                  className="w-full rounded-md bg-neutral-900 border border-neutral-800 px-2 py-1.5 text-neutral-200 font-mono"
                />
                <p className="mt-0.5 text-[10px] text-neutral-500">
                  Tokens: {"{stem}"}, {"{ai_name}"}, {"{index}"}, {"{index:03d}"}, {"{width}"}, {"{height}"}, {"{ext}"}
                </p>
                {renameTemplate.includes("{ai_name}") && captionModels.length > 0 && (
                  <div className="mt-1.5 space-y-1.5">
                    <label className="block text-[10px] text-neutral-400 mb-0.5">
                      Caption Model (for {"{ai_name}"})
                    </label>
                    <select
                      value={captionModelId}
                      onChange={(e) => onChangeCaptionModel?.(e.target.value)}
                      className="w-full rounded-md bg-neutral-900 border border-neutral-800 px-2 py-1 text-[11px] text-neutral-200"
                    >
                      {captionModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {formatAIModelLabel(m, aiStatus)}
                        </option>
                      ))}
                    </select>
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

              <div>
                <label className="block text-[11px] text-neutral-400 mb-1">
                  Output Folder (blank = Auto)
                </label>
                <div className="flex gap-1">
                  <input
                    type="text"
                    value={outputDir}
                    placeholder="Auto subfolder"
                    onChange={(e) => setOutputDir(e.target.value)}
                    className="flex-1 rounded-md bg-neutral-900 border border-neutral-800 px-2 py-1.5 text-neutral-200"
                  />
                  {isTauriRuntime() && (
                    <button
                      onClick={async () => {
                        const d = await pickFolder();
                        if (d) setOutputDir(d);
                      }}
                      className="px-2 rounded-md bg-neutral-800 hover:bg-neutral-700 text-neutral-200 cursor-pointer"
                    >
                      <FolderSearch className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Live Batch Progress */}
          {activeBatchJob && (
            <div className="rounded-xl border border-neutral-800 bg-neutral-950/80 p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-neutral-200">
                  {activeBatchJob.status === "running"
                    ? `Processing ${activeBatchJob.current_file || "..."}`
                    : `Batch ${activeBatchJob.status}`}
                </span>
                <span className="font-mono text-sky-300">
                  {activeBatchJob.completed}/{activeBatchJob.total} ({Math.round(activeBatchJob.progress * 100)}%)
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-neutral-900 border border-neutral-800 overflow-hidden">
                <div
                  style={{ width: `${Math.round(activeBatchJob.progress * 100)}%` }}
                  className={`h-full transition-all duration-150 ${
                    activeBatchJob.status === "cancelled"
                      ? "bg-amber-400"
                      : activeBatchJob.failed > 0
                        ? "bg-emerald-400"
                        : "bg-sky-400"
                  }`}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-neutral-400">
                <span>
                  Succeeded: <strong className="text-emerald-300">{activeBatchJob.succeeded}</strong> · Failed:{" "}
                  <strong className={activeBatchJob.failed > 0 ? "text-rose-300" : "text-neutral-300"}>
                    {activeBatchJob.failed}
                  </strong>
                </span>
                <span className="truncate max-w-[300px]" title={activeBatchJob.output_dir}>
                  {activeBatchJob.output_dir}
                </span>
              </div>

              {activeBatchJob.errors.length > 0 && (
                <div className="max-h-20 overflow-y-auto text-[10px] font-mono text-rose-300 bg-rose-950/40 rounded p-2">
                  {activeBatchJob.errors.map((err, i) => (
                    <div key={i}>{err}</div>
                  ))}
                </div>
              )}

              {activeBatchJob.outputs.length > 0 && !isRunning && (
                <button
                  onClick={() => {
                    onOpenOutputsInSplit(activeBatchJob.outputs);
                    onClose();
                  }}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-indigo-200 font-medium cursor-pointer"
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  <span>Open First {Math.min(6, activeBatchJob.outputs.length)} Outputs in Split View</span>
                </button>
              )}
            </div>
          )}

          {error && (
            <div className="p-2.5 rounded-lg bg-rose-950/80 border border-rose-800 text-[11px] text-rose-200">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="h-14 shrink-0 px-4 border-t border-neutral-800 flex items-center justify-end gap-2">
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-xs font-medium text-neutral-200 cursor-pointer"
          >
            Close
          </button>
          {isRunning && activeBatchJob ? (
            <button
              onClick={() => void cancelBatchJob(engine, activeBatchJob.job_id).then(onBatchJobChange)}
              className="px-4 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-neutral-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Cancel Batch</span>
            </button>
          ) : (
            <button
              onClick={() => void handleStart()}
              disabled={!engine.ready && !isTauriRuntime()}
              className="px-4 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-45 text-neutral-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Start Batch</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
