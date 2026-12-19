import { ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

export type ContextMenuEntry =
  | { type: "separator"; id?: string }
  | {
      type?: "item";
      id: string;
      label: string;
      shortcut?: string;
      icon?: React.ComponentType<{ className?: string }>;
      disabled?: boolean;
      active?: boolean;
      danger?: boolean;
      submenu?: ContextMenuEntry[];
      onSelect?: () => void;
    };

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuEntry[];
  onClose: () => void;
}

function MenuItems({
  items,
  onClose,
  isSubmenu = false,
}: {
  items: ContextMenuEntry[];
  onClose: () => void;
  isSubmenu?: boolean;
}) {
  const [openSubId, setOpenSubId] = useState<string | null>(null);
  const [subSide, setSubSide] = useState<"right" | "left">("right");
  const [subAlignBottom, setSubAlignBottom] = useState(false);

  const handleOpenSub = (id: string, el: HTMLElement | null) => {
    setOpenSubId(id);
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setSubSide(rect.right + 230 > window.innerWidth - 8 ? "left" : "right");
    setSubAlignBottom(rect.top + 220 > window.innerHeight - 8);
  };

  return (
    <>
      {items.map((entry, idx) => {
        if (entry.type === "separator") {
          return (
            <div
              key={entry.id ?? `sep-${idx}`}
              className="my-1 border-t border-neutral-800/90"
            />
          );
        }
        const Icon = entry.icon;
        const hasSubmenu = Boolean(!isSubmenu && entry.submenu && entry.submenu.length > 0);
        const subOpen = hasSubmenu && openSubId === entry.id;
        return (
          <div
            key={entry.id}
            className="relative"
            onMouseEnter={(e) => {
              if (hasSubmenu && !entry.disabled) {
                handleOpenSub(entry.id, e.currentTarget);
              } else {
                setOpenSubId(null);
              }
            }}
          >
            <button
              type="button"
              role="menuitem"
              aria-haspopup={hasSubmenu ? "menu" : undefined}
              aria-expanded={hasSubmenu ? subOpen : undefined}
              disabled={entry.disabled}
              onClick={() => {
                if (entry.disabled) return;
                if (hasSubmenu) {
                  setOpenSubId((cur) => (cur === entry.id ? null : entry.id));
                  return;
                }
                onClose();
                entry.onSelect?.();
              }}
              className={`w-full px-3 py-1.5 flex items-center justify-between gap-4 text-left transition-colors ${
                entry.disabled
                  ? "text-neutral-600 cursor-not-allowed"
                  : entry.danger
                    ? "text-rose-300 hover:bg-rose-500/15 hover:text-rose-200 cursor-pointer"
                    : entry.active || subOpen
                      ? "text-sky-300 bg-sky-500/10 hover:bg-sky-500/20 cursor-pointer"
                      : "text-neutral-200 hover:bg-neutral-800/90 hover:text-white cursor-pointer"
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                {Icon ? (
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${
                      entry.disabled
                        ? "text-neutral-600"
                        : entry.danger
                          ? "text-rose-400"
                          : entry.active || subOpen
                            ? "text-sky-400"
                            : "text-neutral-400"
                    }`}
                  />
                ) : (
                  <span className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">{entry.label}</span>
              </span>
              {hasSubmenu ? (
                <ChevronRight className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
              ) : (
                entry.shortcut && (
                  <span className="font-mono text-[10px] text-neutral-500 shrink-0">
                    {entry.shortcut}
                  </span>
                )
              )}
            </button>
            {subOpen && entry.submenu && (
              <div
                role="menu"
                className={`absolute z-50 min-w-[220px] max-w-[280px] rounded-xl border border-neutral-700/90 bg-neutral-950/96 backdrop-blur-md shadow-2xl py-1.5 text-[11px] select-none ${
                  subSide === "right" ? "left-full pl-0.5 ml-1" : "right-full pr-0.5 mr-1"
                } ${subAlignBottom ? "bottom-0" : "top-0"}`}
              >
                <MenuItems items={entry.submenu} onClose={onClose} isSubmenu />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: x, top: y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    const width = el?.offsetWidth ?? 232;
    const height = el?.offsetHeight ?? 280;
    const margin = 8;
    const left = Math.max(margin, Math.min(x, window.innerWidth - width - margin));
    const top = Math.max(margin, Math.min(y, window.innerHeight - height - margin));
    setPos({ left, top });
  }, [x, y, items]);

  useEffect(() => {
    const handleMouseDown = (ev: MouseEvent) => {
      if (menuRef.current?.contains(ev.target as Node)) return;
      onClose();
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    const handleDismiss = () => onClose();

    window.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("blur", handleDismiss);
    window.addEventListener("resize", handleDismiss);
    return () => {
      window.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("blur", handleDismiss);
      window.removeEventListener("resize", handleDismiss);
    };
  }, [onClose]);

  return (
    <div
      ref={menuRef}
      role="menu"
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      className="fixed z-50 min-w-[224px] max-w-[280px] rounded-xl border border-neutral-700/90 bg-neutral-950/96 backdrop-blur-md shadow-2xl py-1.5 text-[11px] select-none"
    >
      <MenuItems items={items} onClose={onClose} />
    </div>
  );
}
