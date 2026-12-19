import { ArrowLeftRight, FilePlus2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { getClipboardImageDimensions, isTauriRuntime } from "../api/axpro";

export type NewCanvasFill = "white" | "transparent" | "black";

interface SavedNewCanvasPrefs {
  width: number;
  height: number;
  fill: NewCanvasFill;
}

const STORAGE_KEY = "axpro.newCanvas";
const PRESETS: Array<{ label: string; w: number; h: number }> = [
  { label: "512×512", w: 512, h: 512 },
  { label: "800×600", w: 800, h: 600 },
  { label: "1024×1024", w: 1024, h: 1024 },
  { label: "1280×720", w: 1280, h: 720 },
  { label: "1920×1080", w: 1920, h: 1080 },
];

function loadSavedPrefs(): SavedNewCanvasPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedNewCanvasPrefs>;
      const width = Math.max(1, Math.min(8192, Math.round(Number(parsed.width) || 800)));
      const height = Math.max(1, Math.min(8192, Math.round(Number(parsed.height) || 600)));
      const fill: NewCanvasFill =
        parsed.fill === "transparent" || parsed.fill === "black" ? parsed.fill : "white";
      return { width, height, fill };
    }
  } catch {
    // Ignore storage read failure
  }
  return { width: 800, height: 600, fill: "white" };
}

async function readClipboardImageDimensions(): Promise<{
  size: { width: number; height: number } | null;
  blocked: boolean;
}> {
  if (isTauriRuntime()) {
    try {
      const size = await getClipboardImageDimensions();
      if (size && size.width > 0 && size.height > 0) {
        return {
          size: {
            width: Math.max(1, Math.min(8192, Math.round(size.width))),
            height: Math.max(1, Math.min(8192, Math.round(size.height))),
          },
          blocked: false,
        };
      }
      return { size: null, blocked: false };
    } catch {
      return { size: null, blocked: true };
    }
  }
  try {
    if (!navigator.clipboard || !("read" in navigator.clipboard)) {
      return { size: null, blocked: true };
    }
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imgType = item.types.find((t) => t.startsWith("image/"));
      if (!imgType) continue;
      const blob = await item.getType(imgType);
      const url = URL.createObjectURL(blob);
      try {
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error("Clipboard image decode failed"));
          img.src = url;
        });
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          return {
            size: {
              width: Math.max(1, Math.min(8192, Math.round(img.naturalWidth))),
              height: Math.max(1, Math.min(8192, Math.round(img.naturalHeight))),
            },
            blocked: false,
          };
        }
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    return { size: null, blocked: false };
  } catch {
    return { size: null, blocked: true };
  }
}

interface NewImageModalProps {
  open: boolean;
  clipboardFallbackSize?: { width: number; height: number } | null;
  onClose: () => void;
  onCreate: (width: number, height: number, fill: NewCanvasFill) => void;
}

export function NewImageModal({
  open,
  clipboardFallbackSize = null,
  onClose,
  onCreate,
}: NewImageModalProps) {
  const [width, setWidth] = useState(800);
  const [height, setHeight] = useState(600);
  const [fill, setFill] = useState<NewCanvasFill>("white");
  const [clipboardBadge, setClipboardBadge] = useState<{ width: number; height: number } | null>(
    null,
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const saved = loadSavedPrefs();
    setWidth(saved.width);
    setHeight(saved.height);
    setFill(saved.fill);
    setClipboardBadge(null);

    void readClipboardImageDimensions().then(({ size, blocked }) => {
      if (cancelled) return;
      const chosen = size ?? (blocked ? clipboardFallbackSize : null);
      if (chosen && chosen.width >= 1 && chosen.height >= 1) {
        setWidth(chosen.width);
        setHeight(chosen.height);
        setClipboardBadge(chosen);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [open, clipboardFallbackSize]);

  if (!open) return null;

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const safeW = Math.max(1, Math.min(8192, Math.round(width || 1)));
    const safeH = Math.max(1, Math.min(8192, Math.round(height || 1)));
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ width: safeW, height: safeH, fill }),
      );
    } catch {
      // Ignore storage write failure
    }
    onCreate(safeW, safeH, fill);
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-2xl bg-neutral-900 border border-neutral-800 shadow-2xl overflow-hidden text-xs"
      >
        <div className="px-4 py-3 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-neutral-100">
            <FilePlus2 className="w-4 h-4 text-sky-400" />
            <span>New Image</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-neutral-800 text-neutral-400 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {clipboardBadge && (
            <div className="px-2.5 py-1.5 rounded-lg bg-sky-500/10 border border-sky-500/30 text-[11px] text-sky-300">
              Pre-filled from clipboard image ({clipboardBadge.width} × {clipboardBadge.height} px)
            </div>
          )}

          <div className="flex items-end gap-2">
            <label className="flex-1">
              <span className="block text-[11px] text-neutral-400 mb-1">Width (px)</span>
              <input
                type="number"
                autoFocus
                min={1}
                max={8192}
                value={width}
                onChange={(e) => setWidth(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 focus:border-sky-400 outline-none font-mono text-neutral-100"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                setWidth(height);
                setHeight(width);
              }}
              title="Swap Width & Height"
              className="p-2 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
            </button>
            <label className="flex-1">
              <span className="block text-[11px] text-neutral-400 mb-1">Height (px)</span>
              <input
                type="number"
                min={1}
                max={8192}
                value={height}
                onChange={(e) => setHeight(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 focus:border-sky-400 outline-none font-mono text-neutral-100"
              />
            </label>
          </div>

          <div>
            <span className="block text-[11px] text-neutral-400 mb-1.5">Quick Presets</span>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setWidth(p.w);
                    setHeight(p.h);
                  }}
                  className={`px-2 py-1 rounded-md border font-mono text-[10px] cursor-pointer ${
                    width === p.w && height === p.h
                      ? "bg-sky-500/20 border-sky-400 text-sky-200"
                      : "bg-neutral-950 border-neutral-800 text-neutral-300 hover:bg-neutral-800"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="block text-[11px] text-neutral-400 mb-1.5">Background</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: "white", label: "White" },
                  { id: "transparent", label: "Transparent" },
                  { id: "black", label: "Black" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFill(opt.id)}
                  className={`py-1.5 rounded-lg border font-medium cursor-pointer ${
                    fill === opt.id
                      ? "bg-sky-500/20 border-sky-400 text-sky-200"
                      : "bg-neutral-950 border-neutral-800 text-neutral-300 hover:bg-neutral-800"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-neutral-800 flex items-center justify-end gap-2 bg-neutral-950/50">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 font-medium cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-neutral-950 font-semibold cursor-pointer"
          >
            Create
          </button>
        </div>
      </form>
    </div>
  );
}
