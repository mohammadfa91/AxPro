import {
  Check,
  Copy,
  Cpu,
  ExternalLink,
  HardDrive,
  Keyboard,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { AIStatusResponse, EngineHealth, EngineStatus } from "../api/axpro";
import {
  AXPRO_GITHUB_REPO_URL,
  deleteAIModel,
  fetchEngineHealth,
  openExternalUrl,
} from "../api/axpro";
import { GeminiKeyBox } from "./GeminiKeyBox";

interface DiagnosticsModalProps {
  open: boolean;
  engine: EngineStatus;
  aiStatus: AIStatusResponse | null;
  pluginsDir: string;
  pluginErrors: Record<string, string>;
  appVersion?: string;
  updateAvailable?: boolean;
  latestVersion?: string;
  onCheckUpdates?: () => void;
  onAIStatusUpdated?: (next: AIStatusResponse) => void;
  onClose: () => void;
}

const SHORTCUTS: [string, string][] = [
  ["Left / Right", "Previous / Next image in folder"],
  ["Wheel / + / -", "Zoom anchored at cursor"],
  ["1 / 0 / F", "100% actual size / Fit to pane"],
  ["S", "Toggle Sync Pan & Zoom (fits & centers all panes)"],
  ["B", "Before / After Curtain Compare (Pane A vs B)"],
  ["C", "Cycle backdrop (Dark/Light Checker, Black, White)"],
  ["E", "Toggle Edit / Studio Mode"],
  ["O / T", "Shapes tool / Text tool (Edit Mode)"],
  ["Ctrl+O", "Open single or multiple images (side by side)"],
  ["Ctrl+Shift+O", "Open folder"],
  ["Ctrl+S / Ctrl+Shift+S", "Save / Save As & Convert Format"],
  ["Ctrl+B", "Batch Convert, Resize & Presets"],
  ["Ctrl+Z / Ctrl+Y", "Undo / Redo in Studio Mode"],
  ["Ctrl+C / Ctrl+V", "Copy RGBA image / Paste image from clipboard"],
  ["Ctrl+,", "Open Settings"],
  ["Esc", "Exit Preview Mode or close modal"],
];

export function DiagnosticsModal({
  open,
  engine,
  aiStatus,
  pluginsDir,
  pluginErrors,
  appVersion,
  updateAvailable = false,
  latestVersion,
  onCheckUpdates,
  onAIStatusUpdated,
  onClose,
}: DiagnosticsModalProps) {
  const [health, setHealth] = useState<EngineHealth | null>(null);
  const [copiedReg, setCopiedReg] = useState(false);
  const [deletingModelId, setDeletingModelId] = useState<string | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !engine.ready) return;
    fetchEngineHealth(engine).then(setHealth).catch(() => {});
  }, [open, engine]);

  if (!open) return null;

  const winAssocCmd = `powershell -ExecutionPolicy Bypass -File scripts\\register_windows_open_with.ps1`;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[94vw] max-w-3xl max-h-[86vh] rounded-2xl border border-neutral-800 bg-neutral-900 shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="h-12 shrink-0 px-4 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-neutral-100">
              Keyboard Shortcuts, Windows Setup & Diagnostics
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {/* Shortcuts */}
          <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-3 space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
              Keyboard Shortcuts
            </h3>
            <div className="space-y-1.5">
              {SHORTCUTS.map(([keys, desc]) => (
                <div key={keys} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-neutral-300">{desc}</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-neutral-900 border border-neutral-800 font-mono text-[10px] text-sky-300 shrink-0">
                    {keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>

          {/* Engine Diagnostics & Windows Context Menu */}
          <div className="space-y-3">
            <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                <Cpu className="w-3.5 h-3.5 text-emerald-400" />
                <span>Engine Diagnostics</span>
              </div>
              <div className="space-y-1.5 text-[11px]">
                <div className="flex justify-between items-center gap-2">
                  <span className="text-neutral-400">AxPro App Version</span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-neutral-200">v{appVersion ?? "0.1.5"}</span>
                    <button
                      type="button"
                      onClick={() => void openExternalUrl(AXPRO_GITHUB_REPO_URL)}
                      title="Open AxPro GitHub repository"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-[10px] font-medium text-neutral-200 cursor-pointer"
                    >
                      <ExternalLink className="w-2.5 h-2.5" />
                      <span>GitHub</span>
                    </button>
                    {onCheckUpdates && (
                      <button
                        type="button"
                        onClick={onCheckUpdates}
                        className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                          updateAvailable && latestVersion
                            ? "bg-sky-500 hover:bg-sky-400 text-neutral-950"
                            : "bg-neutral-800 hover:bg-neutral-700 text-neutral-200"
                        }`}
                      >
                        {updateAvailable && latestVersion
                          ? `Update v${latestVersion}`
                          : "Check Updates"}
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-400">Sidecar Status</span>
                  <span className={engine.ready ? "text-emerald-400 font-medium" : "text-rose-300"}>
                    {engine.ready ? `Online (127.0.0.1:${engine.port})` : engine.error ?? "Booting"}
                  </span>
                </div>
                {health && (
                  <>
                    <div className="flex justify-between">
                      <span className="text-neutral-400">Engine Version / PID</span>
                      <span className="font-mono text-neutral-200">
                        v{health.version} (PID {health.pid})
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-neutral-400 shrink-0">Active Codecs</span>
                      <span className="font-mono text-sky-300 text-right">
                        {health.codecs.join(", ")}
                      </span>
                    </div>
                  </>
                )}
                {aiStatus && (
                  <div className="flex justify-between gap-2">
                    <span className="text-neutral-400 shrink-0">AI Runtime</span>
                    <span className="font-mono text-neutral-200 text-right">
                      {aiStatus.runtime_installed
                        ? `${aiStatus.active_provider} (${aiStatus.runtime_version})`
                        : "Not installed (on-demand)"}
                    </span>
                  </div>
                )}
                <div className="pt-1 border-t border-neutral-800/80">
                  <div className="text-neutral-400 mb-0.5">Hot-Reload Plugins Folder</div>
                  <div className="font-mono text-[10px] text-neutral-300 break-all">
                    {pluginsDir || "engine/plugins"}
                  </div>
                </div>
                {Object.keys(pluginErrors).length > 0 && (
                  <div className="p-2 rounded bg-rose-950/60 border border-rose-800 text-[10px] text-rose-200">
                    {Object.keys(pluginErrors).length} plugin error(s) — check Studio panel.
                  </div>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                <Terminal className="w-3.5 h-3.5 text-amber-400" />
                <span>Windows Explorer &ldquo;Open With&rdquo;</span>
              </div>
              <p className="text-[11px] text-neutral-400 leading-relaxed">
                Register AxPro in your user-level right-click menu (no admin needed) from{" "}
                <code className="text-neutral-300">E:\Project\AxPro</code>:
              </p>
              <div className="flex items-center gap-1.5">
                <code className="flex-1 p-2 rounded bg-neutral-900 border border-neutral-800 text-[10px] font-mono text-neutral-200 truncate">
                  {winAssocCmd}
                </code>
                <button
                  onClick={async () => {
                    await navigator.clipboard.writeText(winAssocCmd);
                    setCopiedReg(true);
                    setTimeout(() => setCopiedReg(false), 1500);
                  }}
                  className="p-2 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-200 cursor-pointer"
                  title="Copy PowerShell command"
                >
                  {copiedReg ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            {aiStatus && (
              <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                    <HardDrive className="w-3.5 h-3.5 text-sky-400" />
                    <span>Installed AI Models</span>
                  </div>
                  <span className="font-mono text-[10px] text-neutral-400">
                    {(
                      aiStatus.models.reduce((acc, m) => acc + (m.disk_bytes || 0), 0) /
                      (1024 * 1024)
                    ).toFixed(1)}{" "}
                    MB used
                  </span>
                </div>
                <div className="text-[10px] font-mono text-neutral-400 break-all">
                  {aiStatus.models_dir}
                </div>
                {onAIStatusUpdated && (
                  <div className="rounded-lg bg-neutral-900/90 border border-neutral-800/80 px-2.5 py-2">
                    <GeminiKeyBox
                      engine={engine}
                      aiStatus={aiStatus}
                      onUpdated={onAIStatusUpdated}
                      compact
                    />
                  </div>
                )}
                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                  {aiStatus.models.map((m) => {
                    const sizeMb = m.downloaded
                      ? (m.disk_bytes / (1024 * 1024)).toFixed(1)
                      : m.approx_mb.toFixed(1);
                    return (
                      <div
                        key={m.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-neutral-900/90 border border-neutral-800/80 px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="text-neutral-200 font-medium truncate">{m.name}</div>
                          <div className="text-[10px] text-neutral-500 font-mono">
                            {m.online
                              ? m.downloaded
                                ? "Online API · API key ready"
                                : "Online API · API key needed"
                              : m.downloaded
                                ? `Installed · ${sizeMb} MB`
                                : `Not downloaded (~${sizeMb} MB)`}
                          </div>
                        </div>
                        {m.downloaded && !m.online && (
                          <button
                            disabled={!engine.ready || deletingModelId === m.id}
                            onClick={async () => {
                              setDeletingModelId(m.id);
                              setModelError(null);
                              try {
                                const next = await deleteAIModel(engine, m.id);
                                onAIStatusUpdated?.(next);
                              } catch (err) {
                                setModelError(err instanceof Error ? err.message : String(err));
                              } finally {
                                setDeletingModelId(null);
                              }
                            }}
                            className="shrink-0 flex items-center gap-1 px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/30 border border-rose-400/40 text-[10px] text-rose-200 cursor-pointer disabled:opacity-45"
                            title={`Delete ${m.name} from disk`}
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{deletingModelId === m.id ? "Deleting..." : "Delete"}</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                {modelError && <p className="text-[10px] text-rose-300 break-words">{modelError}</p>}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
