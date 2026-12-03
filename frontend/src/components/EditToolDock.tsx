import {
  CircleDashed,
  Eraser,
  Hand,
  Lasso,
  Move,
  PaintBucket,
  Paintbrush,
  Pencil,
  Pipette,
  Shapes,
  Slash,
  SplinePointer,
  SquareDashed,
  Type,
  Wand2,
} from "lucide-react";
import type { EditToolId, EditToolSettings } from "../editor/types";

interface EditToolDockProps {
  settings: EditToolSettings;
  onChange: (next: EditToolSettings) => void;
}

const TOOL_GROUPS: Array<
  Array<{ id: EditToolId; label: string; shortcut?: string; icon: React.ComponentType<{ className?: string }> }>
> = [
  [
    { id: "hand", label: "Pan / View (Hold Space anytime)", shortcut: "H", icon: Hand },
    { id: "move", label: "Move Layer / Selection (M5)", shortcut: "V / Mouse5", icon: Move },
  ],
  [
    { id: "select_rect", label: "Rectangle Select (M4)", shortcut: "M / Mouse4", icon: SquareDashed },
    { id: "select_ellipse", label: "Ellipse Select", icon: CircleDashed },
    { id: "select_lasso", label: "Lasso Select", shortcut: "L", icon: Lasso },
    { id: "select_bspline", label: "B-Spline Select (Corel-style)", shortcut: "K", icon: SplinePointer },
    { id: "wand", label: "Magic Wand Select", shortcut: "W", icon: Wand2 },
  ],
  [
    { id: "brush", label: "Paint Brush", shortcut: "U", icon: Paintbrush },
    { id: "pencil", label: "Pixel Pencil (1:1 crisp)", shortcut: "P", icon: Pencil },
    { id: "eraser", label: "Eraser", shortcut: "N", icon: Eraser },
    { id: "bucket", label: "Paint Bucket Fill", shortcut: "G", icon: PaintBucket },
    { id: "eyedropper", label: "Eyedropper (Alt+Click in paint)", shortcut: "I", icon: Pipette },
  ],
  [
    { id: "line", label: "Straight Line (Editable Endpoints)", shortcut: "D", icon: Slash },
    { id: "shape", label: "Shapes (Filled / Outline / Both)", shortcut: "O", icon: Shapes },
    { id: "text", label: "Text Tool (Draw on active layer)", shortcut: "T", icon: Type },
  ],
];

export function EditToolDock({ settings, onChange }: EditToolDockProps) {
  const swapColors = () =>
    onChange({
      ...settings,
      primaryColor: settings.secondaryColor,
      secondaryColor: settings.primaryColor,
    });

  return (
    <aside className="w-11 shrink-0 border-r border-neutral-800 bg-neutral-900/95 py-2 flex flex-col items-center justify-between select-none z-20">
      <div className="flex flex-col items-center gap-1 w-full px-1">
        {TOOL_GROUPS.map((group, gi) => (
          <div
            key={gi}
            className={`flex flex-col items-center gap-1 w-full ${
              gi > 0 ? "pt-1.5 border-t border-neutral-800" : ""
            }`}
          >
            {group.map(({ id, label, shortcut, icon: Icon }) => {
              const active = settings.tool === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onChange({ ...settings, tool: id })}
                  title={shortcut ? `${label} (${shortcut})` : label}
                  aria-label={label}
                  className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                    active
                      ? "bg-sky-500 text-neutral-950 shadow-sm shadow-sky-500/30"
                      : "text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {/* Primary / Secondary Color Swatches + Swap */}
      <div className="pt-2 border-t border-neutral-800 flex flex-col items-center gap-1.5">
        <div className="relative w-8 h-8">
          <input
            type="color"
            value={settings.secondaryColor}
            onChange={(e) => onChange({ ...settings, secondaryColor: e.target.value })}
            title={`Secondary Color (${settings.secondaryColor})`}
            className="absolute right-0 bottom-0 w-5 h-5 rounded border border-neutral-700 bg-transparent cursor-pointer p-0"
          />
          <input
            type="color"
            value={settings.primaryColor}
            onChange={(e) => onChange({ ...settings, primaryColor: e.target.value })}
            title={`Primary Color (${settings.primaryColor})`}
            className="absolute left-0 top-0 w-5 h-5 rounded border-2 border-neutral-200 bg-transparent cursor-pointer p-0 z-10 shadow"
          />
        </div>
        <button
          type="button"
          onClick={swapColors}
          title="Swap Primary & Secondary Colors (X)"
          className="px-1.5 py-0.5 rounded text-[9px] font-mono text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800 cursor-pointer"
        >
          ⇄ X
        </button>
      </div>
    </aside>
  );
}
