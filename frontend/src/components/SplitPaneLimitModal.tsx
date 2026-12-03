import { AlertTriangle, Check, Columns2, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { ImageEntry } from "../api/axpro";

interface SplitPaneLimitModalProps {
  open: boolean;
  entries: ImageEntry[];
  maxCount: number;
  occupiedCount: number;
  targetLabel?: string;
  onConfirm: (selectedEntries: ImageEntry[]) => void;
  onCancel: () => void;
}

export function SplitPaneLimitModal({
  open,
  entries,
  maxCount,
  occupiedCount,
  targetLabel = "Split View",
  onConfirm,
  onCancel,
}: SplitPaneLimitModalProps) {
  const [checkedIndices, setCheckedIndices] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    if (!open) return;
    setCheckedIndices(new Set(entries.map((_, i) => i)));
  }, [open, entries]);

  if (!open) return null;

  const selectedCount = checkedIndices.size;
  const excess = Math.max(0, selectedCount - maxCount);
  const canConfirm = selectedCount >= 1 && selectedCount <= maxCount;

  const toggleIndex = (idx: number) => {
    setCheckedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const keepFirstMax = () => {
    setCheckedIndices(
      new Set(Array.from({ length: Math.min(maxCount, entries.length) }, (_, i) => i)),
    );
  };

  const handleConfirm = () => {
    if (!canConfirm) return;
    const selected = entries.filter((_, i) => checkedIndices.has(i));
    onConfirm(selected);
  };

  return (
    <div
      onClick={onCancel}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl bg-neutral-900 border border-neutral-800 shadow-2xl overflow-hidden text-xs"
      >
        <div className="px-4 py-3 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-neutral-100">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            <span>Up to 6 Images in {targetLabel}</span>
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
          <div className="px-3 py-2.5 rounded-xl bg-amber-500/10 border border-amber-400/30 text-amber-200 leading-relaxed">
            {occupiedCount > 0 ? (
              <>
                {targetLabel} supports up to <span className="font-semibold">6 panes</span> total,
                and <span className="font-semibold">{occupiedCount}</span> pane
                {occupiedCount === 1 ? " is" : "s are"} already occupied. You can open up to{" "}
                <span className="font-semibold">{maxCount}</span> more image
                {maxCount === 1 ? "" : "s"}. Uncheck items below to continue.
              </>
            ) : (
              <>
                You dropped <span className="font-semibold">{entries.length}</span> images, but{" "}
                {targetLabel} can display up to <span className="font-semibold">6 images</span> at
                once. Uncheck at least{" "}
                <span className="font-semibold">{entries.length - maxCount}</span> item
                {entries.length - maxCount === 1 ? "" : "s"} below.
              </>
            )}
          </div>

          <div className="flex items-center justify-between text-[11px] text-neutral-400">
            <span>
              Selected:{" "}
              <span
                className={`font-semibold ${
                  canConfirm
                    ? "text-emerald-300"
                    : "text-amber-300"
                }`}
              >
                {selectedCount} / {maxCount}
              </span>
              {excess > 0 && (
                <span className="text-amber-400 ml-1.5">
                  (uncheck {excess} more)
                </span>
              )}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={keepFirstMax}
                className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-200 cursor-pointer"
              >
                Keep First {maxCount}
              </button>
              <button
                type="button"
                onClick={() => setCheckedIndices(new Set())}
                className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 cursor-pointer"
              >
                Uncheck All
              </button>
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto rounded-xl border border-neutral-800 bg-neutral-950/60 divide-y divide-neutral-800/70">
            {entries.map((entry, idx) => {
              const checked = checkedIndices.has(idx);
              return (
                <label
                  key={`${entry.path}-${idx}`}
                  className={`flex items-center gap-2.5 px-3 py-2 cursor-pointer transition-colors ${
                    checked ? "bg-sky-500/8 hover:bg-sky-500/12" : "hover:bg-neutral-900/80 opacity-65"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleIndex(idx)}
                    className="accent-sky-400 w-3.5 h-3.5 rounded cursor-pointer shrink-0"
                  />
                  <span className="w-5 text-[10px] font-mono text-neutral-500 shrink-0">
                    {idx + 1}.
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-neutral-100 truncate">{entry.name}</div>
                    <div className="text-[10px] text-neutral-500 truncate">
                      {entry.originPath ?? entry.path}
                    </div>
                  </div>
                  {checked && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
                </label>
              );
            })}
          </div>
        </div>

        <div className="px-4 py-3 border-t border-neutral-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canConfirm}
            onClick={handleConfirm}
            className={`px-3.5 py-1.5 rounded-lg font-medium flex items-center gap-1.5 transition-colors ${
              canConfirm
                ? "bg-sky-500 hover:bg-sky-400 text-neutral-950 cursor-pointer"
                : "bg-neutral-800 text-neutral-500 cursor-not-allowed"
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span>
              Open {selectedCount > 0 ? selectedCount : ""} in {targetLabel}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
