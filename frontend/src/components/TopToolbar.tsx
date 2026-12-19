import {
  Check,
  ClipboardCopy,
  Columns2,
  FileDown,
  FilePlus2,
  FolderOpen,
  Grid2x2,
  Grid2x2Check,
  HelpCircle,
  ImagePlus,
  Layers,
  Link2,
  Maximize2,
  Rows2,
  Save,
  Settings,
  SlidersHorizontal,
  SplitSquareHorizontal,
  Square,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { BackdropMode, EngineStatus, ImageEntry, ImageInfo, LayoutMode } from "../api/axpro";
import { formatBytes } from "../api/axpro";

interface TopToolbarProps {
  activeEntry: ImageEntry | null;
  imageInfo: ImageInfo | null;
  naturalSize: { width: number; height: number } | null;
  zoom: number;
  fitMode: boolean;
  backdrop: BackdropMode;
  layout: LayoutMode;
  syncPanZoom: boolean;
  curtainMode: boolean;
  canCurtain: boolean;
  engine: EngineStatus;
  studioOpen: boolean;
  batchRunning: boolean;
  copySuccess: boolean;
  saveSuccess?: boolean;
  isDirty?: boolean;
  onNewFile: () => void;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onOpenBatch: () => void;
  onOpenSettings: () => void;
  onOpenHelp: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomActual: () => void;
  onZoomFit: () => void;
  onCycleBackdrop: () => void;
  onSetLayout: (layout: LayoutMode) => void;
  onToggleSync: () => void;
  onToggleCurtain: () => void;
  onCopyImage: () => void;
  onToggleStudio: () => void;
}

const BACKDROP_LABELS: Record<BackdropMode, string> = {
  "checker-dark": "Dark Checker",
  "checker-light": "Light Checker",
  "solid-black": "Black Matte",
  "solid-white": "White Matte",
};

function Grid3x2Icon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
      <path d="M15 4v16" />
      <path d="M3 12h18" />
    </svg>
  );
}

