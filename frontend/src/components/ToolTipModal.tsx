import { HelpCircle, Sparkles, X } from "lucide-react";
import { useEffect } from "react";
import type { ToolSchema } from "../api/axpro";

interface ToolTipGuide {
  image: string;
  whatItDoes: string;
  tips: string[];
}

const TOOL_TIPS: Record<string, ToolTipGuide> = {
  separate_items: {
    image: "/studio-tips/separate_items.png",
    whatItDoes:
      "Automatically detects separate objects on a sprite sheet or transparent canvas (via alpha/background connectivity), labels bounding boxes (#1, #2, ...), and extracts each object into its own cropped file + JSON manifest.",
    tips: [
      "Click Preview first to inspect detected boxes and rename items via click or AI Auto-Name.",
      "Increase Merge Distance if multi-part sprites (e.g. a floating sword handle) get split apart.",
      "Use Background Mode = Auto for uniform backdrops or Alpha Only for transparent PNGs.",
    ],
  },
  sheet_packer: {
    image: "/studio-tips/sheet_packer.png",
    whatItDoes:
      "Collects all supported images inside your chosen Source Folder, aligns or resizes them into a clean grid atlas PNG, and writes a matching JSON frame coordinate map.",
    tips: [
      "Pick a Source Folder first (defaults cleanly alongside your current file's directory).",
      "Adjust Cell Padding if sprite filtering bleeds pixels between adjacent tiles.",
      "Leave Columns = 0 to auto-compute a balanced square-ish grid.",
    ],
  },
  trim_pad: {
    image: "/studio-tips/trim_pad.png",
    whatItDoes:
      "Trims wasted empty/transparent borders tightly around the subject, then optionally centers the artwork onto a uniform Square or Power-of-2 (64/128/256/512) tile.",
    tips: [
      "Best after removing backgrounds so every frame in an animation/icon pack shares exact margins.",
      "Raise Alpha Threshold slightly if faint 1–2% stray pixels prevent a tight trim.",
      "Use Padding (px) to keep consistent breathing room inside game UI buttons.",
    ],
  },
  bg_remove_parametric: {
    image: "/studio-tips/bg_remove_parametric.png",
    whatItDoes:
      "Samples colors around the outer border of the image and keys out matching backdrop pixels cleanly on the CPU with optional edge decontamination — instant, zero downloads required.",
    tips: [
      "Ideal for solid white/black/green studio backdrops, product shots, or clean vector graphics.",
      "Increase Tolerance slowly if shadows remain; enable Decontaminate Edges to remove color fringes.",
      "Use Mask Brush / Lasso Touch-Up afterward to restore or erase tricky spots.",
    ],
  },
  bg_remove_ai: {
    image: "/studio-tips/bg_remove_ai.png",
    whatItDoes:
      "Runs a deep neural segmentation model (IS-Net / RMBG ONNX) locally to isolate people, products, and complex objects even from busy photographic backgrounds.",
    tips: [
      "Downloads once on demand (with pause/resume support) and runs offline afterward.",
      "Try isnet-general-use for general photos, silhouettes, or anime/2D illustrations.",
      "Use Erosion / Alpha Matting slider or Mask Touch-Up brush to sharpen hair/fur contours.",
    ],
  },
  ai_upscale: {
    image: "/studio-tips/ai_upscale.png",
    whatItDoes:
      "Upscales low-resolution photos, artwork, or sprites by 2× (SPAN Fast) or 4× (RealESRGAN) using overlapping Cosine-blended tiles so large images upscale smoothly without seams or OOM.",
    tips: [
      "Choose upscale-span-2x for fast 2× sharpening, or upscale-realesrgan-4x for maximum texture detail.",
      "Reduce Tile Size if system RAM/VRAM is tight; keep Overlap >= 16 to avoid tile grid lines.",
    ],
  },
  ai_autoname: {
    image: "/studio-tips/ai_autoname.png",
    whatItDoes:
      "Generates a clean English description and sanitized snake_case filename stem using your choice of local ONNX VLMs (Florence-2, SmolVLM-256M, ViT-GPT2) or cloud Gemini (which also batches separated item grids in a single prompt).",
    tips: [
      "Florence-2 Base gives accurate offline names (~264 MB); Gemini AI gives fastest cloud naming.",
      "In Detected Items preview, AI Auto-Name automatically sends all items in one labeled grid when Gemini is selected.",
      "Adjust Max Filename Words (2–7) to control filename brevity.",
    ],
  },
};

interface ToolTipModalProps {
  tool: ToolSchema | null;
  onClose: () => void;
}

export function ToolTipModal({ tool, onClose }: ToolTipModalProps) {
  useEffect(() => {
    if (!tool) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [tool, onClose]);

  if (!tool) return null;

  const guide = TOOL_TIPS[tool.id];

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[92vw] max-w-2xl rounded-2xl border border-neutral-800 bg-neutral-900 shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="h-12 px-4 border-b border-neutral-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <HelpCircle className="w-4 h-4 text-sky-400 shrink-0" />
            <h2 className="text-sm font-semibold text-neutral-100 truncate">{tool.name}</h2>
            <span className="px-1.5 py-0.5 rounded bg-neutral-800 text-[10px] uppercase font-semibold text-neutral-400 shrink-0">
              {tool.is_plugin ? "Plugin" : tool.category}
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 text-xs overflow-y-auto max-h-[80vh]">
          {guide?.image && (
            <div className="rounded-xl overflow-hidden border border-neutral-800 bg-neutral-950">
              <img
                src={guide.image}
                alt={`${tool.name} visual example`}
                className="w-full h-auto block select-none"
              />
            </div>
          )}

          <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-3 space-y-1.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
              What It Does
            </h3>
            <p className="text-neutral-200 leading-relaxed">
              {guide?.whatItDoes || tool.description || "Runs this Studio processing tool on the active pane."}
            </p>
          </div>

          {guide?.tips && guide.tips.length > 0 && (
            <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-3 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Tips & Best Settings</span>
              </div>
              <ul className="space-y-1 text-[11px] text-neutral-300 list-disc pl-4">
                {guide.tips.map((tip, i) => (
                  <li key={i}>{tip}</li>
                ))}
              </ul>
            </div>
          )}

          {tool.params.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {tool.params.map((p) => (
                <span
                  key={p.name}
                  className="px-2 py-0.5 rounded-md bg-neutral-950 border border-neutral-800 text-[10px] text-neutral-400 font-mono"
                >
                  {p.label}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
