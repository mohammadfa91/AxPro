import { useEffect, useRef } from "react";
import type { EngineStatus, ImageEntry } from "../api/axpro";
import { parentDirOf, resolveImageSrc } from "../api/axpro";

interface FilmstripProps {
  files: ImageEntry[];
  activePath: string | null;
  paneLabel?: string;
  showPaneBadge?: boolean;
  engine: EngineStatus;
  onSelect: (entry: ImageEntry) => void;
  onMiddleClick?: (entry: ImageEntry) => void;
}

export function Filmstrip({
  files,
  activePath,
  paneLabel,
  showPaneBadge = false,
  engine,
  onSelect,
  onMiddleClick,
}: FilmstripProps) {
  const activeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    activeBtnRef.current?.scrollIntoView({
      behavior: "smooth",
      inline: "center",
      block: "nearest",
    });
  }, [activePath, paneLabel]);

  if (files.length === 0) return null;

  const folderName = (() => {
    const sample = files.find((f) => !f.objectUrl);
    const dir = sample ? parentDirOf(sample.path) : undefined;
    if (!dir) return "";
    return dir.split(/[\\/]/).filter(Boolean).pop() ?? "";
  })();

  return (
    <footer className="h-[88px] shrink-0 border-t border-neutral-800 bg-neutral-900/95 px-2.5 flex items-center gap-2 overflow-x-auto filmstrip-scroll">
      {showPaneBadge && paneLabel && (
        <div
          title={folderName ? `Pane ${paneLabel}: ${folderName}` : `Pane ${paneLabel}`}
          className="shrink-0 h-16 px-2 rounded-lg bg-neutral-950/90 border border-neutral-800 flex flex-col items-center justify-center text-center select-none"
        >
          <span className="text-[10px] font-semibold text-sky-300">Pane {paneLabel}</span>
          <span className="text-[9px] text-neutral-400 max-w-[76px] truncate">
            {folderName || `${files.length} item${files.length === 1 ? "" : "s"}`}
          </span>
        </div>
      )}
      {files.map((item) => {
        const isActive = item.path === activePath;
        const thumbSrc = resolveImageSrc(item, engine, 160);
        return (
          <button
            key={item.path}
            ref={isActive ? activeBtnRef : undefined}
            onClick={() => onSelect(item)}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                onMiddleClick?.(item);
              }
            }}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
              }
            }}
            title={item.name}
            className={`group relative shrink-0 w-16 h-16 rounded-lg overflow-hidden border transition-all cursor-pointer bg-neutral-950 ${
              isActive
                ? "border-sky-400 ring-2 ring-sky-400/30"
                : "border-neutral-800 hover:border-neutral-600"
            }`}
          >
            {thumbSrc ? (
              <img
                src={thumbSrc}
                alt={item.name}
                loading="lazy"
                decoding="async"
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-[10px] font-mono text-neutral-500">
                {item.ext.toUpperCase()}
              </div>
            )}
            <span className="absolute inset-x-0 bottom-0 px-1 py-0.5 bg-neutral-950/80 text-[9px] text-neutral-300 truncate opacity-0 group-hover:opacity-100 transition-opacity">
              {item.name}
            </span>
          </button>
        );
      })}
    </footer>
  );
}
