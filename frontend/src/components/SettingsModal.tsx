import {
  AppWindow,
  Check,
  Eye,
  FolderOpen,
  Palette,
  RotateCcw,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import type { AppSettings, BackdropMode } from "../api/axpro";
import { DEFAULT_APP_SETTINGS, SUPPORTED_IMAGE_EXTENSIONS } from "../api/axpro";

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  saving?: boolean;
  saveError?: string | null;
  onUpdateSettings: (next: AppSettings) => void;
  onOpenDiagnostics?: () => void;
  onClose: () => void;
}

const BACKDROP_OPTIONS: Array<{ id: BackdropMode; label: string; swatchClass: string }> = [
  {
    id: "checker-dark",
    label: "Dark Checker",
    swatchClass: "bg-neutral-800 border-neutral-600",
  },
  {
    id: "checker-light",
    label: "Light Checker",
    swatchClass: "bg-neutral-300 border-neutral-400",
  },
  {
    id: "solid-black",
    label: "Black Matte",
    swatchClass: "bg-black border-neutral-700",
  },
  {
    id: "solid-white",
    label: "White Matte",
    swatchClass: "bg-white border-neutral-400",
  },
];

interface SettingToggleRowProps {
  id: string;
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: (next: boolean) => void;
}

function SettingToggleRow({
  id,
  title,
  description,
  checked,
  disabled = false,
  onToggle,
}: SettingToggleRowProps) {
  return (
    <div
      className={`flex items-start justify-between gap-4 rounded-xl border border-neutral-800/80 bg-neutral-900/70 px-3.5 py-3 transition-opacity ${
        disabled ? "opacity-50" : ""
      }`}
    >
      <div className="space-y-0.5 min-w-0">
        <label
          htmlFor={id}
          className={`text-xs font-medium text-neutral-100 block ${
            disabled ? "cursor-not-allowed" : "cursor-pointer"
          }`}
        >
          {title}
        </label>
        <p className="text-[11px] text-neutral-400 leading-relaxed">{description}</p>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onToggle(!checked)}
        className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
          disabled ? "cursor-not-allowed" : "cursor-pointer"
        } ${
          checked
            ? "bg-sky-500 border-sky-400"
            : "bg-neutral-800 border-neutral-700 hover:border-neutral-600"
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-4" : "translate-x-0.5"
          }`}
        />
      </button>
    </div>
  );
}

export function SettingsModal({
  open,
  settings,
  saving = false,
  saveError = null,
  onUpdateSettings,
  onOpenDiagnostics,
  onClose,
}: SettingsModalProps) {
  if (!open) return null;

  const isDefault =
    settings.prevent_multiple_windows === DEFAULT_APP_SETTINGS.prevent_multiple_windows &&
    settings.focus_window_on_external_open ===
      DEFAULT_APP_SETTINGS.focus_window_on_external_open &&
    settings.default_backdrop === DEFAULT_APP_SETTINGS.default_backdrop &&
    settings.auto_check_updates === DEFAULT_APP_SETTINGS.auto_check_updates;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[94vw] max-w-xl max-h-[86vh] rounded-2xl border border-neutral-800 bg-neutral-900 shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="h-12 shrink-0 px-4 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-neutral-100">Settings</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Window & Opening Behavior */}
          <section className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-3.5 space-y-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
              <AppWindow className="w-3.5 h-3.5 text-sky-400" />
              <span>Opening &amp; Windows</span>
            </div>

            <SettingToggleRow
              id="setting-prevent-multi-window"
              title="Prevent opening multiple windows (open images in new tab)"
              description="When you open a supported image file or folder from Windows Explorer or 'Open With', open it as a new tab inside the existing AxPro window instead of launching a separate window."
              checked={settings.prevent_multiple_windows}
              onToggle={(next) =>
                onUpdateSettings({
                  ...settings,
                  prevent_multiple_windows: next,
                })
              }
            />

            <SettingToggleRow
              id="setting-focus-external-open"
              title="Bring existing window to front on external open"
              description="Restore and focus the AxPro window automatically when a supported image is opened in a new tab from outside the app."
              checked={settings.focus_window_on_external_open}
              disabled={!settings.prevent_multiple_windows}
              onToggle={(next) =>
                onUpdateSettings({
                  ...settings,
                  focus_window_on_external_open: next,
                })
              }
            />

            <div className="rounded-xl border border-neutral-800/80 bg-neutral-900/50 px-3.5 py-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-neutral-300">
                  <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                  <span>Supported formats opened in new tab</span>
                </div>
                {onOpenDiagnostics && (
                  <button
                    type="button"
                    onClick={onOpenDiagnostics}
                    className="text-[11px] text-sky-400 hover:text-sky-300 hover:underline cursor-pointer"
                  >
                    Windows Open-With setup
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1">
                {SUPPORTED_IMAGE_EXTENSIONS.map((ext) => (
                  <span
                    key={ext}
                    className="px-1.5 py-0.5 rounded bg-neutral-950 border border-neutral-800 font-mono text-[10px] uppercase text-neutral-300"
                  >
                    .{ext}
                  </span>
                ))}
              </div>
            </div>
          </section>

          {/* Appearance & Viewer */}
          <section className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-3.5 space-y-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
              <Palette className="w-3.5 h-3.5 text-indigo-400" />
              <span>Viewer Appearance</span>
            </div>

            <div className="rounded-xl border border-neutral-800/80 bg-neutral-900/70 px-3.5 py-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-neutral-100">
                <Eye className="w-3.5 h-3.5 text-neutral-400" />
                <span>Default Canvas Backdrop</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {BACKDROP_OPTIONS.map((opt) => {
                  const active = settings.default_backdrop === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          ...settings,
                          default_backdrop: opt.id,
                        })
                      }
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                        active
                          ? "bg-sky-500/15 border-sky-400/60 text-sky-200"
                          : "bg-neutral-950/70 border-neutral-800 text-neutral-300 hover:border-neutral-700 hover:bg-neutral-900"
                      }`}
                    >
                      <span className={`w-3.5 h-3.5 rounded border shrink-0 ${opt.swatchClass}`} />
                      <span className="truncate">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Updates */}
          <section className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-3.5 space-y-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
              <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
              <span>Updates</span>
            </div>

            <SettingToggleRow
              id="setting-auto-check-updates"
              title="Automatically check for updates on startup"
              description="Check GitHub Releases in the background a few seconds after AxPro opens."
              checked={settings.auto_check_updates}
              onToggle={(next) =>
                onUpdateSettings({
                  ...settings,
                  auto_check_updates: next,
                })
              }
            />
          </section>

          {saveError && (
            <div className="rounded-lg border border-rose-800/80 bg-rose-950/60 px-3 py-2 text-[11px] text-rose-200">
              Failed to save settings: {saveError}
            </div>
          )}
        </div>

        <div className="shrink-0 px-4 py-3 border-t border-neutral-800 bg-neutral-950/70 flex items-center justify-between gap-3 text-xs">
          <button
            type="button"
            disabled={isDefault || saving}
            onClick={() => onUpdateSettings({ ...DEFAULT_APP_SETTINGS })}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-800 bg-neutral-900 hover:bg-neutral-800 text-neutral-300 font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Defaults</span>
          </button>

          <div className="flex items-center gap-3">
            <span className="text-[11px] text-neutral-500 flex items-center gap-1">
              <Check className="w-3 h-3 text-emerald-400" />
              {saving ? "Saving..." : "Saved automatically"}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-neutral-950 font-semibold cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
