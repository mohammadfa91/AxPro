import { getCurrentWindow } from "@tauri-apps/api/window";
import { Columns2, Minus, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { ImageEntry } from "../api/axpro";
import { isTauriRuntime } from "../api/axpro";

interface TitleBarProps {
  activeEntry: ImageEntry | null;
  studioOpen: boolean;
  curtainMode: boolean;
  isDirty?: boolean;
  appVersion?: string;
  updateAvailable?: boolean;
  latestVersion?: string;
  selectedTabCount?: number;
  onMergeSelectedTabs?: () => void;
  onClearTabSelection?: () => void;
  onOpenUpdateModal?: () => void;
}

function RestoreWindowIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      className={className}
    >
      <rect x="3" y="5" width="8" height="8" rx="1" />
      <path d="M5 5V3.5A.5.5 0 0 1 5.5 3H12.5A.5.5 0 0 1 13 3.5V10.5A.5.5 0 0 1 12.5 11H11" />
    </svg>
  );
}

export function TitleBar({
  activeEntry,
  studioOpen,
  curtainMode,
  isDirty = false,
  appVersion,
  updateAvailable = false,
  latestVersion,
  selectedTabCount = 0,
  onMergeSelectedTabs,
  onClearTabSelection,
  onOpenUpdateModal,
}: TitleBarProps) {
  const inTauri = isTauriRuntime();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!inTauri) return;
    const win = getCurrentWindow();
    let active = true;
    let unlisten: (() => void) | null = null;

    const syncMax = () => {
      win
        .isMaximized()
        .then((val) => {
          if (active) setMaximized(val);
        })
        .catch(() => {});
    };

    syncMax();
    win
      .onResized(() => {
        syncMax();
      })
      .then((fn) => {
        if (active) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, [inTauri]);

  return (
    <div className="h-8 shrink-0 bg-neutral-950 border-b border-neutral-800/90 flex items-center justify-between select-none">
      {/* Left: Draggable brand/title + clickable update/version pill outside drag-region */}
      <div className="flex items-center gap-2 px-3 min-w-0 h-full">
        <div
          data-tauri-drag-region
          className="flex items-center gap-2 min-w-0 h-full"
        >
          <img
            src="/axpro-icon.png"
            alt="AxPro"
            data-tauri-drag-region
            className="w-4 h-4 object-contain shrink-0 pointer-events-none"
          />
          <span
            data-tauri-drag-region
            className="text-[11px] font-semibold tracking-wide text-neutral-200 shrink-0"
          >
            AxPro
          </span>

          {selectedTabCount > 1 && onMergeSelectedTabs ? null : activeEntry ? (
            <>
              <span data-tauri-drag-region className="text-neutral-700">
                —
              </span>
              <span
                data-tauri-drag-region
                className="text-[11px] text-neutral-300 truncate max-w-[340px]"
              >
                {activeEntry.name}
              </span>
              {isDirty && (
                <span
                  title="Unsaved edits in active pane"
                  className="w-2 h-2 rounded-full bg-amber-400 shrink-0"
                />
              )}
            </>
          ) : null}
        </div>

        {selectedTabCount > 1 && onMergeSelectedTabs && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onMergeSelectedTabs}
              title={`Merge ${selectedTabCount} selected tabs into split panes (up to 6 per tab)`}
              className="px-2.5 py-0.5 rounded-full bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/50 text-sky-200 text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Columns2 className="w-3 h-3 text-sky-400" />
              <span>Merge {selectedTabCount} Tabs as Panes</span>
            </button>
            {onClearTabSelection && (
              <button
                type="button"
                onClick={onClearTabSelection}
                title="Clear tab selection (Esc)"
                className="p-0.5 rounded-full hover:bg-neutral-800 text-neutral-400 hover:text-neutral-200 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}

        {studioOpen && (
          <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[9px] font-medium text-sky-300 uppercase tracking-wider shrink-0">
            Edit Mode
          </span>
        )}
        {curtainMode && (
          <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-400/30 text-[9px] font-medium text-indigo-300 uppercase tracking-wider shrink-0">
            Compare
          </span>
        )}
        {onOpenUpdateModal && updateAvailable && latestVersion && (
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={onOpenUpdateModal}
            title={`AxPro v${latestVersion} available — click to download & install`}
            className="px-2 py-0.5 rounded-full bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/50 text-[10px] font-medium text-sky-300 cursor-pointer shrink-0 transition-colors"
          >
            Update v{latestVersion}
          </button>
        )}
        {onOpenUpdateModal && !updateAvailable && appVersion && (
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={onOpenUpdateModal}
            title="Check for AxPro updates"
            className="px-1.5 py-0.5 rounded border border-transparent hover:border-neutral-700 hover:bg-neutral-900 text-[10px] font-mono text-neutral-400 hover:text-neutral-200 cursor-pointer shrink-0 transition-colors"
          >
            v{appVersion}
          </button>
        )}
      </div>

      {/* Flexible Drag Handle */}
      <div data-tauri-drag-region className="flex-1 h-full" />

      {/* Right: Window Caption Controls */}
      {inTauri && (
        <div className="flex items-center h-full shrink-0">
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => void getCurrentWindow().minimize()}
            title="Minimize"
            aria-label="Minimize window"
            className="w-11 h-full flex items-center justify-center text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100 transition-colors cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => void getCurrentWindow().toggleMaximize()}
            title={maximized ? "Restore Down" : "Maximize"}
            aria-label={maximized ? "Restore window" : "Maximize window"}
            className="w-11 h-full flex items-center justify-center text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100 transition-colors cursor-pointer"
          >
            {maximized ? (
              <RestoreWindowIcon className="w-3 h-3" />
            ) : (
              <Square className="w-3 h-3" />
            )}
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => void getCurrentWindow().close()}
            title="Close"
            aria-label="Close window"
            className="w-11 h-full flex items-center justify-center text-neutral-400 hover:bg-rose-600 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
