import { Columns2, FilePlus2, ImagePlus, Layers, RefreshCw, X } from "lucide-react";

interface DropActionModalProps {
  open: boolean;
  fileNames: string[];
  isEditMode: boolean;
  splitPaneDisabled?: boolean;
  splitPaneSubtitle?: string;
  onOpenNewTab: () => void;
  onOpenSplitPane: () => void;
  onPrimaryTargetAction: () => void;
  onCancel: () => void;
}

export function DropActionModal({
  open,
  fileNames,
  isEditMode,
  splitPaneDisabled = false,
  splitPaneSubtitle,
  onOpenNewTab,
  onOpenSplitPane,
  onPrimaryTargetAction,
  onCancel,
}: DropActionModalProps) {
  if (!open) return null;

  const count = fileNames.length;
  const label =
    count === 1
      ? fileNames[0]
      : `${count} images (${fileNames.slice(0, 2).join(", ")}${count > 2 ? ", ..." : ""})`;

  return (
    <div
      onClick={onCancel}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-neutral-900 border border-neutral-800 shadow-2xl overflow-hidden text-xs"
      >
        <div className="px-4 py-3 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-neutral-100">
            <ImagePlus className="w-4 h-4 text-sky-400" />
            <span>Drop Image Action</span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1 rounded hover:bg-neutral-800 text-neutral-400 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <p className="text-neutral-300 leading-relaxed">
            How would you like to open{" "}
            <span className="font-medium text-neutral-100">{label}</span>?
          </p>

          <div className="space-y-2">
            <button
              type="button"
              autoFocus
              onClick={onOpenNewTab}
              className="w-full px-3.5 py-2.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-left flex items-center gap-3 cursor-pointer transition-colors"
            >
              <FilePlus2 className="w-4 h-4 text-sky-400 shrink-0" />
              <div>
                <div className="font-semibold text-sky-200">Open in New Tab</div>
                <div className="text-[11px] text-neutral-400">
                  Keep the current image open and switch to a new tab.
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={splitPaneDisabled}
              onClick={onOpenSplitPane}
              className={`w-full px-3.5 py-2.5 rounded-xl border text-left flex items-center gap-3 transition-colors ${
                splitPaneDisabled
                  ? "bg-neutral-950/40 border-neutral-800/70 opacity-45 cursor-not-allowed"
                  : "bg-neutral-950/70 hover:bg-neutral-800/80 border-neutral-800 cursor-pointer"
              }`}
            >
              <Columns2 className="w-4 h-4 text-indigo-400 shrink-0" />
              <div>
                <div className="font-semibold text-neutral-100">Open in Split Pane</div>
                <div className="text-[11px] text-neutral-400">
                  {splitPaneSubtitle ??
                    (splitPaneDisabled
                      ? "All 6 split panes are already occupied."
                      : "Display side-by-side in an adjacent pane for comparison.")}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={onPrimaryTargetAction}
              className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-950/70 hover:bg-neutral-800/80 border border-neutral-800 text-left flex items-center gap-3 cursor-pointer transition-colors"
            >
              {isEditMode ? (
                <>
                  <Layers className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div>
                    <div className="font-semibold text-emerald-200">Add as New Layer</div>
                    <div className="text-[11px] text-neutral-400">
                      Insert dropped image{count > 1 ? "s" : ""} as layer{count > 1 ? "s" : ""} in the current Edit canvas.
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4 text-amber-400 shrink-0" />
                  <div>
                    <div className="font-semibold text-amber-200">Replace Current Image</div>
                    <div className="text-[11px] text-neutral-400">
                      Replace the active pane&apos;s image cleanly.
                    </div>
                  </div>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
