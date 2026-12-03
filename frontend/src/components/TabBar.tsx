import { ExternalLink, Image as ImageIcon, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export interface TabBarItem {
  id: string;
  title: string;
  subtitle?: string;
  dirty: boolean;
  isEditMode: boolean;
  paneCount: number;
}

interface TabBarProps {
  tabs: TabBarItem[];
  activeTabId: string;
  selectedTabIds?: string[];
  onSelectTab: (tabId: string, e: React.MouseEvent) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
  onReorderTabs: (fromId: string, toId: string) => void;
  onDetachTab?: (tabId: string, screenX: number, screenY: number) => void;
  onContextMenuTab?: (e: React.MouseEvent, tabId: string) => void;
}

export function TabBar({
  tabs,
  activeTabId,
  selectedTabIds = [],
  onSelectTab,
  onCloseTab,
  onNewTab,
  onReorderTabs,
  onDetachTab,
  onContextMenuTab,
}: TabBarProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const didDragRef = useRef(false);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const onReorderRef = useRef(onReorderTabs);
  onReorderRef.current = onReorderTabs;
  const onDetachRef = useRef(onDetachTab);
  onDetachRef.current = onDetachTab;

  const [dragState, setDragState] = useState<{
    tabId: string;
    title: string;
    clientX: number;
    clientY: number;
    outside: boolean;
  } | null>(null);

  const pendingDragRef = useRef<{
    tabId: string;
    title: string;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);

  useEffect(() => {
    const isOutsideWindow = (clientX: number, clientY: number) =>
      clientX < -16 ||
      clientY < -16 ||
      clientX > window.innerWidth + 16 ||
      clientY > window.innerHeight + 16;

    const handlePointerMove = (e: PointerEvent) => {
      const pending = pendingDragRef.current;
      if (!pending) return;

      if (!pending.active) {
        if (Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY) < 6) {
          return;
        }
        pending.active = true;
        didDragRef.current = true;
        document.body.style.cursor = "grabbing";
      }

      const outside = isOutsideWindow(e.clientX, e.clientY);
      setDragState({
        tabId: pending.tabId,
        title: pending.title,
        clientX: e.clientX,
        clientY: e.clientY,
        outside,
      });

      if (!outside && containerRef.current) {
        const tabEls = Array.from(
          containerRef.current.querySelectorAll<HTMLElement>("[data-tab-id]"),
        );
        const curIdx = tabsRef.current.findIndex((t) => t.id === pending.tabId);
        for (const el of tabEls) {
          const targetId = el.dataset.tabId;
          if (!targetId || targetId === pending.tabId) continue;
          const rect = el.getBoundingClientRect();
          const targetIdx = tabsRef.current.findIndex((t) => t.id === targetId);
          if (curIdx < 0 || targetIdx < 0) continue;
          const midX = rect.left + rect.width / 2;
          if (
            (targetIdx < curIdx && e.clientX < midX) ||
            (targetIdx > curIdx && e.clientX > midX)
          ) {
            onReorderRef.current(pending.tabId, targetId);
            break;
          }
        }
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      const pending = pendingDragRef.current;
      if (!pending) return;
      pendingDragRef.current = null;
      document.body.style.cursor = "";
      const wasActive = pending.active;
      const outside = wasActive && isOutsideWindow(e.clientX, e.clientY);
      setDragState(null);

      if (outside) {
        onDetachRef.current?.(pending.tabId, e.screenX, e.screenY);
      }
      if (wasActive) {
        setTimeout(() => {
          didDragRef.current = false;
        }, 0);
      }
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      document.body.style.cursor = "";
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, []);

  return (
    <>
      <div
        ref={containerRef}
        className="h-7 shrink-0 bg-neutral-950/95 border-b border-neutral-800 px-2 flex items-center gap-1 overflow-x-auto select-none"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          const multiSelected = selectedTabIds.length > 1 && selectedTabIds.includes(tab.id);
          const isBeingDragged = dragState?.tabId === tab.id;
          return (
            <div
              key={tab.id}
              data-tab-id={tab.id}
              role="tab"
              aria-selected={active}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                if ((e.target as HTMLElement | null)?.closest("button")) return;
                pendingDragRef.current = {
                  tabId: tab.id,
                  title: tab.title,
                  startX: e.clientX,
                  startY: e.clientY,
                  active: false,
                };
              }}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
              onClick={(e) => {
                if (didDragRef.current) {
                  didDragRef.current = false;
                  return;
                }
                onSelectTab(tab.id, e);
              }}
              onContextMenu={(e) => {
                if (onContextMenuTab) {
                  e.preventDefault();
                  e.stopPropagation();
                  onContextMenuTab(e, tab.id);
                }
              }}
              title={tab.subtitle || tab.title}
              className={`group relative h-6 max-w-[210px] min-w-[96px] px-2 rounded-t-md border-t border-x flex items-center gap-1.5 text-[11px] transition-colors cursor-pointer shrink-0 ${
                isBeingDragged
                  ? dragState.outside
                    ? "opacity-45 bg-sky-500/15 border-sky-400/70 text-sky-200"
                    : "bg-neutral-800 border-sky-400/70 text-white font-medium shadow-md"
                  : multiSelected
                    ? "bg-sky-500/20 border-sky-400/70 text-sky-100 font-medium"
                    : active
                      ? "bg-neutral-900 border-neutral-700 text-neutral-100 font-medium"
                      : "bg-neutral-950/60 border-transparent hover:bg-neutral-900/70 hover:border-neutral-800 text-neutral-400 hover:text-neutral-200"
              }`}
            >
              {active && (
                <span className="absolute inset-x-0 top-0 h-[2px] bg-sky-400 rounded-t" />
              )}
              <ImageIcon
                className={`w-3 h-3 shrink-0 ${
                  tab.isEditMode ? "text-sky-400" : active ? "text-neutral-300" : "text-neutral-500"
                }`}
              />
              <span className="truncate flex-1">{tab.title}</span>
              {tab.paneCount > 1 && (
                <span className="px-1 rounded bg-neutral-800 text-[9px] font-mono text-neutral-400 shrink-0">
                  {tab.paneCount}
                </span>
              )}
              {tab.dirty && (
                <span
                  title="Unsaved changes"
                  className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                />
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }}
                onMouseDown={(e) => e.stopPropagation()}
                title="Close Tab (Ctrl+W / Middle-Click)"
                aria-label={`Close ${tab.title}`}
                className={`p-0.5 rounded hover:bg-neutral-700/80 text-neutral-400 hover:text-white cursor-pointer shrink-0 transition-opacity ${
                  active ? "opacity-80 hover:opacity-100" : "opacity-0 group-hover:opacity-100"
                }`}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={onNewTab}
          title="New Tab (Ctrl+T)"
          aria-label="New Tab"
          className="w-6 h-6 rounded hover:bg-neutral-800 text-neutral-400 hover:text-neutral-100 flex items-center justify-center cursor-pointer shrink-0 ml-0.5"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {dragState && dragState.outside && (
        <div
          className="fixed z-50 pointer-events-none px-2.5 py-1 rounded-full bg-neutral-900/95 border border-sky-400/60 shadow-xl text-[11px] text-sky-200 flex items-center gap-1.5"
          style={{
            left: Math.max(8, Math.min(window.innerWidth - 210, dragState.clientX)),
            top: Math.max(8, Math.min(window.innerHeight - 34, dragState.clientY)),
          }}
        >
          <ExternalLink className="w-3 h-3 text-sky-400" />
          <span className="truncate max-w-[160px]">Open &ldquo;{dragState.title}&rdquo; in new window</span>
        </div>
      )}
    </>
  );
}
