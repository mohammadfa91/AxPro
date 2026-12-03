import { Image as ImageIcon, Plus, X } from "lucide-react";
import { useState } from "react";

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
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
  onReorderTabs: (fromId: string, toId: string) => void;
  onContextMenuTab?: (e: React.MouseEvent, tabId: string) => void;
}

export function TabBar({
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onReorderTabs,
  onContextMenuTab,
}: TabBarProps) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropOverId, setDropOverId] = useState<string | null>(null);

  return (
    <div className="h-7 shrink-0 bg-neutral-950/95 border-b border-neutral-800 px-2 flex items-center gap-1 overflow-x-auto select-none">
      {tabs.map((tab) => {
        const active = tab.id === activeTabId;
        const isDropTarget = dropOverId === tab.id && draggedId !== tab.id;
        return (
          <div
            key={tab.id}
            role="tab"
            aria-selected={active}
            draggable
            onDragStart={(e) => {
              setDraggedId(tab.id);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", tab.id);
            }}
            onDragOver={(e) => {
              if (!draggedId || draggedId === tab.id) return;
              e.preventDefault();
              setDropOverId(tab.id);
            }}
            onDragLeave={() => {
              if (dropOverId === tab.id) setDropOverId(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              const from = draggedId || e.dataTransfer.getData("text/plain");
              setDraggedId(null);
              setDropOverId(null);
              if (from && from !== tab.id) {
                onReorderTabs(from, tab.id);
              }
            }}
            onDragEnd={() => {
              setDraggedId(null);
              setDropOverId(null);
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
            onClick={() => onSelectTab(tab.id)}
            onContextMenu={(e) => {
              if (onContextMenuTab) {
                e.preventDefault();
                e.stopPropagation();
                onContextMenuTab(e, tab.id);
              }
            }}
            title={tab.subtitle || tab.title}
            className={`group relative h-6 max-w-[210px] min-w-[96px] px-2 rounded-t-md border-t border-x flex items-center gap-1.5 text-[11px] transition-colors cursor-pointer shrink-0 ${
              active
                ? "bg-neutral-900 border-neutral-700 text-neutral-100 font-medium"
                : "bg-neutral-950/60 border-transparent hover:bg-neutral-900/70 hover:border-neutral-800 text-neutral-400 hover:text-neutral-200"
            } ${isDropTarget ? "ring-1 ring-sky-400" : ""}`}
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
  );
}
