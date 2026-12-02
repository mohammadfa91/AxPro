import { listen } from "@tauri-apps/api/event";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FolderDown,
  RefreshCw,
  Rocket,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { UpdateCheckResult, UpdateDownloadProgress } from "../api/axpro";
import {
  AXPRO_GITHUB_RELEASES_URL,
  downloadAndLaunchUpdate,
  openExternalUrl,
} from "../api/axpro";

interface UpdateModalProps {
  open: boolean;
  appVersion: string;
  updateInfo: UpdateCheckResult | null;
  checking: boolean;
  checkError: string | null;
  onCheckNow: () => Promise<void>;
  onClose: () => void;
}

function formatMb(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function UpdateModal({
  open,
  appVersion,
  updateInfo,
  checking,
  checkError,
  onCheckNow,
  onClose,
}: UpdateModalProps) {
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<UpdateDownloadProgress | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    let unlisten: (() => void) | null = null;
    listen<UpdateDownloadProgress>("axpro://update-progress", (ev) => {
      if (!active) return;
      setProgress(ev.payload);
      if (ev.payload.status === "completed" && ev.payload.saved_path) {
        setSavedPath(ev.payload.saved_path);
      } else if (ev.payload.status === "error" && ev.payload.error) {
        setDownloadError(ev.payload.error);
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
  }, [open]);

  if (!open) return null;

  const hasInstaller = Boolean(updateInfo?.asset_url && updateInfo?.asset_name);

  const startDownload = async (launchAfter: boolean) => {
    if (!updateInfo?.asset_url || !updateInfo?.asset_name || downloading) return;
    setDownloading(true);
    setDownloadError(null);
    setSavedPath(null);
    setProgress({
      downloaded: 0,
      total: updateInfo.asset_size,
      percent: 0,
      status: "downloading",
      saved_path: null,
      error: null,
    });
    try {
      const path = await downloadAndLaunchUpdate(
        updateInfo.asset_url,
        updateInfo.asset_name,
        launchAfter,
      );
      setSavedPath(path);
    } catch (err) {
      setDownloadError(String(err));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[92vw] max-w-lg rounded-2xl border border-neutral-800 bg-neutral-900 shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="h-12 px-4 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-neutral-100">AxPro Updates</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 text-xs">
          <div className="rounded-xl border border-neutral-800 bg-neutral-950/70 p-3 flex items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="text-neutral-400">
                Installed: <span className="font-mono text-neutral-200">v{appVersion}</span>
              </div>
              {updateInfo && (
                <div className="text-neutral-400">
                  Latest GitHub Release:{" "}
                  <span
                    className={`font-mono font-semibold ${
                      updateInfo.update_available ? "text-sky-300" : "text-emerald-400"
                    }`}
                  >
                    v{updateInfo.latest_version}
                  </span>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={checking || downloading}
              onClick={() => void onCheckNow()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-200 font-medium cursor-pointer disabled:opacity-40 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />
              <span>{checking ? "Checking..." : "Check Now"}</span>
            </button>
          </div>

          {checkError && (
            <div className="p-2.5 rounded-lg bg-rose-950/60 border border-rose-800/80 text-rose-200">
              {checkError}
            </div>
          )}

          {updateInfo && !updateInfo.update_available && !checkError && (
            <div className="p-3 rounded-xl bg-emerald-950/35 border border-emerald-800/50 text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>You are running the latest version of AxPro (v{appVersion}).</span>
            </div>
          )}

          {updateInfo && updateInfo.update_available && (
            <div className="rounded-xl border border-sky-500/35 bg-sky-500/10 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sky-200">
                  AxPro v{updateInfo.latest_version} is ready to download
                </span>
                {updateInfo.asset_size && (
                  <span className="font-mono text-[11px] text-sky-300">
                    {formatMb(updateInfo.asset_size)}
                  </span>
                )}
              </div>
              {!hasInstaller && (
                <div className="text-[11px] text-amber-200 bg-amber-950/50 border border-amber-700/50 rounded-lg p-2">
                  The Windows installer for v{updateInfo.latest_version} is still uploading or not
                  attached yet. Open the GitHub Release Page to check its build progress.
                </div>
              )}
              {updateInfo.release_notes.trim() && (
                <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap font-sans text-[11px] text-neutral-300 bg-neutral-950/60 border border-neutral-800 rounded-lg p-2.5">
                  {updateInfo.release_notes.trim()}
                </pre>
              )}
            </div>
          )}

          {progress && (downloading || progress.status === "completed") && (
            <div className="rounded-xl border border-neutral-800 bg-neutral-950/80 p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-neutral-300">
                  {progress.status === "completed"
                    ? "Installer downloaded cleanly"
                    : "Downloading installer..."}
                </span>
                <span className="font-mono text-sky-300">
                  {formatMb(progress.downloaded)}
                  {progress.total ? ` / ${formatMb(progress.total)}` : ""}
                  {progress.percent !== null ? ` (${Math.round(progress.percent)}%)` : ""}
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-neutral-800 overflow-hidden">
                <div
                  className="h-full bg-sky-500 transition-all duration-150"
                  style={{ width: `${Math.round(progress.percent ?? 0)}%` }}
                />
              </div>
              {savedPath && (
                <div className="font-mono text-[10px] text-emerald-300 break-all">
                  Saved: {savedPath}
                </div>
              )}
            </div>
          )}

          {downloadError && (
            <div className="p-2.5 rounded-lg bg-rose-950/60 border border-rose-800/80 text-rose-200">
              {downloadError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                const targetUrl = updateInfo?.release_url || AXPRO_GITHUB_RELEASES_URL;
                void openExternalUrl(targetUrl).catch((err) => setDownloadError(String(err)));
              }}
              className="inline-flex items-center gap-1.5 text-neutral-300 hover:text-sky-300 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>GitHub Release Page</span>
            </button>

            <div className="flex items-center gap-2">
              {updateInfo && hasInstaller && (
                <>
                  <button
                    type="button"
                    disabled={downloading}
                    onClick={() => void startDownload(false)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-200 font-medium cursor-pointer disabled:opacity-40"
                  >
                    <FolderDown className="w-3.5 h-3.5" />
                    <span>Download Only</span>
                  </button>
                  <button
                    type="button"
                    disabled={downloading}
                    onClick={() => void startDownload(true)}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-neutral-950 font-semibold cursor-pointer disabled:opacity-40"
                  >
                    {downloading ? (
                      <Download className="w-3.5 h-3.5 animate-bounce" />
                    ) : (
                      <Rocket className="w-3.5 h-3.5" />
                    )}
                    <span>{downloading ? "Downloading..." : "Download & Install"}</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
