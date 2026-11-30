import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { EngineStatus, ImageEntry } from "../api/axpro";
import { isTauriRuntime } from "../api/axpro";

interface TitleBarProps {
  activeEntry: ImageEntry | null;
  engine: EngineStatus;
  studioOpen: boolean;
  curtainMode: boolean;
  isDirty?: boolean;
  appVersion?: string;
  updateAvailable?: boolean;
  latestVersion?: string;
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
  engine,
  studioOpen,
  curtainMode,
  isDirty = false,
  appVersion,
  updateAvailable = false,
  latestVersion,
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
    <div
      data-tauri-drag-region
      className="h-8 shrink-0 bg-neutral-950 border-b border-neutral-800/90 flex items-center justify-between select-none"
    >
      {/* Left: Brand & Active Document Title (all pointer-events-none so entire strip drags cleanly) */}
      <div
        data-tauri-drag-region
        className="flex items-center gap-2 px-3 min-w-0 pointer-events-none"
      >
        <img
          src="/axpro-icon.png"
          alt="AxPro"
          className="w-4 h-4 object-contain shrink-0"
        />
        <span className="text-[11px] font-semibold tracking-wide text-neutral-200 shrink-0">
          AxPro
        </span>

        {activeEntry && (
          <>
            <span className="text-neutral-700">—</span>
            <span className="text-[11px] text-neutral-300 truncate max-w-[340px]">
              {activeEntry.name}
            </span>
            {isDirty && (
              <span
                title="Unsaved edits in active pane"
                className="w-2 h-2 rounded-full bg-amber-400 shrink-0"
              />
            )}
          </>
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
        {!engine.ready && !engine.error && (
          <span className="text-[10px] text-amber-300/90 shrink-0">
            Starting Engine...
          </span>
        )}
        {!engine.ready && engine.error && (
          <span
            title={engine.error}
            className="text-[10px] text-neutral-400 shrink-0"
          >
            AI Engine Off
          </span>
        )}
        {onOpenUpdateModal && updateAvailable && latestVersion && (
          <button
            type="button"
            onClick={onOpenUpdateModal}
            title={`AxPro v${latestVersion} available — click to download & install`}
            className="pointer-events-auto px-2 py-0.5 rounded-full bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/50 text-[10px] font-medium text-sky-300 cursor-pointer shrink-0 transition-colors"
          >
            Update v{latestVersion}
          </button>
        )}
        {onOpenUpdateModal && !updateAvailable && appVersion && (
          <button
            type="button"
            onClick={onOpenUpdateModal}
            title="Check for AxPro updates"
            className="pointer-events-auto text-[10px] font-mono text-neutral-500 hover:text-neutral-300 cursor-pointer shrink-0"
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
            onClick={() => void getCurrentWindow().minimize()}
            title="Minimize"
            aria-label="Minimize window"
            className="w-11 h-full flex items-center justify-center text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100 transition-colors cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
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
