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
      onSelect: () => void;
    };

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuEntry[];
  onClose: () => void;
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
        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            onClick={() => {
              if (entry.disabled) return;
              onClose();
              entry.onSelect();
            }}
            className={`w-full px-3 py-1.5 flex items-center justify-between gap-4 text-left transition-colors ${
              entry.disabled
                ? "text-neutral-600 cursor-not-allowed"
                : entry.danger
                  ? "text-rose-300 hover:bg-rose-500/15 hover:text-rose-200 cursor-pointer"
                  : entry.active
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
                        : entry.active
                          ? "text-sky-400"
                          : "text-neutral-400"
                  }`}
                />
              ) : (
                <span className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="truncate">{entry.label}</span>
            </span>
            {entry.shortcut && (
              <span className="font-mono text-[10px] text-neutral-500 shrink-0">
                {entry.shortcut}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
