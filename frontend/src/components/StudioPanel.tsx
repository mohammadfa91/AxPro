import {
  Brush,
  Check,
  Columns2,
  Cpu,
  Crop,
  Download,
  Eraser,
  Eye,
  FlipHorizontal2,
  FlipVertical2,
  FolderSearch,
  HelpCircle,
  Lasso,
  Loader2,
  Paintbrush,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Sparkles,
  Trash2,
  Undo2,
  Redo2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type {
  AIStatusResponse,
  EngineStatus,
  ImageEntry,
  MaskEditorState,
  MaskToolMode,
  OverlayBox,
  RunToolResponse,
  SeparatedItemMeta,
  ToolParamSchema,
  ToolSchema,
} from "../api/axpro";
import { listen } from "@tauri-apps/api/event";
import {
  cancelAIModelDownload,
  cancelAIRuntimeInstall,
  deleteAIModel,
  downloadAIModel,
  entryToImageB64IfNeeded,
  formatAIModelLabel,
  formatBytes,
  installAIRuntime,
  installPythonEngine,
  isTauriRuntime,
  pauseAIModelDownload,
  pauseAIRuntimeInstall,
  pickFolder,
  reloadTools,
  requestAIAutoName,
  resolveImageSrc,
  retryStartEngine,
  runEngineTool,
  unloadAIModels,
} from "../api/axpro";
import type { AIDownloadInfo, EngineInstallProgress } from "../api/axpro";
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
import { NATIVE_BUILTIN_TOOLS, runNativeStudioTool } from "../editor/nativeOps";
import type { EditSession } from "../editor/types";
import { AdjustmentsPanel } from "./AdjustmentsPanel";
import { GeminiKeyBox } from "./GeminiKeyBox";
import { LayersPanel } from "./LayersPanel";
import { ToolTipModal } from "./ToolTipModal";
import type { CropSelection } from "./ViewerPane";

interface StudioPanelProps {
  paneLabel: string;
  activeEntry: ImageEntry | null;
  naturalSize: { width: number; height: number } | null;
  engine: EngineStatus;
  tools: ToolSchema[];
  pluginErrors: Record<string, string>;
  pluginsDir: string;
  canUndo: boolean;
  canRedo: boolean;
  canReset: boolean;
  historyCount: number;
  historyIndex: number;
  overlays: OverlayBox[];
  hasPreview: boolean;
  separatedItems: SeparatedItemMeta[];
  customNames: Record<string, string>;
  cropActive: boolean;
  cropRect: CropSelection | null;
  maskEditor: MaskEditorState;
  canUndoMaskStroke: boolean;
  aiStatus: AIStatusResponse | null;
  aiDownloadProgress: Record<string, number>;
  captionModelId?: string;
  onChangeCaptionModel?: (modelId: string) => void;
  editSession?: EditSession | null;
  onUpdateEditSession?: (next: EditSession) => void;
  busy: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onReset: () => void;
  onTransform: (opts: { rotate_deg?: number; flip?: "h" | "v" }) => void;
  onToggleCrop: () => void;
  onApplyCrop: () => void;
  onMaskEditorChange: (next: MaskEditorState) => void;
  onUndoMaskStroke: () => void;
  onApplyMask: () => void;
  onCancelMask: () => void;
  onAIStatusUpdated: (next: AIStatusResponse) => void;
  onExitPreview: () => void;
  onPreviewResult: (res: RunToolResponse, outputFormat: string, outputQuality: number) => void;
  onInspectItem: (index: number, outputFormat: string, outputQuality: number) => void;
  onApplyAutoNames: (namesMap: Record<string, string>) => void;
  onToolImageResult: (dataUrl: string, label: string) => void;
  onOpenExtractedPaths: (paths: string[]) => void;
  onToolsReloaded: (tools: ToolSchema[], pluginErrors: Record<string, string>) => void;
}

export function StudioPanel({
  paneLabel,
  activeEntry,
  naturalSize,
  engine,
  tools,
  pluginErrors,
  pluginsDir,
  canUndo,
  canRedo,
  canReset,
  historyCount,
  historyIndex,
  overlays,
  hasPreview,
  separatedItems,
  customNames,
  cropActive,
  cropRect,
  maskEditor,
  canUndoMaskStroke,
  aiStatus,
  aiDownloadProgress,
  captionModelId = "florence-2-base",
  onChangeCaptionModel,
  editSession = null,
  onUpdateEditSession,
  busy,
  onUndo,
  onRedo,
  onReset,
  onTransform,
  onToggleCrop,
  onApplyCrop,
  onMaskEditorChange,
  onUndoMaskStroke,
  onApplyMask,
  onCancelMask,
  onAIStatusUpdated,
  onExitPreview,
  onPreviewResult,
  onInspectItem,
  onApplyAutoNames,
  onToolImageResult,
  onOpenExtractedPaths,
  onToolsReloaded,
}: StudioPanelProps) {
  const [panelTab, setPanelTab] = useState<"tools" | "layers" | "adjust">("tools");
  const [selectedToolId, setSelectedToolId] = useState<string>("separate_items");
  const [paramValues, setParamValues] = useState<Record<string, Record<string, unknown>>>({});
  const [runningTool, setRunningTool] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [installingAI, setInstallingAI] = useState(false);
  const [downloadingModelId, setDownloadingModelId] = useState<string | null>(null);
  const [autoNamingAll, setAutoNamingAll] = useState(false);
  const [lastResult, setLastResult] = useState<RunToolResponse | null>(null);
  const [tipTool, setTipTool] = useState<ToolSchema | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [installingEngine, setInstallingEngine] = useState(false);
  const [engineInstallProg, setEngineInstallProg] = useState<EngineInstallProgress | null>(null);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    let unlisten: (() => void) | null = null;
    listen<EngineInstallProgress>("axpro://engine-install-progress", (ev) => {
      if (!active) return;
      setEngineInstallProg(ev.payload);
      if (ev.payload.stage === "error") {
        setInstallingEngine(false);
        if (ev.payload.error) setError(ev.payload.error);
      }
    })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    if (engine.ready) {
      setInstallingEngine(false);
      setEngineInstallProg(null);
    }
  }, [engine.ready]);

  const effectiveTools = useMemo(
    () => (engine.ready && tools.length > 0 ? tools : NATIVE_BUILTIN_TOOLS),
    [engine.ready, tools],
  );

  useEffect(() => {
    if (effectiveTools.length > 0 && !effectiveTools.some((t) => t.id === selectedToolId)) {
      setSelectedToolId(effectiveTools[0].id);
    }
  }, [effectiveTools, selectedToolId]);

  const activeTool = useMemo(
    () => effectiveTools.find((t) => t.id === selectedToolId) ?? effectiveTools[0] ?? null,
    [effectiveTools, selectedToolId],
  );

  const currentParams = useMemo(() => {
    if (!activeTool) return {};
    const saved = paramValues[activeTool.id] ?? {};
    const merged: Record<string, unknown> = {};
    for (const p of activeTool.params) {
      merged[p.name] = p.name in saved ? saved[p.name] : p.default;
    }
    if (activeTool.id === "ai_autoname" && captionModelId) {
      merged.model_id = captionModelId;
    }
    return merged;
  }, [activeTool, paramValues, captionModelId]);

  const setParam = (name: string, val: unknown) => {
    if (!activeTool) return;
    if (activeTool.id === "ai_autoname" && name === "model_id") {
      onChangeCaptionModel?.(String(val));
    }
    setParamValues((prev) => ({
      ...prev,
      [activeTool.id]: {
        ...(prev[activeTool.id] ?? {}),
        [name]: val,
      },
    }));
  };

  const handleReloadPlugins = async () => {
    if (!engine.ready) return;
    setReloading(true);
    try {
      const res = await reloadTools(engine);
      if (res) {
        onToolsReloaded(res.tools, res.plugin_errors);
      }
    } finally {
      setReloading(false);
    }
  };

  const handleExecuteTool = async (preview: boolean) => {
    if (!activeTool || !activeEntry) return;
    setRunningTool(true);
    setError(null);
    const outFmt = String(currentParams.output_format ?? "png");
    const outQual = Number(currentParams.output_quality ?? 92);
    try {
      let res: RunToolResponse;
      if (engine.ready) {
        const src = await entryToImageB64IfNeeded(activeEntry, engine);
        res = await runEngineTool(engine, {
          tool_id: activeTool.id,
          path: activeEntry.originPath ?? src.path,
          image_b64: src.image_b64,
          params:
            activeTool.id === "separate_items"
              ? { ...currentParams, custom_names: customNames }
              : activeTool.id === "ai_autoname" && aiStatus?.gemini_model
                ? { ...currentParams, gemini_model: aiStatus.gemini_model }
                : currentParams,
          preview,
        });
      } else {
        const imgSrc = resolveImageSrc(activeEntry, engine);
        if (!imgSrc) {
          throw new Error("This image format requires the optional Python engine to decode.");
        }
        res = await runNativeStudioTool(
          activeTool.id,
          imgSrc,
          undefined,
          currentParams as Record<string, string | number | boolean>,
        );
      }
      setLastResult(res);
      if (preview) {
        onPreviewResult(res, outFmt, outQual);
      } else {
        onExitPreview();
        if (res.result_data_url) {
          onToolImageResult(res.result_data_url, activeTool.name);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningTool(false);
    }
  };

  const renderResumableControl = (opts: {
    dl?: AIDownloadInfo;
    fallbackProgress?: number;
    approxMb: number;
    idleLabel: string;
    idleButtonClass: string;
    busyFallback: boolean;
    onStart: () => Promise<void>;
    onPause: () => Promise<void>;
    onCancel: () => Promise<void>;
  }) => {
    const dl = opts.dl;
    const dlStatus = dl?.status ?? "idle";
    const pct = Math.min(1, Math.max(0, dl?.progress ?? opts.fallbackProgress ?? 0));
    const dlBytes = dl?.downloaded_bytes ?? 0;
    const totalBytes = dl?.total_bytes || Math.round(opts.approxMb * 1024 * 1024);
    const isDownloading = dlStatus === "downloading" || Boolean(dl?.active) || opts.busyFallback;
    const isPaused = !isDownloading && (dlStatus === "paused" || (dlStatus === "error" && dlBytes > 0));
    const showProgress = isDownloading || isPaused || dlBytes > 0;

    return (
      <div className="space-y-2">
        {showProgress ? (
          <>
            <div className="flex items-center justify-between gap-2 text-[10px]">
              <span
                className={`truncate font-medium ${
                  isPaused ? "text-amber-300" : "text-sky-300"
                }`}
              >
                {isDownloading
                  ? dl?.stage || "Downloading..."
                  : dlStatus === "error"
                    ? "Paused (Error)"
                    : "Paused"}
              </span>
              <span className="font-mono text-neutral-300 shrink-0">
                {formatBytes(dlBytes)} / {formatBytes(totalBytes)} ({Math.round(pct * 100)}%)
              </span>
            </div>

            <div className="w-full h-2 rounded-full bg-neutral-950 border border-neutral-800 overflow-hidden">
              <div
                style={{ width: `${Math.round(pct * 100)}%` }}
                className={`h-full transition-all duration-150 ${
                  isPaused ? "bg-amber-400" : "bg-sky-400"
                }`}
              />
            </div>

            <div className="flex gap-1.5">
              {isDownloading ? (
                <button
                  onClick={() => void opts.onPause()}
                  className="flex-1 flex items-center justify-center gap-1 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 font-medium cursor-pointer"
                >
                  <Pause className="w-3 h-3" />
                  <span>Pause</span>
                </button>
              ) : (
                <button
                  onClick={() => void opts.onStart()}
                  className="flex-1 flex items-center justify-center gap-1 py-1 rounded-md bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/50 text-sky-200 font-medium cursor-pointer"
                >
                  <Play className="w-3 h-3" />
                  <span>Resume</span>
                </button>
              )}

              <button
                onClick={() => void opts.onCancel()}
                title="Cancel download & delete partial files"
                className="px-2.5 py-1 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-200 flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3 h-3" />
                <span>Cancel</span>
              </button>
            </div>
          </>
        ) : (
          <button
            onClick={() => void opts.onStart()}
            className={`w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md border font-medium cursor-pointer ${opts.idleButtonClass}`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>{opts.idleLabel}</span>
          </button>
        )}
        {dl?.error && <p className="text-[10px] text-rose-300 break-words">{dl.error}</p>}
      </div>
    );
  };

  const renderParamInput = (p: ToolParamSchema) => {
    const val = currentParams[p.name];

    if (p.type === "bool") {
      return (
        <label key={p.name} className="flex items-center justify-between text-xs text-neutral-300 cursor-pointer">
          <span>{p.label}</span>
          <input
            type="checkbox"
            checked={Boolean(val)}
            onChange={(e) => setParam(p.name, e.target.checked)}
            className="accent-sky-400 w-4 h-4 cursor-pointer"
          />
        </label>
      );
    }

    if (p.type === "select") {
      return (
        <div key={p.name} className="space-y-1">
          <label className="block text-[11px] text-neutral-400">{p.label}</label>
          <select
            value={String(val ?? "")}
            onChange={(e) => setParam(p.name, e.target.value)}
            className="w-full rounded-md bg-neutral-950 border border-neutral-800 px-2 py-1.5 text-xs text-neutral-200 focus:outline-none focus:border-sky-500"
          >
            {(p.options ?? []).map((opt) => {
              const aiModel = p.name === "model_id" ? aiStatus?.models.find((m) => m.id === opt) : undefined;
              const optLabel = aiModel ? formatAIModelLabel(aiModel, aiStatus, false) : opt;
              return (
                <option key={opt} value={opt}>
                  {optLabel}
                </option>
              );
            })}
          </select>
        </div>
      );
    }

    if (p.type === "int" || p.type === "float") {
      const min = p.min ?? 0;
      const max = p.max ?? 100;
      const step = p.step ?? (p.type === "int" ? 1 : 0.5);
      const numVal = Number(val ?? p.default ?? 0);
      return (
        <div key={p.name} className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-neutral-300">{p.label}</span>
            <input
              type="number"
              value={numVal}
              min={min}
              max={max}
              step={step}
              onChange={(e) =>
                setParam(p.name, p.type === "int" ? parseInt(e.target.value || "0", 10) : parseFloat(e.target.value || "0"))
              }
              className="w-16 text-right font-mono bg-neutral-950 border border-neutral-800 rounded px-1.5 py-0.5 text-sky-300 text-[11px]"
            />
          </div>
          <input
            type="range"
            min={min}
            max={max}
            step={step}
            value={numVal}
            onChange={(e) =>
              setParam(p.name, p.type === "int" ? Number(e.target.value) : parseFloat(e.target.value))
            }
            className="w-full accent-sky-400 cursor-pointer"
          />
        </div>
      );
    }

    if (p.type === "color") {
      return (
        <div key={p.name} className="flex items-center justify-between text-xs">
          <span className="text-neutral-300">{p.label}</span>
          <input
            type="color"
            value={String(val ?? "#ffffff")}
            onChange={(e) => setParam(p.name, e.target.value)}
            className="w-8 h-6 bg-transparent border-0 cursor-pointer"
          />
        </div>
      );
    }

    const isDirField = p.name.endsWith("_dir");
    return (
      <div key={p.name} className="space-y-1">
        <label className="block text-[11px] text-neutral-400">{p.label}</label>
        <div className="flex gap-1">
          <input
            type="text"
            value={String(val ?? "")}
            placeholder={isDirField ? "Auto" : ""}
            onChange={(e) => setParam(p.name, e.target.value)}
            className="flex-1 min-w-0 rounded-md bg-neutral-950 border border-neutral-800 px-2 py-1 text-xs text-neutral-200 focus:outline-none focus:border-sky-500"
          />
          {isDirField && isTauriRuntime() && (
            <button
              onClick={async () => {
                const picked = await pickFolder();
                if (picked) setParam(p.name, picked);
              }}
              title="Browse Folder"
              className="p-1.5 rounded-md bg-neutral-800 hover:bg-neutral-700 text-neutral-300 cursor-pointer"
            >
              <FolderSearch className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  };

  const pluginErrorEntries = Object.entries(pluginErrors);
  const canTransformOffline = Boolean(activeEntry && !busy && !runningTool && (engine.ready || activeEntry.browser_native || activeEntry.objectUrl));
  const disabled = !activeEntry || busy || runningTool;

  return (
    <aside className="w-80 shrink-0 border-l border-neutral-800 bg-neutral-900/95 flex flex-col overflow-hidden">
      {/* Studio Header + History */}
      <div className="p-3 border-b border-neutral-800 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-200">
              Studio Mode
            </h2>
            <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-[10px] font-semibold text-sky-300">
              Pane {paneLabel}
            </span>
          </div>
          <span className="text-[10px] font-mono text-neutral-500">
            {historyCount > 0 ? `Edit ${historyIndex}/${historyCount}` : "Original"}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={onUndo}
            disabled={!canUndo || busy}
            title="Undo (Ctrl+Z)"
            className="flex-1 flex items-center justify-center gap-1 py-1 rounded-md bg-neutral-800 hover:bg-neutral-700 disabled:opacity-35 text-xs text-neutral-200 cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>Undo</span>
          </button>
          <button
            onClick={onRedo}
            disabled={!canRedo || busy}
            title="Redo (Ctrl+Y)"
            className="flex-1 flex items-center justify-center gap-1 py-1 rounded-md bg-neutral-800 hover:bg-neutral-700 disabled:opacity-35 text-xs text-neutral-200 cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
            <span>Redo</span>
          </button>
          <button
            onClick={onReset}
            disabled={!canReset || busy}
            title="Reset to Original"
            className="px-2.5 py-1 rounded-md bg-neutral-800 hover:bg-neutral-700 disabled:opacity-35 text-xs text-neutral-300 cursor-pointer"
          >
            Reset
          </button>
        </div>

        {/* Quick Transform Strip */}
        <div className="grid grid-cols-5 gap-1">
          <button
            onClick={() => onTransform({ rotate_deg: -90 })}
            disabled={!canTransformOffline}
            title="Rotate 90° CCW"
            className="py-1.5 rounded-md bg-neutral-950/70 hover:bg-neutral-800 border border-neutral-800 disabled:opacity-40 flex items-center justify-center text-neutral-300 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onTransform({ rotate_deg: 90 })}
            disabled={!canTransformOffline}
            title="Rotate 90° CW"
            className="py-1.5 rounded-md bg-neutral-950/70 hover:bg-neutral-800 border border-neutral-800 disabled:opacity-40 flex items-center justify-center text-neutral-300 cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onTransform({ flip: "h" })}
            disabled={!canTransformOffline}
            title="Flip Horizontal"
            className="py-1.5 rounded-md bg-neutral-950/70 hover:bg-neutral-800 border border-neutral-800 disabled:opacity-40 flex items-center justify-center text-neutral-300 cursor-pointer"
          >
            <FlipHorizontal2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onTransform({ flip: "v" })}
            disabled={!canTransformOffline}
            title="Flip Vertical"
            className="py-1.5 rounded-md bg-neutral-950/70 hover:bg-neutral-800 border border-neutral-800 disabled:opacity-40 flex items-center justify-center text-neutral-300 cursor-pointer"
          >
            <FlipVertical2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onToggleCrop}
            disabled={!activeEntry || !naturalSize || busy}
            title="Interactive Crop"
            className={`py-1.5 rounded-md border flex items-center justify-center cursor-pointer disabled:opacity-40 ${
              cropActive
                ? "bg-amber-500/20 border-amber-400 text-amber-300"
                : "bg-neutral-950/70 hover:bg-neutral-800 border-neutral-800 text-neutral-300"
            }`}
          >
            <Crop className="w-3.5 h-3.5" />
          </button>
        </div>

        {cropActive && cropRect && (
          <div className="p-2 rounded-lg bg-amber-950/30 border border-amber-800/60 flex items-center justify-between gap-2 text-[11px]">
            <span className="font-mono text-amber-200">
              {cropRect.w}×{cropRect.h} @ ({cropRect.x},{cropRect.y})
            </span>
            <div className="flex gap-1">
              <button
                onClick={onApplyCrop}
                disabled={busy}
                className="px-2 py-1 rounded bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Check className="w-3 h-3" />
                Crop
              </button>
              <button
                onClick={onToggleCrop}
                className="p-1 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}

        {/* Mask Touch-Up Toggle & Brush/Lasso Controls */}
        <div className="space-y-2">
          <button
            onClick={() =>
              maskEditor.active
                ? onCancelMask()
                : onMaskEditorChange({ ...maskEditor, active: true })
            }
            disabled={!activeEntry || !naturalSize || busy}
            className={`w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 ${
              maskEditor.active
                ? "bg-rose-500/20 border-rose-400/60 text-rose-200"
                : "bg-neutral-950/70 hover:bg-neutral-800 border-neutral-800 text-neutral-200"
            }`}
          >
            <Brush className="w-3.5 h-3.5 text-rose-400" />
            <span>{maskEditor.active ? "Close Mask Touch-Up" : "Mask Brush / Lasso Touch-Up"}</span>
          </button>

          {maskEditor.active && (
            <div className="p-2.5 rounded-xl bg-neutral-950/80 border border-neutral-800 space-y-2.5 text-[11px]">
              <div className="grid grid-cols-2 gap-1">
                {(
                  [
                    { id: "erase", label: "Erase -", icon: Eraser, tone: "rose" },
                    { id: "restore", label: "Restore +", icon: Paintbrush, tone: "emerald" },
                    { id: "lasso-erase", label: "Lasso -", icon: Lasso, tone: "rose" },
                    { id: "lasso-restore", label: "Lasso +", icon: Lasso, tone: "emerald" },
                  ] as const
                ).map(({ id, label, icon: Icon, tone }) => {
                  const active = maskEditor.mode === id;
                  return (
                    <button
                      key={id}
                      onClick={() => onMaskEditorChange({ ...maskEditor, mode: id as MaskToolMode })}
                      className={`flex items-center justify-center gap-1 py-1 rounded-md border text-[11px] font-medium cursor-pointer ${
                        active
                          ? tone === "rose"
                            ? "bg-rose-500/20 border-rose-400 text-rose-200"
                            : "bg-emerald-500/20 border-emerald-400 text-emerald-200"
                          : "bg-neutral-900 border-neutral-800 text-neutral-400 hover:text-neutral-200"
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              {(maskEditor.mode === "erase" || maskEditor.mode === "restore") && (
                <div className="space-y-2">
                  <div>
                    <div className="flex justify-between text-neutral-400 mb-0.5">
                      <span>Brush Size</span>
                      <span className="font-mono text-sky-300">{maskEditor.brushSize}px</span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={180}
                      value={maskEditor.brushSize}
                      onChange={(e) =>
                        onMaskEditorChange({ ...maskEditor, brushSize: Number(e.target.value) })
                      }
                      className="w-full accent-sky-400 cursor-pointer"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-neutral-400 mb-0.5">
                      <span>Hardness</span>
                      <span className="font-mono text-sky-300">{maskEditor.hardness}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={maskEditor.hardness}
                      onChange={(e) =>
                        onMaskEditorChange({ ...maskEditor, hardness: Number(e.target.value) })
                      }
                      className="w-full accent-sky-400 cursor-pointer"
                    />
                  </div>
                </div>
              )}

              <p className="text-[10px] text-neutral-500">
                Middle-drag or wheel to pan/zoom while touching up.
              </p>

              <div className="flex gap-1.5">
                <button
                  onClick={onUndoMaskStroke}
                  disabled={!canUndoMaskStroke}
                  className="px-2 py-1 rounded bg-neutral-800 hover:bg-neutral-700 disabled:opacity-35 text-neutral-200 cursor-pointer"
                  title="Undo last mask stroke"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={onCancelMask}
                  className="flex-1 py-1 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  onClick={onApplyMask}
                  className="flex-1 py-1 rounded bg-sky-500 hover:bg-sky-400 text-neutral-950 font-semibold cursor-pointer"
                >
                  Apply Mask
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Edit Mode Tabs: Tools | Layers | Adjust */}
      <div className="px-3 pt-2 border-b border-neutral-800 flex gap-1 bg-neutral-950/40 shrink-0">
        <button
          type="button"
          onClick={() => setPanelTab("tools")}
          className={`flex-1 py-1.5 text-[11px] font-semibold rounded-t-md border-b-2 transition-colors cursor-pointer ${
            panelTab === "tools"
              ? "border-sky-400 text-sky-300 bg-neutral-900/80"
              : "border-transparent text-neutral-400 hover:text-neutral-200"
          }`}
        >
          Tools &amp; AI
        </button>
        <button
          type="button"
          onClick={() => setPanelTab("layers")}
          className={`flex-1 py-1.5 text-[11px] font-semibold rounded-t-md border-b-2 transition-colors cursor-pointer ${
            panelTab === "layers"
              ? "border-sky-400 text-sky-300 bg-neutral-900/80"
              : "border-transparent text-neutral-400 hover:text-neutral-200"
          }`}
        >
          Layers {editSession ? `(${editSession.layers.length})` : ""}
        </button>
        <button
          type="button"
          onClick={() => setPanelTab("adjust")}
          className={`flex-1 py-1.5 text-[11px] font-semibold rounded-t-md border-b-2 transition-colors cursor-pointer ${
            panelTab === "adjust"
              ? "border-sky-400 text-sky-300 bg-neutral-900/80"
              : "border-transparent text-neutral-400 hover:text-neutral-200"
          }`}
        >
          Adjust
        </button>
      </div>

      {panelTab === "adjust" ? (
        <div className="flex-1 min-h-0 overflow-y-auto">
          <AdjustmentsPanel
            session={editSession}
            busy={busy || runningTool}
            onUpdateSession={(next) => onUpdateEditSession?.(next)}
          />
        </div>
      ) : panelTab === "layers" ? (
        <div className="flex-1 min-h-0 overflow-y-auto">
          {(() => {
            const runLayerOp = (op: (s: EditSession) => EditSession) => {
              if (!editSession || !onUpdateEditSession) return;
              const settled = editSession.floating
                ? commitFloatingSelection(editSession, false)
                : editSession;
              onUpdateEditSession(op(settled));
            };
            return (
              <LayersPanel
                session={editSession}
                busy={busy || runningTool}
                onSelectLayer={(layerId) =>
                  runLayerOp((s) => ({ ...s, activeLayerId: layerId }))
                }
                onAddLayer={() => runLayerOp((s) => addBlankLayer(s))}
                onDuplicateLayer={(layerId) => runLayerOp((s) => duplicateLayer(s, layerId))}
                onDeleteLayer={(layerId) => runLayerOp((s) => deleteLayer(s, layerId))}
                onMoveLayer={(layerId, delta) => runLayerOp((s) => moveLayerOrder(s, layerId, delta))}
                onMergeDown={(layerId) => runLayerOp((s) => mergeLayerDown(s, layerId))}
                onFlatten={() => runLayerOp((s) => flattenAllLayers(s))}
                onUpdateLayer={(layerId, patch, recordHistory) => {
                  if (!editSession || !onUpdateEditSession) return;
                  onUpdateEditSession(updateLayerProps(editSession, layerId, patch, recordHistory));
                }}
              />
            );
          })()}
        </div>
      ) : (
      /* Tools & Hot-Reloading Plugins */
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
            Tools & Plugins ({effectiveTools.length})
          </span>
          <button
            onClick={() => void handleReloadPlugins()}
            disabled={!engine.ready || reloading}
            title={pluginsDir ? `Hot-reload scripts in ${pluginsDir}` : "Reload Python plugins"}
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-[11px] text-neutral-300 cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`w-3 h-3 ${reloading ? "animate-spin" : ""}`} />
            <span>Reload</span>
          </button>
        </div>

        {/* One-Click Portable Python AI & Plugin Runtime Card when Python isn't active */}
        {!engine.ready && (
          <div className="rounded-xl border border-indigo-500/35 bg-indigo-950/25 p-2.5 space-y-2 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-indigo-200">
                <Cpu className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                <span>Optional AI &amp; Plugin Engine</span>
              </div>
              {isTauriRuntime() && !installingEngine && (
                <button
                  type="button"
                  onClick={() => void retryStartEngine()}
                  title="Retry launching engine if already installed"
                  className="text-[10px] text-neutral-400 hover:text-neutral-200 cursor-pointer"
                >
                  Retry
                </button>
              )}
            </div>
            <p className="text-[10px] text-neutral-400 leading-relaxed">
              Built-in editing, BG Remove, Sprite Slicer, Trim/Pad &amp; Batch Export run locally right now. Install the standalone Python 3.11 runtime once to unlock <strong>AI ONNX Cutout</strong>, <strong>AI Upscale</strong>, <strong>HEIC/JXL</strong> &amp; custom <code>.py</code> plugins.
            </p>
            {installingEngine || engineInstallProg ? (
              <div className="space-y-1.5">
                <div className="flex justify-between text-[10px] text-sky-300">
                  <span className="truncate">{engineInstallProg?.message || "Setting up..."}</span>
                  <span className="font-mono shrink-0">
                    {Math.round(engineInstallProg?.percent ?? 0)}%
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-neutral-900 overflow-hidden">
                  <div
                    className="h-full bg-indigo-400 transition-all duration-200"
                    style={{ width: `${Math.round(engineInstallProg?.percent ?? 10)}%` }}
                  />
                </div>
              </div>
            ) : (
              isTauriRuntime() && (
                <button
                  type="button"
                  onClick={async () => {
                    setInstallingEngine(true);
                    setError(null);
                    try {
                      await installPythonEngine();
                    } catch (err) {
                      setInstallingEngine(false);
                      setError(err instanceof Error ? err.message : String(err));
                    }
                  }}
                  className="w-full py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-neutral-950 font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Install Portable Python Engine</span>
                </button>
              )
            )}
          </div>
        )}

        {/* Tool Selector */}
        <div className="space-y-1">
          {effectiveTools.map((tool) => {
            const selected = tool.id === activeTool?.id;
            return (
              <div
                key={tool.id}
                onClick={() => {
                  setSelectedToolId(tool.id);
                  setError(null);
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedToolId(tool.id);
                    setError(null);
                  }
                }}
                className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors cursor-pointer ${
                  selected
                    ? "bg-sky-500/15 border-sky-500/60 text-neutral-100"
                    : "bg-neutral-950/60 border-neutral-800 text-neutral-300 hover:border-neutral-700"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold truncate">{tool.name}</span>
                  <div className="flex items-center gap-1 shrink-0">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase ${
                        tool.is_plugin
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-neutral-800 text-neutral-400"
                      }`}
                    >
                      {tool.is_plugin ? "Plugin" : tool.category}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setTipTool(tool);
                      }}
                      title={`How ${tool.name} works (visual guide)`}
                      aria-label={`Help for ${tool.name}`}
                      className="p-0.5 rounded text-neutral-400 hover:text-sky-300 hover:bg-neutral-800/80 transition-colors cursor-pointer"
                    >
                      <HelpCircle className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Selected Tool Parameters */}
        {activeTool && (
          <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-3 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <p className="text-[11px] text-neutral-400 leading-relaxed flex-1">
                {activeTool.description || `Configure options for ${activeTool.name}.`}
              </p>
              <button
                type="button"
                onClick={() => setTipTool(activeTool)}
                title={`View visual tip & screenshot for ${activeTool.name}`}
                className="shrink-0 flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 hover:border-sky-500/50 text-[10px] text-sky-300 transition-colors cursor-pointer"
              >
                <HelpCircle className="w-3 h-3" />
                <span>Tip</span>
              </button>
            </div>

            <div className="space-y-2.5">
              {activeTool.params.map((p) => renderParamInput(p))}
            </div>

            {/* On-Demand ONNX AI Runtime & Model Manager */}
            {(activeTool.id === "bg_remove_ai" ||
              activeTool.id === "ai_upscale" ||
              activeTool.id === "ai_autoname") &&
              aiStatus && (() => {
              const selectedMid = String(currentParams.model_id ?? "isnet-general-use");
              const model = aiStatus.models.find((m) => m.id === selectedMid);
              const isOnlineModel = Boolean(model?.online);
              return (
              <div className="rounded-lg border border-neutral-800 bg-neutral-900/90 p-2.5 space-y-2 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1 text-neutral-300 font-medium">
                    <Cpu className="w-3.5 h-3.5 text-sky-400" />
                    <span>
                      {isOnlineModel
                        ? `Cloud API (${model?.id ?? "gemini"})`
                        : aiStatus.runtime_installed
                          ? aiStatus.active_provider ?? "CPU"
                          : "AI Runtime Missing"}
                    </span>
                  </span>
                  {!isOnlineModel && aiStatus.models.some((m) => m.loaded) && (
                    <button
                      onClick={async () => {
                        const next = await unloadAIModels(engine);
                        if (next) onAIStatusUpdated(next);
                      }}
                      title="Unload AI models from RAM/VRAM"
                      className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-[10px] text-neutral-300 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      Unload
                    </button>
                  )}
                </div>

                {isOnlineModel ? (
                  <GeminiKeyBox
                    engine={engine}
                    aiStatus={aiStatus}
                    onUpdated={onAIStatusUpdated}
                  />
                ) : !aiStatus.runtime_installed ? (
                  renderResumableControl({
                    dl: aiStatus.runtime_download,
                    fallbackProgress: aiDownloadProgress["__runtime__"],
                    approxMb: 38,
                    idleLabel: "Install AI Runtime (~35 MB)",
                    idleButtonClass:
                      "bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/50 text-amber-200",
                    busyFallback: installingAI || aiStatus.runtime_installing,
                    onStart: async () => {
                      setInstallingAI(true);
                      setError(null);
                      try {
                        const next = await installAIRuntime(engine, true);
                        onAIStatusUpdated(next);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : String(err));
                      } finally {
                        setInstallingAI(false);
                      }
                    },
                    onPause: async () => {
                      const next = await pauseAIRuntimeInstall(engine);
                      onAIStatusUpdated(next);
                    },
                    onCancel: async () => {
                      const next = await cancelAIRuntimeInstall(engine);
                      onAIStatusUpdated(next);
                    },
                  })
                ) : (() => {
                      if (!model) return null;

                      if (model.downloaded) {
                        const mb = model.disk_bytes > 0
                          ? (model.disk_bytes / (1024 * 1024)).toFixed(1)
                          : model.approx_mb.toFixed(1);
                        return (
                          <div className="flex items-center justify-between gap-2 text-[10px]">
                            <span className="text-emerald-300 truncate">{model.name} ready</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="font-mono text-neutral-400">{mb} MB</span>
                              <button
                                onClick={async () => {
                                  setError(null);
                                  try {
                                    const next = await deleteAIModel(engine, model.id);
                                    onAIStatusUpdated(next);
                                  } catch (err) {
                                    setError(err instanceof Error ? err.message : String(err));
                                  }
                                }}
                                title={`Delete ${model.name} from disk (${mb} MB)`}
                                className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/30 border border-rose-400/40 text-rose-200 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Delete</span>
                              </button>
                            </div>
                          </div>
                        );
                      }

                      return renderResumableControl({
                        dl: model.download,
                        fallbackProgress: aiDownloadProgress[model.id],
                        approxMb: model.approx_mb,
                        idleLabel: `Download ${model.name} (~${model.approx_mb} MB)`,
                        idleButtonClass:
                          "bg-sky-500/20 hover:bg-sky-500/30 border-sky-400/50 text-sky-200",
                        busyFallback: downloadingModelId === model.id,
                        onStart: async () => {
                          setDownloadingModelId(model.id);
                          setError(null);
                          try {
                            const next = await downloadAIModel(engine, model.id);
                            onAIStatusUpdated(next);
                          } catch (err) {
                            setError(err instanceof Error ? err.message : String(err));
                          } finally {
                            setDownloadingModelId(null);
                          }
                        },
                        onPause: async () => {
                          const next = await pauseAIModelDownload(engine, model.id);
                          onAIStatusUpdated(next);
                        },
                        onCancel: async () => {
                          const next = await cancelAIModelDownload(engine, model.id);
                          onAIStatusUpdated(next);
                        },
                      });
                    })()}

                {aiStatus.runtime_error && !isOnlineModel && (
                  <p className="text-[10px] text-rose-300 break-words">{aiStatus.runtime_error}</p>
                )}
              </div>
              );
            })()}

            <div className="flex gap-1.5 pt-1">
              {activeTool.supports_preview && (
                <button
                  onClick={() => void handleExecuteTool(true)}
                  disabled={disabled}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40 text-xs font-medium text-neutral-200 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5 text-sky-400" />
                  <span>Preview</span>
                </button>
              )}
              <button
                onClick={() => void handleExecuteTool(false)}
                disabled={disabled}
                className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-xs font-semibold text-neutral-950 cursor-pointer"
              >
                {runningTool ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                <span>
                  {activeTool.id === "ai_autoname"
                    ? "Auto-Name"
                    : activeTool.modifies_canvas
                      ? "Apply"
                      : "Extract"}
                </span>
              </button>
            </div>

            {(hasPreview || overlays.length > 0) && (
              <button
                onClick={onExitPreview}
                className="w-full py-1.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-sky-500/35 text-[11px] font-medium text-sky-300 cursor-pointer"
              >
                Exit Preview (Esc)
              </button>
            )}
          </div>
        )}

        {/* Clickable Preview Items List + AI Auto-Name All */}
        {separatedItems.length > 0 && hasPreview && (() => {
          const captionModels = (aiStatus?.models ?? []).filter((m) => m.category === "caption");
          return (
          <div className="rounded-xl border border-neutral-800 bg-neutral-950/75 p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-neutral-300">
                Detected Items ({separatedItems.length})
              </span>
              <button
                onClick={async () => {
                  if (!activeEntry || !engine.ready) return;
                  setAutoNamingAll(true);
                  setError(null);
                  try {
                    const src = await entryToImageB64IfNeeded(activeEntry, engine);
                    const res = await requestAIAutoName(engine, {
                      path: activeEntry.originPath ?? src.path,
                      image_b64: src.image_b64,
                      model_id: captionModelId,
                      gemini_model: aiStatus?.gemini_model,
                      regions: separatedItems.map((it) => ({
                        id: it.id,
                        x0: it.x0,
                        y0: it.y0,
                        x1: it.x1,
                        y1: it.y1,
                      })),
                    });
                    if (res.items) {
                      const mapped: Record<string, string> = {};
                      for (const [id, info] of Object.entries(res.items)) {
                        mapped[id] = info.name;
                      }
                      onApplyAutoNames(mapped);
                    }
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                  } finally {
                    setAutoNamingAll(false);
                  }
                }}
                disabled={!engine.ready || autoNamingAll}
                title="Uses the selected Caption Model to name all detected items"
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-[10px] font-medium text-indigo-200 cursor-pointer disabled:opacity-45"
              >
                {autoNamingAll ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Sparkles className="w-3 h-3" />
                )}
                <span>{autoNamingAll ? "Naming..." : "AI Auto-Name"}</span>
              </button>
            </div>
            {captionModels.length > 0 && onChangeCaptionModel && (
              <>
                <select
                  value={captionModelId}
                  onChange={(e) => onChangeCaptionModel(e.target.value)}
                  aria-label="Caption Model"
                  className="w-full rounded-md bg-neutral-900 border border-neutral-800 px-2 py-1 text-[10px] text-neutral-200 focus:outline-none focus:border-sky-500"
                >
                  {captionModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {formatAIModelLabel(m, aiStatus)}
                    </option>
                  ))}
                </select>
                {captionModelId === "gemini-flash-latest" && aiStatus && (
                  <GeminiKeyBox
                    engine={engine}
                    aiStatus={aiStatus}
                    onUpdated={onAIStatusUpdated}
                    compact
                  />
                )}
              </>
            )}
            <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto">
              {separatedItems.map((it, idx) => {
                const labelName = customNames[it.id] || it.default_name;
                return (
                  <button
                    key={it.id}
                    onClick={() =>
                      onInspectItem(
                        idx,
                        String(currentParams.output_format ?? "png"),
                        Number(currentParams.output_quality ?? 92),
                      )
                    }
                    className="px-2 py-1 rounded bg-neutral-900 hover:bg-sky-500/20 border border-neutral-800 hover:border-sky-400/50 text-[10px] font-mono text-neutral-200 cursor-pointer truncate max-w-[130px]"
                    title={`#${it.index} ${labelName}`}
                  >
                    #{it.index} {labelName}
                  </button>
                );
              })}
            </div>
          </div>
          );
        })()}

        {/* Tool Execution Summary + Multi-Pane Extraction Loader */}
        {lastResult && (
          <div className="rounded-xl border border-neutral-800 bg-neutral-950/75 p-3 space-y-2 text-[11px]">
            <p className="text-emerald-300 font-medium leading-snug">{lastResult.summary}</p>
            {lastResult.output_paths.length > 0 && (
              <>
                <div className="max-h-24 overflow-y-auto space-y-0.5 text-[10px] font-mono text-neutral-400">
                  {lastResult.output_paths.slice(0, 12).map((p) => (
                    <div key={p} className="truncate" title={p}>
                      • {p.split(/[\\/]/).pop()}
                    </div>
                  ))}
                  {lastResult.output_paths.length > 12 && (
                    <div className="text-neutral-500">
                      +{lastResult.output_paths.length - 12} more files
                    </div>
                  )}
                </div>
                <button
                  onClick={() => onOpenExtractedPaths(lastResult.output_paths)}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-indigo-200 text-xs font-medium cursor-pointer"
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  <span>Open First {Math.min(6, lastResult.output_paths.length)} in Split View</span>
                </button>
              </>
            )}
          </div>
        )}

        {error && (
          <div className="p-2.5 rounded-lg bg-rose-950/80 border border-rose-800 text-[11px] text-rose-200 break-words">
            {error}
          </div>
        )}

        {pluginErrorEntries.length > 0 && (
          <div className="p-2.5 rounded-lg bg-rose-950/70 border border-rose-800 text-[10px] text-rose-200 space-y-1">
            <div className="font-semibold">Plugin Load Errors:</div>
            {pluginErrorEntries.map(([file, trace]) => (
              <div key={file} className="font-mono whitespace-pre-wrap break-words opacity-90">
                [{file}] {trace.split("\n").slice(-3).join(" ")}
              </div>
            ))}
          </div>
        )}
      </div>
      )}

      <ToolTipModal tool={tipTool} onClose={() => setTipTool(null)} />
    </aside>
  );
}