export function TopToolbar({
  activeEntry,
  imageInfo,
  naturalSize,
  zoom,
  fitMode,
  backdrop,
  layout,
  syncPanZoom,
  curtainMode,
  canCurtain,
  engine,
  studioOpen,
  batchRunning,
  copySuccess,
  saveSuccess = false,
  isDirty = false,
  onNewFile,
  onOpenFile,
  onOpenFolder,
  onSave,
  onSaveAs,
  onOpenBatch,
  onOpenSettings,
  onOpenHelp,
  onZoomIn,
  onZoomOut,
  onZoomActual,
  onZoomFit,
  onCycleBackdrop,
  onSetLayout,
  onToggleSync,
  onToggleCurtain,
  onCopyImage,
  onToggleStudio,
}: TopToolbarProps) {
  const dims =
    naturalSize ?? (imageInfo ? { width: imageInfo.width, height: imageInfo.height } : null);
  const fmtLabel = imageInfo?.format ?? activeEntry?.ext.toUpperCase();

  return (
    <header className="h-11 shrink-0 border-b border-neutral-800 bg-neutral-900/95 px-3 flex items-center justify-between gap-2 overflow-x-auto">
      {/* Left: New / Open / Save + File metadata */}
      <div className="flex items-center gap-1 min-w-0">
        <button
          onClick={onNewFile}
          title="New Blank Image (Ctrl+N)"
          className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-neutral-200 hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
        >
          <FilePlus2 className="w-3.5 h-3.5 text-emerald-400" />
          <span>New</span>
        </button>

        <button
          onClick={onOpenFile}
          title="Open 1 Image or Multi-Select Side-by-Side (Ctrl+O)"
          className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-neutral-200 hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
        >
          <ImagePlus className="w-3.5 h-3.5 text-sky-400" />
          <span>Open</span>
        </button>

        <button
          onClick={onOpenFolder}
          title="Open Folder (Ctrl+Shift+O)"
          className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-neutral-300 hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
        >
          <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
          <span className="hidden xl:inline">Folder</span>
        </button>

        <button
          onClick={onOpenBatch}
          title="Batch Convert, Resize & Presets (Ctrl+B)"
          className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer shrink-0 ${
            batchRunning
              ? "bg-sky-500/20 text-sky-300"
              : "text-neutral-300 hover:bg-neutral-800"
          }`}
        >
          <Layers className="w-3.5 h-3.5 text-cyan-400" />
          <span className="hidden lg:inline">{batchRunning ? "Batch..." : "Batch"}</span>
        </button>

        {activeEntry && (
          <>
            <button
              onClick={onSave}
              title="Save (Ctrl+S)"
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                saveSuccess
                  ? "bg-emerald-500/20 text-emerald-300"
                  : isDirty
                    ? "bg-sky-500/15 text-sky-300 hover:bg-sky-500/25"
                    : "text-neutral-200 hover:bg-neutral-800"
              }`}
            >
              {saveSuccess ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Save className="w-3.5 h-3.5 text-sky-400" />
              )}
              <span className="hidden md:inline">{saveSuccess ? "Saved" : "Save"}</span>
            </button>

            <button
              onClick={onSaveAs}
              title="Save As / Convert Format (Ctrl+Shift+S)"
              className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-emerald-300 hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Save As</span>
            </button>
          </>
        )}

        {activeEntry && (
          <div className="ml-1 pl-2 border-l border-neutral-800 flex items-center gap-1.5 min-w-0">
            <span className="text-xs font-medium text-neutral-200 truncate max-w-[160px]">
              {activeEntry.name}
            </span>
            {dims && (
              <span className="text-[11px] font-mono text-neutral-400 shrink-0">
                {dims.width}×{dims.height}
              </span>
            )}
            {fmtLabel && (
              <span className="px-1.5 py-0.5 rounded bg-neutral-800 text-[10px] font-mono text-neutral-300 shrink-0">
                {fmtLabel}
              </span>
            )}
            {activeEntry.size_bytes > 0 && (
              <span className="text-[11px] text-neutral-500 shrink-0 hidden 2xl:inline">
                {formatBytes(activeEntry.size_bytes)}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Right: Split Layout + Sync + Curtain + Zoom + Backdrop + Copy + Engine + Studio */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Split Layout Switcher */}
        <div className="flex items-center bg-neutral-950/70 border border-neutral-800 rounded-md p-0.5">
          {(
            [
              { id: "1", icon: Square, label: "Single View" },
              { id: "2h", icon: Columns2, label: "2-Up Side by Side" },
              { id: "2v", icon: Rows2, label: "2-Up Stacked" },
              { id: "4", icon: Grid2x2, label: "4-Up Grid (2×2)" },
              { id: "6", icon: Grid3x2Icon, label: "6-Up Grid (2×3)" },
            ] as const
          ).map(({ id, icon: Icon, label }) => (
            <button
              key={id}
              onClick={() => onSetLayout(id)}
              title={label}
              className={`p-1 rounded transition-colors cursor-pointer ${
                layout === id
                  ? "bg-sky-500/20 text-sky-300"
                  : "text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          ))}
        </div>

        {/* Sync Pan/Zoom & Curtain Compare */}
        {layout !== "1" && (
          <button
            onClick={onToggleSync}
            title="Synchronize Pan & Zoom across panes (S)"
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
              syncPanZoom
                ? "bg-sky-500/20 border-sky-500/40 text-sky-300"
                : "bg-neutral-950/60 border-neutral-800 text-neutral-400 hover:text-neutral-200"
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Sync</span>
          </button>
        )}

        <button
          onClick={onToggleCurtain}
          disabled={!canCurtain}
          title={
            canCurtain
              ? "Before / After Curtain Compare Pane A vs Pane B (B)"
              : "Load images into Pane A & Pane B to use Curtain Compare"
          }
          className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
            curtainMode
              ? "bg-indigo-500/25 border-indigo-400/50 text-indigo-200"
              : "bg-neutral-950/60 border-neutral-800 text-neutral-400 hover:text-neutral-200"
          }`}
        >
          <SplitSquareHorizontal className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">Curtain</span>
        </button>

        {activeEntry && (
          <>
            <div className="flex items-center bg-neutral-950/70 border border-neutral-800 rounded-md p-0.5">
              <button
                onClick={onZoomOut}
                title="Zoom Out (-)"
                className="p-1 rounded hover:bg-neutral-800 text-neutral-300 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={onZoomActual}
                title="Actual Size 100% (1)"
                className="px-1.5 py-0.5 text-[11px] font-mono text-neutral-200 hover:bg-neutral-800 rounded min-w-[46px] text-center cursor-pointer"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                onClick={onZoomIn}
                title="Zoom In (+)"
                className="p-1 rounded hover:bg-neutral-800 text-neutral-300 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={onZoomFit}
                title="Fit to Window (0 / F)"
                className={`px-1.5 py-0.5 text-[11px] rounded ml-0.5 flex items-center gap-1 cursor-pointer ${
                  fitMode
                    ? "bg-sky-500/20 text-sky-300"
                    : "text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200"
                }`}
              >
                <Maximize2 className="w-3 h-3" />
                <span className="hidden xl:inline">Fit</span>
              </button>
            </div>

            <button
              onClick={onCycleBackdrop}
              title={`Backdrop: ${BACKDROP_LABELS[backdrop]} (C)`}
              className="p-1.5 rounded-md text-neutral-300 hover:bg-neutral-800 transition-colors cursor-pointer"
            >
              <Grid2x2Check className="w-3.5 h-3.5 text-neutral-400" />
            </button>

            <button
              onClick={onCopyImage}
              title="Copy RGBA Image to Clipboard (Ctrl+C)"
              className="flex items-center gap-1 px-2 py-1 rounded-md text-xs text-neutral-300 hover:bg-neutral-800 transition-colors cursor-pointer"
            >
              <ClipboardCopy className="w-3.5 h-3.5 text-neutral-400" />
              {copySuccess && <span className="text-[11px] text-emerald-400">Copied</span>}
            </button>
          </>
        )}

        <div
          title={
            engine.ready
              ? `Python AI & Plugin engine ready on port ${engine.port}`
              : engine.error
                ? `Running in Local Native Mode (${engine.error})`
                : "Checking optional Python engine..."
          }
          className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-neutral-950/60 border border-neutral-800 text-[11px] text-neutral-400"
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              engine.ready
                ? "bg-emerald-400"
                : engine.error
                  ? "bg-neutral-500"
                  : "bg-amber-400 animate-pulse"
            }`}
          />
          <span className="hidden 2xl:inline">
            {engine.ready ? "Engine" : engine.error ? "Local" : "Init"}
          </span>
        </div>

        <button
          onClick={onToggleStudio}
          title="Toggle Edit / Studio Mode (E)"
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
            studioOpen
              ? "bg-sky-500 text-neutral-950"
              : "bg-neutral-800 text-neutral-200 hover:bg-neutral-700"
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Studio</span>
        </button>

        <button
          onClick={onOpenSettings}
          title="Settings (Ctrl+,)"
          aria-label="Settings"
          className="p-1.5 rounded-md text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800 transition-colors cursor-pointer"
        >
          <Settings className="w-4 h-4" />
        </button>

        <button
          onClick={onOpenHelp}
          title="Shortcuts, Windows Open-With & Diagnostics (F1)"
          className="p-1.5 rounded-md text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800 transition-colors cursor-pointer"
        >
          <HelpCircle className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
}
