import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowLeftRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Contrast,
  Copy,
  Crop,
  ExternalLink,
  FilePlus2,
  FolderOpen,
  HelpCircle,
  ImagePlus,
  Layers,
  Maximize,
  Paintbrush,
  Redo2,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  Sparkles,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AIDownloadInfo,
  AIStatusResponse,
  AppSettings,
  BackdropMode,
  BatchJobStatus,
  EngineStatus,
  ExportFormatSpec,
  ImageEntry,
  ImageInfo,
  LayoutMode,
  MaskEditorState,
  OverlayBox,
  SeparatedItemMeta,
  ToolSchema,
  UpdateCheckResult,
} from "./api/axpro";
import {
  AXPRO_GITHUB_RELEASES_URL,
  AXPRO_GITHUB_REPO_URL,
  checkForUpdates,
  consumePendingExternalPaths,
  dataUrlByteSize,
  DEFAULT_APP_SETTINGS,
  engineBaseUrl,
  entryToImageB64IfNeeded,
  fetchAIStatus,
  fetchExportFormats,
  fetchImageInfo,
  fetchTools,
  getAppSettings,
  getAppVersion,
  getEngineStatus,
  getLaunchTarget,
  inspectDroppedPaths,
  isTauriRuntime,
  NATIVE_EXPORT_FORMATS,
  openDetachedTabWindow,
  openExternalUrl,
  openPath,
  parentDirOf,
  pickFolder,
  pickImageFiles,
  requestExportSave,
  resolveImageSrc,
  revealInExplorer,
  saveAppSettings,
  takeDetachedTab,
  transformEngineImage,
} from "./api/axpro";
import { BatchModal } from "./components/BatchModal";
import { ContextMenu, type ContextMenuEntry } from "./components/ContextMenu";
import { DiagnosticsModal } from "./components/DiagnosticsModal";
import { EditStatusBar } from "./components/EditStatusBar";
import { EditToolDock } from "./components/EditToolDock";
import { EditToolOptionsBar } from "./components/EditToolOptionsBar";
import { DropActionModal } from "./components/DropActionModal";
import { PasteSizeModal } from "./components/PasteSizeModal";
import { Filmstrip } from "./components/Filmstrip";
import { ItemInspectorModal } from "./components/ItemInspectorModal";
import type { MaskCanvasHandle } from "./components/MaskCanvasLayer";
import { NewImageModal, type NewCanvasFill } from "./components/NewImageModal";
import { SaveAsModal } from "./components/SaveAsModal";
import { SettingsModal } from "./components/SettingsModal";
import { SplitPaneLimitModal } from "./components/SplitPaneLimitModal";
import { StudioPanel } from "./components/StudioPanel";
import { TabBar, type TabBarItem } from "./components/TabBar";
import { TitleBar } from "./components/TitleBar";
import { TopToolbar } from "./components/TopToolbar";
import { UnsavedChangesModal } from "./components/UnsavedChangesModal";
import { UpdateModal } from "./components/UpdateModal";
import type { CropSelection, ViewportTransform } from "./components/ViewerPane";
import { ViewerPane } from "./components/ViewerPane";
import {
  addImageLayerFromSrc,
  applyEditRedo,
  applyEditUndo,
  buildCompositedEntry,
  cancelFloatingSelection,
  clearSelectionPixels,
  commitFloatingSelection,
  compositeLayersToCanvas,
  createEditSessionFromSrc,
  createPastedFloatingSessionFromImage,
  cropSessionToSelection,
  exportSessionPngDataUrl,
  extractSelectionCanvas,
  loadImageElement,
  nudgeSelectionOrFloating,
  type PasteSizeMode,
  syncFloatingFromToolSettings,
} from "./editor/composite";
import { nativeTransformImageDataUrl } from "./editor/nativeOps";
import { invertSelection } from "./editor/paint";
import type {
  EditLiveTelemetry,
  EditSession,
  EditToolId,
  EditToolSettings,
  FloatingSelectionState,
} from "./editor/types";

interface PaneState {
  entry: ImageEntry | null;
  files: ImageEntry[];
  history: ImageEntry[];
  historyIndex: number;
  savedHistoryIndex: number;
  editSession: EditSession | null;
  overlays: OverlayBox[];
  previewDataUrl: string | null;
  separatedItems: SeparatedItemMeta[];
  customNames: Record<string, string>;
  transform: ViewportTransform;
  naturalSize: { width: number; height: number } | null;
}

const DEFAULT_TRANSFORM: ViewportTransform = {
  zoom: 1,
  panX: 0,
  panY: 0,
  fitMode: true,
};

const DEFAULT_EDIT_TOOL_SETTINGS: EditToolSettings = {
  tool: "hand",
  primaryColor: "#000000",
  secondaryColor: "#ffffff",
  brushSize: 16,
  hardness: 80,
  opacity: 100,
  tolerance: 28,
  antialiased: true,
  selectionFeather: 0,
  lineWidth: 4,
  shapeTemplate: "rect",
  shapeMode: "both",
  shapeStrokeWidth: 4,
  textFontFamily: "Segoe UI",
  textFontSize: 48,
  textBold: false,
  textItalic: false,
  textAlign: "left",
  textStrokeWidth: 0,
};

const EDIT_TOOL_SHORTCUTS: Record<string, EditToolId> = {
  h: "hand",
  v: "move",
  m: "select_rect",
  l: "select_lasso",
  k: "select_bspline",
  w: "wand",
  u: "brush",
  p: "pencil",
  n: "eraser",
  g: "bucket",
  i: "eyedropper",
  d: "line",
  o: "shape",
  t: "text",
};

function makeEmptyPane(): PaneState {
  return {
    entry: null,
    files: [],
    history: [],
    historyIndex: -1,
    savedHistoryIndex: 0,
    editSession: null,
    overlays: [],
    previewDataUrl: null,
    separatedItems: [],
    customNames: {},
    transform: { ...DEFAULT_TRANSFORM },
    naturalSize: null,
  };
}

const EMPTY_PANES = (): PaneState[] => Array.from({ length: 6 }, makeEmptyPane);

function isNewImageEntry(entry?: ImageEntry | null): boolean {
  return Boolean(entry && entry.path.startsWith("untitled://") && !entry.originPath);
}

function isPaneDirty(pane?: PaneState | null): boolean {
  return Boolean(
    pane?.entry &&
      (pane.editSession?.dirty ||
        pane.editSession?.floating ||
        pane.historyIndex !== pane.savedHistoryIndex ||
        isNewImageEntry(pane.entry)),
  );
}

interface WorkspaceTab {
  id: string;
  panes: PaneState[];
  activePaneIndex: number;
  layout: LayoutMode;
  studioOpen: boolean;
  syncPanZoom: boolean;
  curtainMode: boolean;
}

let nextTabSeq = 1;
function createWorkspaceTab(overrides?: Partial<Omit<WorkspaceTab, "id">>): WorkspaceTab {
  return {
    id: `tab-${nextTabSeq++}`,
    panes: EMPTY_PANES(),
    activePaneIndex: 0,
    layout: "1",
    studioOpen: false,
    syncPanZoom: true,
    curtainMode: false,
    ...overrides,
  };
}

const PANE_LABELS = ["A", "B", "C", "D", "E", "F"];

const BACKDROP_ORDER: BackdropMode[] = [
  "checker-dark",
  "checker-light",
  "solid-black",
  "solid-white",
];

function visiblePaneCount(layout: LayoutMode): number {
  if (layout === "1") return 1;
  if (layout === "2h" || layout === "2v") return 2;
  if (layout === "4") return 4;
  return 6;
}

function isTypingInField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const inputType = (target as HTMLInputElement).type.toLowerCase();
    return !["checkbox", "radio", "range", "button", "submit", "reset"].includes(inputType);
  }
  return false;
}

function paneIndexAtPosition(pos: { x: number; y: number }): number | null {
  const panesEls = document.querySelectorAll<HTMLElement>("[data-pane-index]");
  if (panesEls.length === 0) return null;

  const dpr = window.devicePixelRatio || 1;
  const candidates =
    dpr !== 1
      ? [
          { x: pos.x / dpr, y: pos.y / dpr },
          { x: pos.x, y: pos.y },
        ]
      : [{ x: pos.x, y: pos.y }];

  for (const pt of candidates) {
    for (const el of panesEls) {
      const rect = el.getBoundingClientRect();
      if (pt.x >= rect.left && pt.x <= rect.right && pt.y >= rect.top && pt.y <= rect.bottom) {
        const raw = Number(el.dataset.paneIndex);
        return Number.isFinite(raw) ? raw : null;
      }
    }
  }
  return null;
}

export default function App() {
  const [tabsState, setTabsState] = useState<{ tabs: WorkspaceTab[]; activeTabId: string }>(() => {
    const first = createWorkspaceTab();
    return { tabs: [first], activeTabId: first.id };
  });
  const [selectedTabIds, setSelectedTabIds] = useState<string[]>([]);
  const lastSelectedTabIdRef = useRef<string | null>(null);
  const tabs = tabsState.tabs;
  const activeTab = useMemo(
    () => tabs.find((t) => t.id === tabsState.activeTabId) ?? tabs[0],
    [tabs, tabsState.activeTabId],
  );
  const activeTabId = activeTab.id;
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;

  const updateTabById = useCallback(
    (tabId: string, updater: (tab: WorkspaceTab) => WorkspaceTab) => {
      setTabsState((prev) => ({
        ...prev,
        tabs: prev.tabs.map((t) => (t.id === tabId ? updater(t) : t)),
      }));
    },
    [],
  );

  const updateActiveTab = useCallback(
    (updater: (tab: WorkspaceTab) => WorkspaceTab) => {
      setTabsState((prev) => ({
        ...prev,
        tabs: prev.tabs.map((t) => (t.id === prev.activeTabId ? updater(t) : t)),
      }));
    },
    [],
  );

  const panes = activeTab.panes;
  const activePaneIndex = activeTab.activePaneIndex;
  const layout = activeTab.layout;
  const studioOpen = activeTab.studioOpen;
  const syncPanZoom = activeTab.syncPanZoom;
  const curtainMode = activeTab.curtainMode;

  const setPanes = useCallback(
    (action: SetStateAction<PaneState[]>) => {
      updateActiveTab((tab) => ({
        ...tab,
        panes: typeof action === "function" ? action(tab.panes) : action,
      }));
    },
    [updateActiveTab],
  );
  const setActivePaneIndex = useCallback(
    (action: SetStateAction<number>) => {
      updateActiveTab((tab) => ({
        ...tab,
        activePaneIndex: typeof action === "function" ? action(tab.activePaneIndex) : action,
      }));
    },
    [updateActiveTab],
  );
  const setLayout = useCallback(
    (action: SetStateAction<LayoutMode>) => {
      updateActiveTab((tab) => ({
        ...tab,
        layout: typeof action === "function" ? action(tab.layout) : action,
      }));
    },
    [updateActiveTab],
  );
  const setStudioOpen = useCallback(
    (action: SetStateAction<boolean>) => {
      updateActiveTab((tab) => ({
        ...tab,
        studioOpen: typeof action === "function" ? action(tab.studioOpen) : action,
      }));
    },
    [updateActiveTab],
  );
  const setSyncPanZoom = useCallback(
    (action: SetStateAction<boolean>) => {
      updateActiveTab((tab) => ({
        ...tab,
        syncPanZoom: typeof action === "function" ? action(tab.syncPanZoom) : action,
      }));
    },
    [updateActiveTab],
  );
  const setCurtainMode = useCallback(
    (action: SetStateAction<boolean>) => {
      updateActiveTab((tab) => ({
        ...tab,
        curtainMode: typeof action === "function" ? action(tab.curtainMode) : action,
      }));
    },
    [updateActiveTab],
  );

  const switchToTab = useCallback((tabId: string) => {
    setCropActive(false);
    setCropRect(null);
    setMaskEditor((m) => (m.active ? { ...m, active: false } : m));
    setSelectedTabIds([]);
    lastSelectedTabIdRef.current = tabId;
    setTabsState((prev) => {
      if (prev.activeTabId === tabId || !prev.tabs.some((t) => t.id === tabId)) {
        return prev;
      }
      return { ...prev, activeTabId: tabId };
    });
  }, []);

  const handleNewTab = useCallback(() => {
    const fresh = createWorkspaceTab();
    setCropActive(false);
    setCropRect(null);
    setMaskEditor((m) => (m.active ? { ...m, active: false } : m));
    setSelectedTabIds([]);
    lastSelectedTabIdRef.current = fresh.id;
    setTabsState((prev) => ({
      tabs: [...prev.tabs, fresh],
      activeTabId: fresh.id,
    }));
  }, []);

  const openEntryInNewTab = useCallback(
    (
      entry: ImageEntry,
      files?: ImageEntry[],
      options?: { reuseSingleEmptyTab?: boolean },
    ) => {
      const initialPane: PaneState = {
        ...makeEmptyPane(),
        entry,
        files: files && files.length > 0 ? files : [entry],
        history: [entry],
        historyIndex: 0,
      };
      const nextPanes = EMPTY_PANES();
      nextPanes[0] = initialPane;
      const fresh = createWorkspaceTab({ panes: nextPanes, activePaneIndex: 0, layout: "1" });
      let targetTabId = fresh.id;
      setCropActive(false);
      setCropRect(null);
      setMaskEditor((m) => (m.active ? { ...m, active: false } : m));
      setTabsState((prev) => {
        const canReuseEmpty =
          Boolean(options?.reuseSingleEmptyTab) &&
          prev.tabs.length === 1 &&
          !prev.tabs[0].studioOpen &&
          prev.tabs[0].panes.every((p) => p.entry === null);
        if (canReuseEmpty) {
          targetTabId = prev.tabs[0].id;
          const reused: WorkspaceTab = {
            ...prev.tabs[0],
            panes: nextPanes,
            activePaneIndex: 0,
            layout: "1",
          };
          return { tabs: [reused], activeTabId: reused.id };
        }
        return {
          tabs: [...prev.tabs, fresh],
          activeTabId: fresh.id,
        };
      });

      if (!files && !entry.objectUrl) {
        void openPath(entry.path)
          .then((listing) => {
            updateTabById(targetTabId, (tab) => ({
              ...tab,
              panes: tab.panes.map((p, idx) =>
                idx === 0 && p.entry?.path === entry.path ? { ...p, files: listing.files } : p,
              ),
            }));
          })
          .catch(() => {});
      }
    },
    [updateTabById],
  );

  const openEntriesInNewTab = useCallback(
    (entries: ImageEntry[]) => {
      if (entries.length === 0) return;
      if (entries.length === 1) {
        openEntryInNewTab(entries[0]);
        return;
      }
      const capped = entries.slice(0, 6);
      const nextPanes = EMPTY_PANES();
      capped.forEach((entry, idx) => {
        nextPanes[idx] = {
          ...makeEmptyPane(),
          entry,
          files: [entry],
          history: [entry],
          historyIndex: 0,
        };
      });
      const nextLayout: LayoutMode =
        capped.length === 2 ? "2h" : capped.length <= 4 ? "4" : "6";
      const fresh = createWorkspaceTab({
        panes: nextPanes,
        activePaneIndex: 0,
        layout: nextLayout,
      });
      setCropActive(false);
      setCropRect(null);
      setMaskEditor((m) => (m.active ? { ...m, active: false } : m));
      setTabsState((prev) => ({
        tabs: [...prev.tabs, fresh],
        activeTabId: fresh.id,
      }));
      capped.forEach((item, idx) => {
        if (item.objectUrl) return;
        void openPath(item.path)
          .then((listing) => {
            updateTabById(fresh.id, (tab) => ({
              ...tab,
              panes: tab.panes.map((p, pIdx) =>
                pIdx === idx && p.entry?.path === item.path ? { ...p, files: listing.files } : p,
              ),
            }));
          })
          .catch(() => {});
      });
    },
    [openEntryInNewTab, updateTabById],
  );

  const [paneDrag, setPaneDrag] = useState<{
    sourceIdx: number;
    targetIdx: number | null;
    clientX: number;
    clientY: number;
    label: string;
  } | null>(null);
  const paneDragCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => paneDragCleanupRef.current?.(), []);

  const swapOrMovePanes = useCallback(
    (fromIdx: number, toIdx: number) => {
      if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= 6 || toIdx >= 6) {
        return;
      }
      setCropActive(false);
      setCropRect(null);
      setMaskEditor((m) => (m.active ? { ...m, active: false } : m));
      setPanes((prev) => {
        if (fromIdx >= prev.length || toIdx >= prev.length) return prev;
        const next = [...prev];
        const tmp = next[fromIdx];
        next[fromIdx] = next[toIdx];
        next[toIdx] = tmp;
        return next;
      });
      setActivePaneIndex(toIdx);
    },
    [setActivePaneIndex, setPanes],
  );

  const startPaneDrag = useCallback(
    (sourceIdx: number, e: React.PointerEvent<HTMLDivElement>) => {
      const count = visiblePaneCount(layout);
      const sourcePane = panesRef.current[sourceIdx];
      if (!sourcePane?.entry || count <= 1) return;
      paneDragCleanupRef.current?.();

      const startX = e.clientX;
      const startY = e.clientY;
      const label = `Pane ${PANE_LABELS[sourceIdx]} · ${sourcePane.entry.name}`;
      let started = false;
      let lastTargetIdx: number | null = null;

      const findTarget = (cx: number, cy: number): number | null => {
        const el = document.elementFromPoint(cx, cy);
        const paneEl = el instanceof HTMLElement ? el.closest<HTMLElement>("[data-pane-index]") : null;
        if (!paneEl) return null;
        const idx = Number(paneEl.dataset.paneIndex);
        if (!Number.isInteger(idx) || idx < 0 || idx >= count || idx === sourceIdx) {
          return null;
        }
        return idx;
      };

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKeyDown, true);
        paneDragCleanupRef.current = null;
      };

      const onMove = (ev: PointerEvent) => {
        if (!started && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) {
          return;
        }
        started = true;
        const targetIdx = findTarget(ev.clientX, ev.clientY);
        lastTargetIdx = targetIdx;
        setPaneDrag({
          sourceIdx,
          targetIdx,
          clientX: ev.clientX,
          clientY: ev.clientY,
          label,
        });
      };

      const onUp = (ev: PointerEvent) => {
        cleanup();
        const finalTarget = started ? findTarget(ev.clientX, ev.clientY) ?? lastTargetIdx : null;
        setPaneDrag(null);
        if (started && finalTarget !== null && finalTarget !== sourceIdx) {
          swapOrMovePanes(sourceIdx, finalTarget);
        }
      };

      const onCancel = () => {
        cleanup();
        setPaneDrag(null);
      };

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          onCancel();
        }
      };

      paneDragCleanupRef.current = cleanup;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("keydown", onKeyDown, true);
    },
    [layout, swapOrMovePanes],
  );

  const movePaneToNewTab = useCallback(
    (paneIdx: number) => {
      const sourceTab = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
      if (!sourceTab) return;
      const moved = sourceTab.panes[paneIdx];
      if (!moved?.entry) return;

      const newTabPanes = EMPTY_PANES();
      newTabPanes[0] = { ...moved };
      const fresh = createWorkspaceTab({
        panes: newTabPanes,
        activePaneIndex: 0,
        layout: "1",
        studioOpen: sourceTab.studioOpen || Boolean(moved.editSession?.dirty),
      });

      setCropActive(false);
      setCropRect(null);
      setMaskEditor((m) => (m.active ? { ...m, active: false } : m));
      setTabsState((prev) => {
        const nextTabs = prev.tabs.map((tab) => {
          if (tab.id !== sourceTab.id) return tab;
          const updatedPanes = tab.panes.map((p, i) => (i === paneIdx ? makeEmptyPane() : p));
          let nextLayout = tab.layout;
          let nextActiveIdx = tab.activePaneIndex;
          if ((tab.layout === "2h" || tab.layout === "2v") && paneIdx < 2) {
            const otherIdx = paneIdx === 0 ? 1 : 0;
            const survivor = updatedPanes[otherIdx];
            if (survivor?.entry) {
              updatedPanes[0] = survivor;
              updatedPanes[1] = makeEmptyPane();
              nextLayout = "1";
              nextActiveIdx = 0;
            }
          } else if (nextActiveIdx === paneIdx) {
            const firstOccupied = updatedPanes.findIndex((p) => p.entry !== null);
            nextActiveIdx = firstOccupied >= 0 ? firstOccupied : 0;
          }
          return {
            ...tab,
            panes: updatedPanes,
            layout: nextLayout,
            activePaneIndex: nextActiveIdx,
          };
        });
        return {
          tabs: [...nextTabs, fresh],
          activeTabId: fresh.id,
        };
      });
    },
    [],
  );

  const closeTabsImmediate = useCallback((tabIds: string[]) => {
    if (tabIds.length === 0) return;
    const removeSet = new Set(tabIds);
    setCropActive(false);
    setCropRect(null);
    setMaskEditor((m) => (m.active ? { ...m, active: false } : m));
    setSelectedTabIds((prev) => prev.filter((id) => !removeSet.has(id)));
    setTabsState((prev) => {
      const removedTabs = prev.tabs.filter((t) => removeSet.has(t.id));
      for (const rt of removedTabs) {
        for (const p of rt.panes) {
          revokeEntryUrls(p.history);
        }
      }
      const remaining = prev.tabs.filter((t) => !removeSet.has(t.id));
      if (remaining.length === 0) {
        const replacement = createWorkspaceTab();
        return { tabs: [replacement], activeTabId: replacement.id };
      }
      if (!removeSet.has(prev.activeTabId)) {
        return { ...prev, tabs: remaining };
      }
      const oldIdx = prev.tabs.findIndex((t) => t.id === prev.activeTabId);
      let nextActive = remaining[Math.min(oldIdx, remaining.length - 1)] ?? remaining[0];
      for (let i = oldIdx - 1; i >= 0; i--) {
        if (!removeSet.has(prev.tabs[i].id)) {
          nextActive = prev.tabs[i];
          break;
        }
      }
      return { tabs: remaining, activeTabId: nextActive.id };
    });
  }, []);

  const findDirtyTabTargets = useCallback((targetTabs: WorkspaceTab[]): DirtyTarget[] => {
    const dirty: DirtyTarget[] = [];
    for (const tab of targetTabs) {
      tab.panes.forEach((p, paneIndex) => {
        if (isPaneDirty(p)) {
          dirty.push({ tabId: tab.id, paneIndex });
        }
      });
    }
    return dirty;
  }, []);

  const requestCloseTabs = useCallback(
    (tabIds: string[]) => {
      const idSet = new Set(tabIds);
      const targets = tabsRef.current.filter((t) => idSet.has(t.id));
      if (targets.length === 0) return;
      const dirtyTargets = findDirtyTabTargets(targets);
      if (dirtyTargets.length > 0) {
        switchToTab(dirtyTargets[0].tabId);
        updateTabById(dirtyTargets[0].tabId, (tab) => ({
          ...tab,
          activePaneIndex: dirtyTargets[0].paneIndex,
        }));
        setPendingUnsaved({ kind: "close_tabs", tabIds, dirtyTargets });
        return;
      }
      closeTabsImmediate(tabIds);
    },
    [closeTabsImmediate, findDirtyTabTargets, switchToTab, updateTabById],
  );

  const requestCloseTab = useCallback(
    (tabId: string) => requestCloseTabs([tabId]),
    [requestCloseTabs],
  );

  const requestCloseOtherTabs = useCallback(
    (keepTabId: string) => {
      const otherIds = tabsRef.current.filter((t) => t.id !== keepTabId).map((t) => t.id);
      requestCloseTabs(otherIds);
    },
    [requestCloseTabs],
  );

  const requestCloseTabsToRight = useCallback(
    (tabId: string) => {
      const idx = tabsRef.current.findIndex((t) => t.id === tabId);
      if (idx < 0) return;
      const rightIds = tabsRef.current.slice(idx + 1).map((t) => t.id);
      requestCloseTabs(rightIds);
    },
    [requestCloseTabs],
  );

  const handleReorderTabs = useCallback((fromId: string, toId: string) => {
    if (fromId === toId) return;
    setTabsState((prev) => {
      const fromIdx = prev.tabs.findIndex((t) => t.id === fromId);
      const toIdx = prev.tabs.findIndex((t) => t.id === toId);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return prev;
      const next = [...prev.tabs];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return { ...prev, tabs: next };
    });
  }, []);

  const handleTabClick = useCallback(
    (tabId: string, e: React.MouseEvent) => {
      const curTabs = tabsRef.current;
      if (e.ctrlKey || e.metaKey) {
        setSelectedTabIds((prev) => {
          const base = prev.length > 0 ? prev : [activeTabIdRef.current];
          const exists = base.includes(tabId);
          const next = exists ? base.filter((id) => id !== tabId) : [...base, tabId];
          return next.length <= 1 ? [] : next;
        });
        lastSelectedTabIdRef.current = tabId;
        return;
      }
      if (e.shiftKey) {
        const anchorId = lastSelectedTabIdRef.current ?? activeTabIdRef.current;
        const aIdx = curTabs.findIndex((t) => t.id === anchorId);
        const bIdx = curTabs.findIndex((t) => t.id === tabId);
        if (aIdx >= 0 && bIdx >= 0) {
          const start = Math.min(aIdx, bIdx);
          const end = Math.max(aIdx, bIdx);
          const rangeIds = curTabs.slice(start, end + 1).map((t) => t.id);
          setSelectedTabIds(rangeIds.length > 1 ? rangeIds : []);
          return;
        }
      }
      switchToTab(tabId);
    },
    [switchToTab],
  );

  const mergeSelectedTabs = useCallback(() => {
    const selSet = new Set(selectedTabIds);
    if (selSet.size < 2) return;

    setCropActive(false);
    setCropRect(null);
    setMaskEditor((m) => (m.active ? { ...m, active: false } : m));
    setSelectedTabIds([]);

    setTabsState((prev) => {
      const firstSelectedIdx = prev.tabs.findIndex((t) => selSet.has(t.id));
      if (firstSelectedIdx < 0) return prev;
      const selectedTabs = prev.tabs.filter((t) => selSet.has(t.id));
      const collectedPanes = selectedTabs.flatMap((t) => t.panes.filter((p) => p.entry !== null));
      const anyStudio = selectedTabs.some((t) => t.studioOpen);

      const layoutForCount = (count: number): LayoutMode => {
        if (count <= 1) return "1";
        if (count === 2) return "2h";
        if (count <= 4) return "4";
        return "6";
      };

      const mergedTabs: WorkspaceTab[] = [];
      if (collectedPanes.length === 0) {
        mergedTabs.push(createWorkspaceTab({ studioOpen: anyStudio }));
      } else {
        for (let i = 0; i < collectedPanes.length; i += 6) {
          const chunk = collectedPanes.slice(i, i + 6);
          const nextPanes = EMPTY_PANES();
          chunk.forEach((p, idx) => {
            nextPanes[idx] = { ...p };
          });
          mergedTabs.push(
            createWorkspaceTab({
              panes: nextPanes,
              activePaneIndex: 0,
              layout: layoutForCount(chunk.length),
              studioOpen: anyStudio || chunk.some((p) => Boolean(p.editSession?.dirty)),
            }),
          );
        }
      }

      const nextTabs: WorkspaceTab[] = [];
      let inserted = false;
      for (const tab of prev.tabs) {
        if (selSet.has(tab.id)) {
          if (!inserted) {
            nextTabs.push(...mergedTabs);
            inserted = true;
          }
          continue;
        }
        nextTabs.push(tab);
      }

      return {
        tabs: nextTabs,
        activeTabId: mergedTabs[0].id,
      };
    });
  }, [selectedTabIds]);

  const handleDetachTabToWindow = useCallback(
    async (tabId: string, screenX?: number, screenY?: number) => {
      if (!isTauriRuntime()) return;
      const tab = tabsRef.current.find((t) => t.id === tabId);
      if (!tab) return;

      const serializedPanes = tab.panes.map((p) => {
        if (!p.entry) return null;
        const dirtyDataUrl =
          p.editSession && (p.editSession.dirty || p.editSession.floating)
            ? exportSessionPngDataUrl(p.editSession)
            : undefined;
        const entry = dirtyDataUrl
          ? {
              ...p.entry,
              originPath: p.entry.originPath ?? (p.entry.objectUrl ? undefined : p.entry.path),
              objectUrl: dirtyDataUrl,
            }
          : p.entry;
        return {
          entry,
          files: p.files,
          savedHistoryIndex: dirtyDataUrl ? -1 : p.savedHistoryIndex,
          transform: p.transform,
          naturalSize: p.naturalSize,
        };
      });

      const payload = {
        activePaneIndex: tab.activePaneIndex,
        layout: tab.layout,
        studioOpen: tab.studioOpen,
        syncPanZoom: tab.syncPanZoom,
        curtainMode: tab.curtainMode,
        panes: serializedPanes,
      };

      try {
        await openDetachedTabWindow(JSON.stringify(payload), screenX, screenY);
        closeTabsImmediate([tabId]);
      } catch (err) {
        console.error("Failed to detach tab into new window:", err);
      }
    },
    [closeTabsImmediate],
  );

  const tabBarItems: TabBarItem[] = useMemo(
    () =>
      tabs.map((tab) => {
        const occupied = tab.panes.filter((p) => p.entry !== null);
        const primaryPane =
          tab.panes[tab.activePaneIndex]?.entry !== null
            ? tab.panes[tab.activePaneIndex]
            : occupied[0];
        const title = primaryPane?.entry?.name ?? "Empty Tab";
        const subtitle = primaryPane?.entry?.originPath ?? primaryPane?.entry?.path;
        return {
          id: tab.id,
          title,
          subtitle,
          dirty: tab.panes.some(isPaneDirty),
          isEditMode: tab.studioOpen,
          paneCount: occupied.length,
        };
      }),
    [tabs],
  );

  const [engine, setEngine] = useState<EngineStatus>({
    ready: false,
    port: null,
    error: null,
  });
  const [exportFormats, setExportFormats] = useState<ExportFormatSpec[]>(NATIVE_EXPORT_FORMATS);
  const [tools, setTools] = useState<ToolSchema[]>([]);
  const [pluginErrors, setPluginErrors] = useState<Record<string, string>>({});
  const [pluginsDir, setPluginsDir] = useState<string>("");
  const [aiStatus, setAiStatus] = useState<AIStatusResponse | null>(null);
  const [aiDownloadProgress, setAiDownloadProgress] = useState<Record<string, number>>({});
  const [captionModelId, setCaptionModelId] = useState<string>("florence-2-base");
  const captionModels = useMemo(
    () => (aiStatus?.models ?? []).filter((m) => m.category === "caption"),
    [aiStatus],
  );
  const [imageInfo, setImageInfo] = useState<ImageInfo | null>(null);
  const [backdrop, setBackdrop] = useState<BackdropMode>("checker-dark");
  const [newModalOpen, setNewModalOpen] = useState(false);
  type DirtyTarget = { tabId: string; paneIndex: number };
  type PendingUnsavedAction =
    | { kind: "pane"; paneIndex: number }
    | { kind: "app"; dirtyTargets: DirtyTarget[] }
    | { kind: "close_tabs"; tabIds: string[]; dirtyTargets: DirtyTarget[] }
    | { kind: "new_image"; paneIndex: number }
    | { kind: "open_files"; paneIndex: number }
    | { kind: "open_folder"; paneIndex: number }
    | { kind: "select_entry"; paneIndex: number; entry: ImageEntry; files?: ImageEntry[] }
    | { kind: "drop_paths"; paneIndex: number; paths: string[] };
  const [pendingUnsaved, setPendingUnsaved] = useState<PendingUnsavedAction | null>(null);
  const continueAfterSaveRef = useRef<PendingUnsavedAction | null>(null);
  const allowCloseOnceRef = useRef(false);
  const [studioBusy, setStudioBusy] = useState(false);
  const [editToolSettings, setEditToolSettings] = useState<EditToolSettings>(
    DEFAULT_EDIT_TOOL_SETTINGS,
  );
  const [spacePanning, setSpacePanning] = useState(false);
  const [cropActive, setCropActive] = useState(false);
  const [cropRect, setCropRect] = useState<CropSelection | null>(null);
  const [maskEditor, setMaskEditor] = useState<MaskEditorState>({
    active: false,
    mode: "erase",
    brushSize: 28,
    hardness: 75,
  });
  const [canUndoMaskStroke, setCanUndoMaskStroke] = useState(false);
  const maskCanvasRef = useRef<MaskCanvasHandle | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [pendingDrop, setPendingDrop] = useState<{
    targetPaneIndex: number;
    paths: string[];
    entries: ImageEntry[];
  } | null>(null);
  const [pendingSplitLimit, setPendingSplitLimit] = useState<{
    entries: ImageEntry[];
    maxCount: number;
    occupiedCount: number;
    mode: "current_tab" | "new_tab";
    preferredPaneIndex?: number;
  } | null>(null);
  const [pendingPaste, setPendingPaste] = useState<{
    tabId: string;
    paneIndex: number;
    objectUrl: string;
    image: HTMLImageElement;
    imageWidth: number;
    imageHeight: number;
    canvasWidth: number;
    canvasHeight: number;
  } | null>(null);
  const [copySuccess, setCopySuccess] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const lastCopiedRegionRef = useRef<{
    x: number;
    y: number;
    w: number;
    h: number;
    canvasW: number;
    canvasH: number;
  } | null>(null);

  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [saveSuggestSame, setSaveSuggestSame] = useState(false);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [activeBatchJob, setActiveBatchJob] = useState<BatchJobStatus | null>(null);
  const [helpModalOpen, setHelpModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsSaveError, setSettingsSaveError] = useState<string | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [appVersion, setAppVersion] = useState("0.1.5");
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuEntry[];
  } | null>(null);
  const [inspectIdx, setInspectIdx] = useState<number | null>(null);
  const [inspectFormat, setInspectFormat] = useState("png");
  const [inspectQuality, setInspectQuality] = useState(92);

  const activePane = panes[activePaneIndex] ?? panes[0];
  const activeEntry = activePane.entry;
  const activePaneFiles = activePane.files;
  const resolveActiveEffectiveEntry = useCallback((): ImageEntry | null => {
    if (!activeEntry) return null;
    if (
      activePane.editSession &&
      (activePane.editSession.dirty || activePane.editSession.diskOverwritten)
    ) {
      return buildCompositedEntry(activeEntry, activePane.editSession);
    }
    return activeEntry;
  }, [activeEntry, activePane.editSession]);
  const saveModalEntry = useMemo(
    () => (saveModalOpen ? resolveActiveEffectiveEntry() : null),
    [saveModalOpen, resolveActiveEffectiveEntry],
  );
  const activePaneIndexRef = useRef(activePaneIndex);
  activePaneIndexRef.current = activePaneIndex;
  const panesRef = useRef(panes);
  panesRef.current = panes;
  const hydratingRef = useRef<Set<string>>(new Set());

  const activeIsNewImage = isNewImageEntry(activePane.entry);

  const findEntryIndexInPane = (pane: PaneState): number => {
    if (!pane.entry || pane.files.length === 0) return -1;
    const targetPath = pane.entry.originPath ?? pane.entry.path;
    return pane.files.findIndex((f) => f.path === targetPath);
  };

  const canCurtain = Boolean(panes[0].entry && panes[1].entry);

  const revokeEntryUrls = (entries: ImageEntry[], keep?: string) => {
    for (const e of entries) {
      if (e.objectUrl && e.objectUrl.startsWith("blob:") && e.objectUrl !== keep) {
        URL.revokeObjectURL(e.objectUrl);
      }
    }
  };

  const setPaneEntry = useCallback(
    (paneIdx: number, entry: ImageEntry | null, nextFiles?: ImageEntry[]) => {
      setCropActive(false);
      setCropRect(null);
      setPanes((prev) =>
        prev.map((pane, idx) => {
          if (idx !== paneIdx) return pane;
          revokeEntryUrls(pane.history, entry?.objectUrl);
          return {
            entry,
            files: entry === null ? [] : (nextFiles ?? pane.files),
            history: entry ? [entry] : [],
            historyIndex: entry ? 0 : -1,
            savedHistoryIndex: 0,
            editSession: null,
            overlays: [],
            previewDataUrl: null,
            separatedItems: [],
            customNames: {},
            transform: { ...DEFAULT_TRANSFORM },
            naturalSize: null,
          };
        }),
      );
    },
    [],
  );

  const pushPaneEdit = useCallback(
    (paneIdx: number, dataUrl: string, _label: string) => {
      setCropActive(false);
      setCropRect(null);
      setPanes((prev) =>
        prev.map((pane, idx) => {
          if (idx !== paneIdx || !pane.entry) return pane;
          const baseEntry = pane.history[0] ?? pane.entry;
          const nextEntry: ImageEntry = {
            path: `edit://${Date.now()}.png`,
            name: baseEntry.name,
            ext: "png",
            size_bytes: dataUrlByteSize(dataUrl),
            browser_native: true,
            objectUrl: dataUrl,
            originPath: baseEntry.originPath ?? (baseEntry.objectUrl ? undefined : baseEntry.path),
          };
          const kept = pane.history.slice(0, pane.historyIndex + 1);
          const nextHistory = [...kept, nextEntry];
          return {
            ...pane,
            entry: nextEntry,
            history: nextHistory,
            historyIndex: nextHistory.length - 1,
            editSession: null,
            overlays: [],
            previewDataUrl: null,
            separatedItems: [],
          };
        }),
      );
      if (studioOpen) {
        void createEditSessionFromSrc(dataUrl, `edit-sync-${Date.now()}`)
          .then((sess) => {
            const dirtySess: EditSession = { ...sess, dirty: true };
            setPanes((prev) =>
              prev.map((p, i) =>
                i === paneIdx && p.entry?.objectUrl === dataUrl
                  ? { ...p, editSession: dirtySess }
                  : p,
              ),
            );
          })
          .catch(() => {});
      }
    },
    [studioOpen],
  );

  const handleExitPreview = useCallback((paneIdx?: number) => {
    const target = paneIdx ?? activePaneIndex;
    setPanes((prev) =>
      prev.map((p, i) =>
        i === target
          ? { ...p, overlays: [], previewDataUrl: null, separatedItems: [] }
          : p,
      ),
    );
  }, [activePaneIndex]);

  const handleUndo = useCallback(() => {
    setCropActive(false);
    setPanes((prev) =>
      prev.map((pane, idx) => {
        if (idx !== activePaneIndex) return pane;
        if (
          pane.editSession &&
          (pane.editSession.undoStack.length > 0 || Boolean(pane.editSession.floating))
        ) {
          return { ...pane, editSession: applyEditUndo(pane.editSession), overlays: [] };
        }
        if (pane.historyIndex <= 0) return pane;
        const nextIdx = pane.historyIndex - 1;
        return {
          ...pane,
          entry: pane.history[nextIdx],
          historyIndex: nextIdx,
          editSession: null,
          overlays: [],
        };
      }),
    );
  }, [activePaneIndex]);

  const handleRedo = useCallback(() => {
    setCropActive(false);
    setPanes((prev) =>
      prev.map((pane, idx) => {
        if (idx !== activePaneIndex) return pane;
        if (
          pane.editSession &&
          (pane.editSession.redoStack.length > 0 ||
            Boolean(pane.editSession.floating?.redoTransforms?.length))
        ) {
          return { ...pane, editSession: applyEditRedo(pane.editSession), overlays: [] };
        }
        if (pane.historyIndex >= pane.history.length - 1) return pane;
        const nextIdx = pane.historyIndex + 1;
        return {
          ...pane,
          entry: pane.history[nextIdx],
          historyIndex: nextIdx,
          editSession: null,
          overlays: [],
        };
      }),
    );
  }, [activePaneIndex]);

  const handleResetEdits = useCallback(() => {
    setCropActive(false);
    setPanes((prev) =>
      prev.map((pane, idx) => {
        if (idx !== activePaneIndex || pane.history.length === 0) return pane;
        return {
          ...pane,
          entry: pane.history[0],
          historyIndex: 0,
          editSession: null,
          overlays: [],
        };
      }),
    );
  }, [activePaneIndex]);

  const populateMultipleEntries = useCallback((entries: ImageEntry[]) => {
    if (entries.length === 0) return;
    const capped = entries.slice(0, 6);
    setCropActive(false);
    setCropRect(null);
    setPanes((prev) =>
      prev.map((pane, idx) => {
        if (idx < capped.length) {
          revokeEntryUrls(pane.history);
          return {
            ...makeEmptyPane(),
            entry: capped[idx],
            files: [capped[idx]],
            history: [capped[idx]],
            historyIndex: 0,
          };
        }
        return pane;
      }),
    );
    if (capped.length === 2) setLayout((cur) => (cur === "1" ? "2h" : cur));
    else if (capped.length >= 3 && capped.length <= 4) setLayout((cur) => (cur === "6" ? cur : "4"));
    else if (capped.length >= 5) setLayout("6");
    setActivePaneIndex(0);
    setCurtainMode(false);

    // Populate each pane's own folder list cleanly in the background.
    capped.forEach((item, idx) => {
      if (item.objectUrl) return;
      void openPath(item.path)
        .then((listing) => {
          setPanes((prev) =>
            prev.map((pane, pIdx) => {
              if (pIdx !== idx) return pane;
              const basePath = pane.history[0]?.path ?? pane.entry?.path;
              if (basePath !== item.path) return pane;
              return { ...pane, files: listing.files };
            }),
          );
        })
        .catch(() => {});
    });
  }, []);

  const openEntriesIntoFreePanes = useCallback(
    (entries: ImageEntry[], preferredStartIdx?: number, singleListing?: ImageEntry[]) => {
      if (entries.length === 0) return;
      const curPanes = panesRef.current;
      const freeSlots: number[] = [];
      if (
        typeof preferredStartIdx === "number" &&
        preferredStartIdx >= 0 &&
        preferredStartIdx < 6 &&
        !curPanes[preferredStartIdx]?.entry
      ) {
        freeSlots.push(preferredStartIdx);
      }
      for (let i = 0; i < 6; i++) {
        if (!curPanes[i]?.entry && !freeSlots.includes(i)) {
          freeSlots.push(i);
        }
      }
      if (freeSlots.length === 0) return;

      const assigned = entries.slice(0, freeSlots.length);
      let maxIdxUsed = visiblePaneCount(layout) - 1;
      assigned.forEach((entry, i) => {
        const slotIdx = freeSlots[i];
        if (slotIdx > maxIdxUsed) maxIdxUsed = slotIdx;
        setPaneEntry(slotIdx, entry, assigned.length === 1 ? singleListing : undefined);
        if (!singleListing && !entry.objectUrl) {
          void openPath(entry.path)
            .then((listing) => {
              setPanes((prev) =>
                prev.map((pane, pIdx) => {
                  if (pIdx !== slotIdx) return pane;
                  const basePath = pane.history[0]?.path ?? pane.entry?.path;
                  if (basePath !== entry.path) return pane;
                  return { ...pane, files: listing.files };
                }),
              );
            })
            .catch(() => {});
        }
      });

      const neededCount = maxIdxUsed + 1;
      if (neededCount === 2 && layout === "1") {
        setLayout("2h");
      } else if (neededCount >= 3 && neededCount <= 4 && layout !== "6") {
        setLayout("4");
      } else if (neededCount >= 5) {
        setLayout("6");
      }
      setActivePaneIndex(freeSlots[0]);
      setCurtainMode(false);
    },
    [layout, setActivePaneIndex, setCurtainMode, setLayout, setPaneEntry, setPanes],
  );
  const openEntriesIntoFreePanesRef = useRef(openEntriesIntoFreePanes);
  openEntriesIntoFreePanesRef.current = openEntriesIntoFreePanes;

  const loadTargetPath = useCallback(
    async (path: string, targetPaneIdx?: number) => {
      try {
        const listing = await openPath(path);
        const chosen =
          listing.files.find((f) => f.path === listing.active_file) ??
          listing.files[0] ??
          null;
        setPaneEntry(targetPaneIdx ?? activePaneIndex, chosen, listing.files);
      } catch (err) {
        console.error("Failed to open path:", err);
      }
    },
    [activePaneIndex, setPaneEntry],
  );

  const loadTargetPathRef = useRef(loadTargetPath);
  loadTargetPathRef.current = loadTargetPath;

  const openExternalPathsInNewTabs = useCallback(
    async (paths: string[]) => {
      for (const rawPath of paths) {
        const trimmed = rawPath.trim();
        if (!trimmed) continue;
        try {
          const listing = await openPath(trimmed);
          const chosen =
            listing.files.find((f) => f.path === listing.active_file) ??
            listing.files[0] ??
            null;
          if (chosen) {
            openEntryInNewTab(chosen, listing.files, { reuseSingleEmptyTab: true });
          }
        } catch (err) {
          console.error("Failed to open external path in new tab:", trimmed, err);
        }
      }
    },
    [openEntryInNewTab],
  );
  const openExternalPathsInNewTabsRef = useRef(openExternalPathsInNewTabs);
  openExternalPathsInNewTabsRef.current = openExternalPathsInNewTabs;

  const appSettingsRef = useRef(appSettings);
  appSettingsRef.current = appSettings;

  const handleUpdateAppSettings = useCallback(async (next: AppSettings) => {
    const prevBackdrop = appSettingsRef.current.default_backdrop;
    setAppSettings(next);
    if (next.default_backdrop !== prevBackdrop) {
      setBackdrop(next.default_backdrop);
    }
    setSettingsSaving(true);
    setSettingsSaveError(null);
    try {
      const saved = await saveAppSettings(next);
      setAppSettings(saved);
    } catch (err) {
      setSettingsSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSettingsSaving(false);
    }
  }, []);

  // Initial launch path + Engine status + Drag-and-drop (run once on mount)
  useEffect(() => {
    let unlistenEngine: (() => void) | undefined;
    let unlistenDrop: (() => void) | undefined;
    let unlistenClose: (() => void) | undefined;
    let unlistenExternalOpen: (() => void) | undefined;
    let unlistenSettings: (() => void) | undefined;

    (async () => {
      try {
        const loadedSettings = await getAppSettings();
        setAppSettings(loadedSettings);
        setBackdrop(loadedSettings.default_backdrop);
      } catch {
        // Fall back to default settings
      }

      const status = await getEngineStatus();
      setEngine(status);

      if (isTauriRuntime()) {
        unlistenSettings = await listen<AppSettings>("axpro://settings-updated", (event) => {
          setAppSettings(event.payload);
        });
        unlistenExternalOpen = await getCurrentWindow().listen<string[]>(
          "axpro://open-external-paths",
          (event) => {
            if (Array.isArray(event.payload) && event.payload.length > 0) {
              void openExternalPathsInNewTabsRef.current(event.payload);
            }
          },
        );
      }

      const detachToken = new URLSearchParams(window.location.search).get("detach");
      if (detachToken) {
        try {
          const raw = await takeDetachedTab(detachToken);
          if (raw) {
            const parsed = JSON.parse(raw) as {
              activePaneIndex?: number;
              layout?: LayoutMode;
              studioOpen?: boolean;
              syncPanZoom?: boolean;
              curtainMode?: boolean;
              panes?: Array<{
                entry: ImageEntry;
                files?: ImageEntry[];
                savedHistoryIndex?: number;
                transform?: ViewportTransform;
                naturalSize?: { width: number; height: number } | null;
              } | null>;
            };
            updateActiveTab((tab) => {
              const nextPanes = EMPTY_PANES();
              (parsed.panes ?? []).slice(0, 6).forEach((item, idx) => {
                if (!item?.entry) return;
                nextPanes[idx] = {
                  ...makeEmptyPane(),
                  entry: item.entry,
                  files: item.files && item.files.length > 0 ? item.files : [item.entry],
                  history: [item.entry],
                  historyIndex: 0,
                  savedHistoryIndex: item.savedHistoryIndex ?? 0,
                  transform: item.transform ?? { ...DEFAULT_TRANSFORM },
                  naturalSize: item.naturalSize ?? null,
                };
              });
              return {
                ...tab,
                panes: nextPanes,
                activePaneIndex: parsed.activePaneIndex ?? 0,
                layout: parsed.layout ?? "1",
                studioOpen: Boolean(parsed.studioOpen),
                syncPanZoom: parsed.syncPanZoom ?? true,
                curtainMode: Boolean(parsed.curtainMode),
              };
            });
          }
        } catch (err) {
          console.error("Failed to hydrate detached tab:", err);
        }
      } else {
        const launch = await getLaunchTarget();
        if (launch) {
          const initial =
            launch.files.find((f) => f.path === launch.active_file) ??
            launch.files[0] ??
            null;
          setPaneEntry(0, initial, launch.files);
        }
      }

      if (isTauriRuntime()) {
        try {
          const queuedPaths = await consumePendingExternalPaths();
          if (queuedPaths.length > 0) {
            void openExternalPathsInNewTabsRef.current(queuedPaths);
          }
        } catch {
          // Ignore startup external queue errors
        }

        unlistenClose = await getCurrentWindow().onCloseRequested((event) => {
          if (allowCloseOnceRef.current) return;
          const dirtyTargets = findDirtyTabTargets(tabsRef.current);
          if (dirtyTargets.length > 0) {
            event.preventDefault();
            switchToTab(dirtyTargets[0].tabId);
            updateTabById(dirtyTargets[0].tabId, (tab) => ({
              ...tab,
              activePaneIndex: dirtyTargets[0].paneIndex,
            }));
            setPendingUnsaved({ kind: "app", dirtyTargets });
          }
        });
        unlistenEngine = await listen<EngineStatus>("axpro://engine-status", (event) => {
          setEngine(event.payload);
        });
        unlistenDrop = await getCurrentWebview().onDragDropEvent(async (event) => {
          if (event.payload.type === "enter" || event.payload.type === "over") {
            setIsDraggingOver(true);
            const hovered = paneIndexAtPosition(event.payload.position);
            if (hovered !== null) {
              setActivePaneIndex(hovered);
            }
          } else if (event.payload.type === "leave") {
            setIsDraggingOver(false);
          } else if (event.payload.type === "drop") {
            setIsDraggingOver(false);
            const hovered = paneIndexAtPosition(event.payload.position);
            const targetIdx = hovered ?? activePaneIndexRef.current;
            if (hovered !== null) {
              setActivePaneIndex(hovered);
            }
            const dropped = event.payload.paths ?? [];
            if (dropped.length === 0) return;
            const entries = await inspectDroppedPaths(dropped);
            const targetPane = panesRef.current[targetIdx];
            if (targetPane?.entry) {
              setPendingDrop({
                targetPaneIndex: targetIdx,
                paths: dropped,
                entries,
              });
              return;
            }
            const occupiedCount = panesRef.current.filter((p) => p.entry !== null).length;
            const freeCount = 6 - occupiedCount;
            if (entries.length > freeCount) {
              setPendingSplitLimit({
                entries,
                maxCount: freeCount,
                occupiedCount,
                mode: "current_tab",
                preferredPaneIndex: targetIdx,
              });
              return;
            }
            if (entries.length > 1) {
              openEntriesIntoFreePanesRef.current(entries, targetIdx);
              return;
            }
            const first = dropped[0];
            if (first) {
              void loadTargetPathRef.current(first, targetIdx);
            }
          }
        });
      }
    })();

    return () => {
      unlistenEngine?.();
      unlistenDrop?.();
      unlistenClose?.();
      unlistenExternalOpen?.();
      unlistenSettings?.();
    };
  }, [findDirtyTabTargets, populateMultipleEntries, setPaneEntry, switchToTab, updateTabById]);

  // Browser-mode beforeunload guard when unsaved edits exist
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (allowCloseOnceRef.current) return;
      if (tabsRef.current.some((t) => t.panes.some(isPaneDirty))) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  const handleCheckUpdates = useCallback(async (silent = false) => {
    setCheckingUpdates(true);
    if (!silent) setUpdateError(null);
    try {
      const info = await checkForUpdates();
      setUpdateInfo(info);
      setAppVersion(info.current_version);
      setUpdateError(null);
    } catch (err) {
      if (!silent) {
        setUpdateError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setCheckingUpdates(false);
    }
  }, []);

  // Sync installed version, native batch events, and non-blocking update check
  useEffect(() => {
    if (!isTauriRuntime()) return;
    getAppVersion().then(setAppVersion).catch(() => {});
    const timer = window.setTimeout(() => {
      if (appSettingsRef.current.auto_check_updates) {
        void handleCheckUpdates(true);
      }
    }, 3500);
    let unlistenBatch: (() => void) | undefined;
    listen<BatchJobStatus>("axpro://batch-progress", (ev) => {
      setActiveBatchJob(ev.payload);
    })
      .then((fn) => {
        unlistenBatch = fn;
      })
      .catch(() => {});
    return () => {
      window.clearTimeout(timer);
      unlistenBatch?.();
    };
  }, [handleCheckUpdates]);

  // Fetch supported export formats, tools, and subscribe to plugin hot-reload events
  useEffect(() => {
    if (!engine.ready || engine.port == null) return;
    fetchExportFormats(engine)
      .then((fmts) => {
        if (fmts.length > 0) setExportFormats(fmts);
      })
      .catch(() => {});

    const refreshTools = () => {
      fetchTools(engine)
        .then((res) => {
          if (!res) return;
          setTools(res.tools);
          setPluginErrors(res.plugin_errors);
          setPluginsDir(res.plugins_dir);
        })
        .catch(() => {});
    };
    const refreshAI = () => {
      fetchAIStatus(engine)
        .then((st) => {
          if (st) setAiStatus(st);
        })
        .catch(() => {});
    };
    refreshTools();
    refreshAI();

    const ws = new WebSocket(`ws://127.0.0.1:${engine.port}/ws/events`);
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as {
          type?: string;
          model_id?: string;
          status?: AIDownloadInfo["status"];
          active?: boolean;
          progress?: number;
          downloaded_bytes?: number;
          total_bytes?: number;
          stage?: string;
          error?: string | null;
        };
        if (msg.type === "plugins_updated") {
          refreshTools();
        } else if (msg.type === "ai_status_updated") {
          refreshAI();
        } else if (msg.type === "batch_progress") {
          setActiveBatchJob(msg as unknown as BatchJobStatus);
        } else if (msg.type === "ai_download_progress" && msg.model_id) {
          if (typeof msg.progress === "number") {
            setAiDownloadProgress((prev) => ({ ...prev, [msg.model_id!]: msg.progress! }));
          }
          const dlUpdate: AIDownloadInfo = {
            status: msg.status,
            active: msg.active,
            progress: msg.progress,
            downloaded_bytes: msg.downloaded_bytes,
            total_bytes: msg.total_bytes,
            stage: msg.stage,
            error: msg.error ?? null,
          };
          setAiStatus((prev) => {
            if (!prev) return prev;
            if (msg.model_id === "__runtime__") {
              return {
                ...prev,
                runtime_installing: Boolean(msg.active),
                runtime_error: msg.error ?? null,
                runtime_download: dlUpdate,
              };
            }
            return {
              ...prev,
              models: prev.models.map((m) =>
                m.id !== msg.model_id ? m : { ...m, download: dlUpdate },
              ),
            };
          });
        }
      } catch {
        // ignore malformed message
      }
    };
    return () => {
      ws.close();
    };
  }, [engine]);

  // Update window title
  useEffect(() => {
    if (!isTauriRuntime()) return;
    const title = activeEntry ? `${activeEntry.name} — AxPro` : "AxPro";
    void getCurrentWindow().setTitle(title);
  }, [activeEntry]);

  // Fetch active image metadata
  useEffect(() => {
    let cancelled = false;
    setImageInfo(null);
    if (!activeEntry || !engine.ready || activeEntry.objectUrl) return;
    fetchImageInfo(activeEntry, engine)
      .then((info) => {
        if (!cancelled) setImageInfo(info);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeEntry, engine]);

  const openFilesImmediate = useCallback(
    async (paneIdx: number) => {
      if (!isTauriRuntime()) return;
      setActivePaneIndex(paneIdx);
      const picked = await pickImageFiles();
      if (picked.length === 1) {
        await loadTargetPath(picked[0].path, paneIdx);
      } else if (picked.length > 1) {
        populateMultipleEntries(picked);
      }
    },
    [loadTargetPath, populateMultipleEntries],
  );

  const openFolderImmediate = useCallback(
    async (paneIdx: number) => {
      if (!isTauriRuntime()) return;
      setActivePaneIndex(paneIdx);
      const picked = await pickFolder();
      if (picked) await loadTargetPath(picked, paneIdx);
    },
    [loadTargetPath],
  );

  const handleOpenFiles = useCallback(
    async (targetPaneIdx?: number) => {
      if (!isTauriRuntime()) return;
      const paneIdx = targetPaneIdx ?? activePaneIndex;
      if (isPaneDirty(panesRef.current[paneIdx])) {
        setActivePaneIndex(paneIdx);
        setPendingUnsaved({ kind: "open_files", paneIndex: paneIdx });
        return;
      }
      await openFilesImmediate(paneIdx);
    },
    [activePaneIndex, openFilesImmediate],
  );

  const handleOpenFolder = useCallback(
    async (targetPaneIdx?: number) => {
      if (!isTauriRuntime()) return;
      const paneIdx = targetPaneIdx ?? activePaneIndex;
      if (isPaneDirty(panesRef.current[paneIdx])) {
        setActivePaneIndex(paneIdx);
        setPendingUnsaved({ kind: "open_folder", paneIndex: paneIdx });
        return;
      }
      await openFolderImmediate(paneIdx);
    },
    [activePaneIndex, openFolderImmediate],
  );

  const requestNewImage = useCallback(
    (targetPaneIdx?: number) => {
      const paneIdx = targetPaneIdx ?? activePaneIndex;
      if (isPaneDirty(panesRef.current[paneIdx])) {
        setActivePaneIndex(paneIdx);
        setPendingUnsaved({ kind: "new_image", paneIndex: paneIdx });
        return;
      }
      setActivePaneIndex(paneIdx);
      setNewModalOpen(true);
    },
    [activePaneIndex],
  );

  const stepPaneFile = useCallback(
    (paneIdx: number, delta: number) => {
      const pane = panes[paneIdx];
      if (!pane || pane.files.length === 0) return;
      const idx = findEntryIndexInPane(pane);
      if (idx < 0) return;
      const nextIdx = idx + delta;
      if (nextIdx < 0 || nextIdx >= pane.files.length) return;
      const targetEntry = pane.files[nextIdx];
      if (isPaneDirty(pane)) {
        setActivePaneIndex(paneIdx);
        setPendingUnsaved({ kind: "select_entry", paneIndex: paneIdx, entry: targetEntry });
        return;
      }
      setPaneEntry(paneIdx, targetEntry);
    },
    [panes, setPaneEntry],
  );

  const handlePrev = useCallback(() => {
    stepPaneFile(activePaneIndex, -1);
  }, [activePaneIndex, stepPaneFile]);

  const handleNext = useCallback(() => {
    stepPaneFile(activePaneIndex, 1);
  }, [activePaneIndex, stepPaneFile]);

  const handleCycleBackdrop = useCallback(() => {
    setBackdrop((prev) => BACKDROP_ORDER[(BACKDROP_ORDER.indexOf(prev) + 1) % BACKDROP_ORDER.length]);
  }, []);

  const handlePaneTransform = useCallback(
    (
      paneIdx: number,
      next: ViewportTransform,
      delta?: { zoomRatio: number; dPanX: number; dPanY: number },
    ) => {
      setPanes((prev) =>
        prev.map((pane, idx) => {
          if (idx === paneIdx) {
            return { ...pane, transform: next };
          }
          if (!syncPanZoom || layout === "1" || !pane.entry) return pane;

          if (next.fitMode) {
            return {
              ...pane,
              transform: { ...pane.transform, panX: 0, panY: 0, fitMode: true },
            };
          }
          if (delta) {
            return {
              ...pane,
              transform: {
                zoom: Math.min(32, Math.max(0.04, pane.transform.zoom * delta.zoomRatio)),
                panX: pane.transform.panX + delta.dPanX,
                panY: pane.transform.panY + delta.dPanY,
                fitMode: false,
              },
            };
          }
          return {
            ...pane,
            transform: { ...next },
          };
        }),
      );
    },
    [syncPanZoom, layout],
  );

  const applyZoomFactor = useCallback(
    (factor: number | "actual" | "fit") => {
      setPanes((prev) =>
        prev.map((pane, idx) => {
          const shouldApply = idx === activePaneIndex || (syncPanZoom && layout !== "1" && pane.entry);
          if (!shouldApply) return pane;
          if (factor === "fit") {
            return { ...pane, transform: { ...pane.transform, panX: 0, panY: 0, fitMode: true } };
          }
          if (factor === "actual") {
            return { ...pane, transform: { zoom: 1, panX: 0, panY: 0, fitMode: false } };
          }
          return {
            ...pane,
            transform: {
              ...pane.transform,
              zoom: Math.min(32, Math.max(0.04, pane.transform.zoom * factor)),
              fitMode: false,
            },
          };
        }),
      );
    },
    [activePaneIndex, syncPanZoom, layout],
  );

  const runPendingUnsavedAction = useCallback(
    async (pendingClose: PendingUnsavedAction) => {
      switch (pendingClose.kind) {
        case "pane":
          setPaneEntry(pendingClose.paneIndex, null);
          break;
        case "new_image":
          setActivePaneIndex(pendingClose.paneIndex);
          setNewModalOpen(true);
          break;
        case "open_files":
          await openFilesImmediate(pendingClose.paneIndex);
          break;
        case "open_folder":
          await openFolderImmediate(pendingClose.paneIndex);
          break;
        case "select_entry":
          setPaneEntry(pendingClose.paneIndex, pendingClose.entry, pendingClose.files);
          break;
        case "drop_paths": {
          const paths = pendingClose.paths;
          const targetIdx = pendingClose.paneIndex;
          if (paths.length > 1) {
            const entries = await inspectDroppedPaths(paths);
            if (entries.length > 1) {
              populateMultipleEntries(entries);
              break;
            }
          }
          if (paths[0]) {
            await loadTargetPathRef.current(paths[0], targetIdx);
          }
          break;
        }
        case "close_tabs":
          closeTabsImmediate(pendingClose.tabIds);
          break;
        case "app":
          allowCloseOnceRef.current = true;
          void getCurrentWindow().close();
          break;
      }
    },
    [
      closeTabsImmediate,
      openFilesImmediate,
      openFolderImmediate,
      populateMultipleEntries,
      setActivePaneIndex,
      setPaneEntry,
    ],
  );

  const finalizePendingCloseAfterSave = useCallback(
    (savedPaneIdx: number, savedTabId = activeTabIdRef.current) => {
      const pendingClose = continueAfterSaveRef.current;
      continueAfterSaveRef.current = null;
      if (!pendingClose) return true;
      if (pendingClose.kind === "app" || pendingClose.kind === "close_tabs") {
        const remaining = pendingClose.dirtyTargets.filter(
          (t) => !(t.tabId === savedTabId && t.paneIndex === savedPaneIdx),
        );
        if (remaining.length > 0) {
          switchToTab(remaining[0].tabId);
          updateTabById(remaining[0].tabId, (tab) => ({
            ...tab,
            activePaneIndex: remaining[0].paneIndex,
          }));
          setPendingUnsaved(
            pendingClose.kind === "app"
              ? { kind: "app", dirtyTargets: remaining }
              : { kind: "close_tabs", tabIds: pendingClose.tabIds, dirtyTargets: remaining },
          );
          return true;
        }
      }
      void runPendingUnsavedAction(pendingClose);
      return true;
    },
    [runPendingUnsavedAction, switchToTab, updateTabById],
  );

  const handleSavePane = useCallback(
    async (paneIdx: number) => {
      const targetTabId = activeTabIdRef.current;
      const pane = panes[paneIdx];
      if (!pane?.entry) return;
      const effectiveEntry =
        pane.editSession && (pane.editSession.dirty || pane.editSession.diskOverwritten)
          ? buildCompositedEntry(pane.entry, pane.editSession)
          : pane.entry;
      const diskTarget =
        effectiveEntry.originPath ?? (effectiveEntry.objectUrl ? undefined : effectiveEntry.path);
      const isDiskPath = Boolean(
        diskTarget &&
          !diskTarget.startsWith("untitled://") &&
          !diskTarget.startsWith("clipboard://") &&
          !diskTarget.startsWith("item://") &&
          !diskTarget.startsWith("edit://"),
      );
      const ext = (diskTarget?.split(".").pop() || effectiveEntry.ext || "").toLowerCase();
      const matchedFmt = exportFormats.find((f) => f.extensions.includes(ext));

      const canSaveLocally = engine.ready || isTauriRuntime();
      if (!isDiskPath || !matchedFmt || !canSaveLocally) {
        setActivePaneIndex(paneIdx);
        setSaveSuggestSame(true);
        setSaveModalOpen(true);
        return;
      }

      try {
        const source = await entryToImageB64IfNeeded(effectiveEntry, engine);
        await requestExportSave(engine, {
          ...source,
          output_path: diskTarget!,
          format: matchedFmt.id,
          quality: 92,
          lossless: matchedFmt.supports_lossless,
          matte_color: "#ffffff",
          strip_metadata: false,
        });
        updateTabById(targetTabId, (tab) => ({
          ...tab,
          panes: tab.panes.map((p, i) =>
            i === paneIdx
              ? {
                  ...p,
                  entry: p.entry
                    ? {
                        ...p.entry,
                        originPath: diskTarget,
                        objectUrl: effectiveEntry.objectUrl ?? p.entry.objectUrl,
                      }
                    : p.entry,
                  savedHistoryIndex: p.historyIndex,
                  editSession: p.editSession
                    ? { ...p.editSession, dirty: false, diskOverwritten: true }
                    : null,
                }
              : p,
          ),
        }));
        setSaveSuccess(true);
        setTimeout(() => setSaveSuccess(false), 1400);
        finalizePendingCloseAfterSave(paneIdx, targetTabId);
      } catch {
        setActivePaneIndex(paneIdx);
        setSaveSuggestSame(true);
        setSaveModalOpen(true);
      }
    },
    [engine, exportFormats, finalizePendingCloseAfterSave, panes, setActivePaneIndex, updateTabById],
  );

  const handleCopyImage = useCallback(
    async (cutSelection = false) => {
      try {
        let copyCanvas: HTMLCanvasElement;
        if (studioOpen && activePane.editSession) {
          const sess = activePane.editSession;
          const extracted = extractSelectionCanvas(sess, false);
          copyCanvas = extracted.canvas;
          lastCopiedRegionRef.current = extracted.hadSelection
            ? {
                x: extracted.bounds.x,
                y: extracted.bounds.y,
                w: extracted.bounds.w,
                h: extracted.bounds.h,
                canvasW: sess.width,
                canvasH: sess.height,
              }
            : null;
          if (cutSelection && sess.selection) {
            const targetIdx = activePaneIndex;
            const next = clearSelectionPixels(sess);
            setPanes((prev) =>
              prev.map((p, i) => (i === targetIdx ? { ...p, editSession: next } : p)),
            );
          }
        } else if (studioOpen && activePane.editSession) {
          copyCanvas = compositeLayersToCanvas(
            activePane.editSession.layers,
            activePane.editSession.width,
            activePane.editSession.height,
          );
          lastCopiedRegionRef.current = null;
        } else {
          if (!activeEntry) return;
          const src = resolveImageSrc(activeEntry, engine);
          if (!src) return;
          const img = new Image();
          img.crossOrigin = "anonymous";
          await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = () => reject(new Error("Image load failed"));
            img.src = src;
          });
          copyCanvas = document.createElement("canvas");
          copyCanvas.width = img.naturalWidth;
          copyCanvas.height = img.naturalHeight;
          const ctx = copyCanvas.getContext("2d");
          if (!ctx) return;
          ctx.drawImage(img, 0, 0);
          lastCopiedRegionRef.current = null;
        }

        const blob = await new Promise<Blob | null>((resolve) =>
          copyCanvas.toBlob(resolve, "image/png"),
        );
        if (blob && navigator.clipboard && "write" in navigator.clipboard) {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          setCopySuccess(true);
          setTimeout(() => setCopySuccess(false), 1400);
        }
      } catch (err) {
        console.error("Copy RGBA failed:", err);
      }
    },
    [activeEntry, activePane.editSession, activePaneIndex, engine, studioOpen],
  );

  const handleLayoutChange = useCallback(
    (nextLayout: LayoutMode) => {
      setLayout(nextLayout);
      setCurtainMode(false);
      const count = visiblePaneCount(nextLayout);
      if (activePaneIndex >= count) setActivePaneIndex(0);
    },
    [activePaneIndex],
  );

  const handleToggleCurtain = useCallback(() => {
    if (!canCurtain) return;
    setCurtainMode((v) => {
      const next = !v;
      if (next) {
        setLayout("1");
        setActivePaneIndex(0);
      }
      return next;
    });
  }, [canCurtain]);

  const handleToggleSync = useCallback(() => {
    setSyncPanZoom((prev) => {
      const next = !prev;
      if (next) {
        setPanes((curPanes) =>
          curPanes.map((pane) => ({
            ...pane,
            transform: { ...pane.transform, panX: 0, panY: 0, fitMode: true },
          })),
        );
      }
      return next;
    });
  }, []);

  const handleTransform = useCallback(
    async (opts: { rotate_deg?: number; flip?: "h" | "v"; crop?: CropSelection }) => {
      const targetEntry = resolveActiveEffectiveEntry();
      if (!targetEntry) return;
      setStudioBusy(true);
      try {
        const canCanvas = targetEntry.browser_native || targetEntry.objectUrl;
        if (canCanvas) {
          const src = resolveImageSrc(targetEntry, engine);
          if (!src) throw new Error("Image source not ready");
          const res = await nativeTransformImageDataUrl(src, undefined, opts);
          pushPaneEdit(activePaneIndex, res.result_data_url, "Transform");
        } else if (engine.ready) {
          const src = await entryToImageB64IfNeeded(targetEntry, engine);
          const res = await transformEngineImage(engine, {
            ...src,
            ...opts,
          });
          pushPaneEdit(activePaneIndex, res.result_data_url, "Transform");
        }
      } catch (err) {
        console.error("Transform failed:", err);
      } finally {
        setStudioBusy(false);
      }
    },
    [activePaneIndex, engine, pushPaneEdit, resolveActiveEffectiveEntry],
  );

  const handleToggleCrop = useCallback(() => {
    setCropActive((prev) => {
      const next = !prev;
      if (next && activePane.naturalSize) {
        const { width, height } = activePane.naturalSize;
        const padX = Math.round(width * 0.1);
        const padY = Math.round(height * 0.1);
        setCropRect({
          x: padX,
          y: padY,
          w: Math.max(16, width - padX * 2),
          h: Math.max(16, height - padY * 2),
        });
      } else {
        setCropRect(null);
      }
      return next;
    });
  }, [activePane.naturalSize]);

  const handleApplyCrop = useCallback(() => {
    if (!cropRect) return;
    void handleTransform({ crop: cropRect });
  }, [cropRect, handleTransform]);

  const applyPastedImage = useCallback(
    (
      tabId: string,
      paneIndex: number,
      image: HTMLImageElement,
      sizeMode: PasteSizeMode,
    ) => {
      const targetTab = tabsRef.current.find((t) => t.id === tabId);
      const sess = targetTab?.panes[paneIndex]?.editSession;
      if (!sess) return;
      const copied = lastCopiedRegionRef.current;
      const targetPlacement =
        copied && copied.canvasW === sess.width && copied.canvasH === sess.height
          ? { x: copied.x, y: copied.y, expectedW: copied.w, expectedH: copied.h }
          : null;
      const nextSess = createPastedFloatingSessionFromImage(
        sess,
        image,
        "Pasted Layer",
        targetPlacement,
        sizeMode,
      );
      updateTabById(tabId, (tab) => ({
        ...tab,
        panes: tab.panes.map((p, i) =>
          i === paneIndex ? { ...p, editSession: nextSess } : p,
        ),
      }));
      // Switch straight into Move mode so pasted region is highlighted with transform handles
      setEditToolSettings((prev) => ({ ...prev, tool: "move" }));
      setCropActive(false);
      setCropRect(null);
    },
    [updateTabById],
  );

  const cancelPendingPaste = useCallback(() => {
    setPendingPaste((prev) => {
      if (prev) URL.revokeObjectURL(prev.objectUrl);
      return null;
    });
  }, []);

  // Clipboard Paste (Ctrl+V) into active pane (as Layer when Edit Mode + image active)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (
        saveModalOpen ||
        pendingPaste ||
        pendingDrop ||
        pendingUnsaved ||
        newModalOpen ||
        isTypingInField(e.target)
      ) {
        return;
      }
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (!blob) continue;
          const url = URL.createObjectURL(blob);
          const ext = item.type.split("/")[1] || "png";
          if (studioOpen && activePane.editSession && activeEntry) {
            e.preventDefault();
            const targetTabId = activeTabIdRef.current;
            const targetIdx = activePaneIndex;
            const canvasW = activePane.editSession.width;
            const canvasH = activePane.editSession.height;
            void loadImageElement(url)
              .then((img) => {
                const iw = Math.max(1, img.naturalWidth || img.width);
                const ih = Math.max(1, img.naturalHeight || img.height);
                if (iw > canvasW || ih > canvasH) {
                  setPendingPaste({
                    tabId: targetTabId,
                    paneIndex: targetIdx,
                    objectUrl: url,
                    image: img,
                    imageWidth: iw,
                    imageHeight: ih,
                    canvasWidth: canvasW,
                    canvasHeight: canvasH,
                  });
                } else {
                  try {
                    applyPastedImage(targetTabId, targetIdx, img, "resize");
                  } finally {
                    URL.revokeObjectURL(url);
                  }
                }
              })
              .catch(() => {
                URL.revokeObjectURL(url);
              });
          } else {
            setPaneEntry(activePaneIndex, {
              path: `clipboard://${Date.now()}.${ext}`,
              name: `Clipboard.${ext}`,
              ext,
              size_bytes: blob.size,
              browser_native: true,
              objectUrl: url,
            });
          }
          break;
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [
    activePaneIndex,
    activePane.editSession,
    activeEntry,
    applyPastedImage,
    newModalOpen,
    pendingDrop,
    pendingPaste,
    pendingUnsaved,
    saveModalOpen,
    setPaneEntry,
    studioOpen,
  ]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (pendingPaste) {
        if (e.key === "Escape") cancelPendingPaste();
        return;
      }
      if (pendingUnsaved) {
        if (e.key === "Escape") setPendingUnsaved(null);
        return;
      }
      if (inspectIdx !== null) {
        if (e.key === "Escape") setInspectIdx(null);
        return;
      }
      if (batchModalOpen) {
        if (e.key === "Escape") setBatchModalOpen(false);
        return;
      }
      if (helpModalOpen) {
        if (e.key === "Escape") setHelpModalOpen(false);
        return;
      }
      if (settingsModalOpen) {
        if (e.key === "Escape") setSettingsModalOpen(false);
        return;
      }
      if (updateModalOpen) {
        if (e.key === "Escape") setUpdateModalOpen(false);
        return;
      }
      if (newModalOpen) {
        if (e.key === "Escape") setNewModalOpen(false);
        return;
      }
      if (saveModalOpen) {
        if (e.key === "Escape") setSaveModalOpen(false);
        return;
      }
      if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === "," || e.code === "Comma")) {
        e.preventDefault();
        setSettingsModalOpen((v) => !v);
        return;
      }
      if (e.key === "F1") {
        e.preventDefault();
        setHelpModalOpen((v) => !v);
        return;
      }

      if (isTypingInField(e.target)) {
        if (e.key === "Escape" && e.target instanceof HTMLElement) {
          e.target.blur();
        }
        return;
      }

      if (
        e.key === "Escape" &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey
      ) {
        let handled = false;
        if (activePane.previewDataUrl !== null || activePane.overlays.length > 0) {
          handleExitPreview(activePaneIndex);
          handled = true;
        }
        if (cropActive) {
          setCropActive(false);
          setCropRect(null);
          handled = true;
        }
        if (maskEditor.active) {
          setMaskEditor((m) => ({ ...m, active: false }));
          handled = true;
        }
        if (studioOpen && (activePane.editSession?.floating || activePane.editSession?.selection)) {
          handleUpdateEditSession(
            activePaneIndex,
            commitFloatingSelection(activePane.editSession, true),
          );
          handled = true;
        }
        if (studioOpen && editToolSettings.tool !== "hand") {
          setEditToolSettings((prev) => ({ ...prev, tool: "hand" }));
          handled = true;
        }
        if (handled) {
          e.preventDefault();
          return;
        }
      }

      if (
        studioOpen &&
        e.key === "Enter" &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        activePane.editSession?.floating
      ) {
        e.preventDefault();
        handleUpdateEditSession(
          activePaneIndex,
          commitFloatingSelection(activePane.editSession, true),
        );
        return;
      }

      if (studioOpen && e.ctrlKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        if (activePane.editSession?.floating || activePane.editSession?.selection) {
          handleUpdateEditSession(
            activePaneIndex,
            commitFloatingSelection(activePane.editSession, true),
          );
        }
        return;
      }

      if (
        studioOpen &&
        e.key === "Delete" &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        activePane.editSession
      ) {
        e.preventDefault();
        handleUpdateEditSession(activePaneIndex, clearSelectionPixels(activePane.editSession));
        return;
      }

      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        void handleOpenFolder();
        return;
      }
      if (
        e.ctrlKey &&
        e.shiftKey &&
        !e.altKey &&
        (e.key.toLowerCase() === "s" || e.code === "KeyS")
      ) {
        e.preventDefault();
        if (activeEntry) {
          setSaveSuggestSame(false);
          setSaveModalOpen(true);
        }
        return;
      }
      if (
        e.ctrlKey &&
        !e.shiftKey &&
        !e.altKey &&
        (e.key.toLowerCase() === "s" || e.code === "KeyS")
      ) {
        e.preventDefault();
        if (activeEntry) {
          void handleSavePane(activePaneIndex);
        }
        return;
      }
      if (
        e.ctrlKey &&
        !e.shiftKey &&
        !e.altKey &&
        (e.key.toLowerCase() === "t" || e.code === "KeyT")
      ) {
        e.preventDefault();
        handleNewTab();
        return;
      }
      if (
        e.ctrlKey &&
        !e.shiftKey &&
        !e.altKey &&
        (e.key.toLowerCase() === "w" || e.code === "KeyW")
      ) {
        e.preventDefault();
        requestCloseTab(activeTabIdRef.current);
        return;
      }
      if (e.ctrlKey && !e.altKey && e.key === "Tab") {
        e.preventDefault();
        const curTabs = tabsRef.current;
        if (curTabs.length > 1) {
          const curIdx = curTabs.findIndex((t) => t.id === activeTabIdRef.current);
          const delta = e.shiftKey ? -1 : 1;
          const nextTab = curTabs[(curIdx + delta + curTabs.length) % curTabs.length];
          if (nextTab) switchToTab(nextTab.id);
        }
        return;
      }
      if (
        e.ctrlKey &&
        e.shiftKey &&
        !e.altKey &&
        (e.key.toLowerCase() === "x" || e.code === "KeyX")
      ) {
        e.preventDefault();
        if (cropActive && cropRect) {
          handleApplyCrop();
        } else if (studioOpen && activePane.editSession) {
          const settled = activePane.editSession.floating
            ? commitFloatingSelection(activePane.editSession, false)
            : activePane.editSession;
          if (settled.selection) {
            handleUpdateEditSession(activePaneIndex, cropSessionToSelection(settled));
          }
        }
        return;
      }
      if (
        studioOpen &&
        e.ctrlKey &&
        !e.shiftKey &&
        !e.altKey &&
        (e.key.toLowerCase() === "i" || e.code === "KeyI")
      ) {
        e.preventDefault();
        if (activePane.editSession) {
          const settled = activePane.editSession.floating
            ? commitFloatingSelection(activePane.editSession, false)
            : activePane.editSession;
          handleUpdateEditSession(activePaneIndex, {
            ...settled,
            selection: invertSelection(settled.width, settled.height, settled.selection),
            revision: settled.revision + 1,
          });
        }
        return;
      }
      if (studioOpen && e.ctrlKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        if (activePane.editSession) {
          const settled = activePane.editSession.floating
            ? commitFloatingSelection(activePane.editSession, false)
            : activePane.editSession;
          handleUpdateEditSession(activePaneIndex, {
            ...settled,
            selection: {
              width: settled.width,
              height: settled.height,
              bounds: { x: 0, y: 0, w: settled.width, h: settled.height },
            },
            revision: settled.revision + 1,
          });
        }
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        void handleOpenFiles();
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        requestNewImage();
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "z" && e.shiftKey) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        void handleOpenFiles();
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setBatchModalOpen(true);
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "c" && !window.getSelection()?.toString()) {
        e.preventDefault();
        void handleCopyImage(false);
        return;
      }
      if (
        studioOpen &&
        e.ctrlKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === "x" &&
        activePane.editSession?.selection &&
        !window.getSelection()?.toString()
      ) {
        e.preventDefault();
        void handleCopyImage(true);
        return;
      }

      if (e.ctrlKey || e.altKey || e.metaKey) return;

      if (
        studioOpen &&
        activePane.editSession &&
        (activePane.editSession.floating || activePane.editSession.selection) &&
        (e.key === "ArrowLeft" ||
          e.key === "ArrowRight" ||
          e.key === "ArrowUp" ||
          e.key === "ArrowDown")
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        handleUpdateEditSession(
          activePaneIndex,
          nudgeSelectionOrFloating(activePane.editSession, editToolSettings.tool, dx, dy),
        );
        return;
      }

      switch (e.key) {
        case "ArrowLeft":
          e.preventDefault();
          handlePrev();
          break;
        case "ArrowRight":
          e.preventDefault();
          handleNext();
          break;
        case "+":
        case "=":
          e.preventDefault();
          applyZoomFactor(1.2);
          break;
        case "-":
          e.preventDefault();
          applyZoomFactor(1 / 1.2);
          break;
        case "1":
          e.preventDefault();
          applyZoomFactor("actual");
          break;
        case "0":
        case "f":
        case "F":
          e.preventDefault();
          applyZoomFactor("fit");
          break;
        case "c":
        case "C":
          e.preventDefault();
          handleCycleBackdrop();
          break;
        case "s":
        case "S":
          e.preventDefault();
          handleToggleSync();
          break;
        case "b":
        case "B":
          e.preventDefault();
          handleToggleCurtain();
          break;
        case "e":
        case "E":
          e.preventDefault();
          setStudioOpen((v) => (activeIsNewImage ? true : !v));
          break;
        default: {
          if (studioOpen) {
            const k = e.key.toLowerCase();
            if (k === "x") {
              e.preventDefault();
              handleEditToolChange({
                ...editToolSettings,
                primaryColor: editToolSettings.secondaryColor,
                secondaryColor: editToolSettings.primaryColor,
              });
              break;
            }
            const nextTool = EDIT_TOOL_SHORTCUTS[k];
            if (nextTool) {
              e.preventDefault();
              handleEditToolChange({ ...editToolSettings, tool: nextTool });
            }
          }
          break;
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    inspectIdx,
    batchModalOpen,
    helpModalOpen,
    settingsModalOpen,
    updateModalOpen,
    newModalOpen,
    pendingPaste,
    cancelPendingPaste,
    pendingUnsaved,
    saveModalOpen,
    cropActive,
    studioOpen,
    editToolSettings,
    maskEditor.active,
    activeEntry,
    activePane.editSession,
    activePane.previewDataUrl,
    activePane.overlays.length,
    activePaneIndex,
    activeIsNewImage,
    requestNewImage,
    handleExitPreview,
    handleOpenFiles,
    handleOpenFolder,
    handleSavePane,
    handleCopyImage,
    handlePrev,
    handleNext,
    applyZoomFactor,
    handleCycleBackdrop,
    handleToggleCurtain,
    handleToggleSync,
    handleUndo,
    handleRedo,
    handleApplyCrop,
    cropRect,
  ]);

  // Spacebar hold temporary pan in Edit Mode
  useEffect(() => {
    if (!studioOpen) {
      setSpacePanning(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isTypingInField(e.target)) {
        e.preventDefault();
        setSpacePanning(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePanning(false);
    };
    const onBlur = () => setSpacePanning(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [studioOpen]);

  const handleUpdateEditSession = (paneIdx: number, next: EditSession) => {
    setPanes((prev) => prev.map((p, i) => (i === paneIdx ? { ...p, editSession: next } : p)));
  };

  const canKeepFloatingForTool = (floating: FloatingSelectionState, tool: EditToolId): boolean =>
    tool === "move" ||
    (tool === "line" && Boolean(floating.lineMeta)) ||
    (tool === "shape" && Boolean(floating.shapeMeta)) ||
    (tool === "text" && Boolean(floating.textMeta));

  const handleEditToolChange = (next: EditToolSettings) => {
    setPanes((prev) =>
      prev.map((p, idx) => {
        const floating = p.editSession?.floating;
        if (!p.editSession || !floating) return p;
        if (!canKeepFloatingForTool(floating, next.tool)) {
          return { ...p, editSession: commitFloatingSelection(p.editSession, false) };
        }
        if (
          idx === activePaneIndex &&
          (floating.shapeMeta || floating.textMeta || floating.lineMeta)
        ) {
          return { ...p, editSession: syncFloatingFromToolSettings(p.editSession, next) };
        }
        return p;
      }),
    );
    setEditToolSettings(next);
    if (next.tool !== "hand") {
      setCropActive(false);
      setCropRect(null);
      if (maskEditor.active) {
        setMaskEditor((m) => ({ ...m, active: false }));
      }
    }
  };

  // Mouse Button 4 -> Rectangle Select, Mouse Button 5 -> Move Layer / Selection (also prevent browser Back/Forward)
  useEffect(() => {
    const onMouseShortcut = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type !== "mousedown" || !studioOpen) return;
      if (e.button === 3) {
        handleEditToolChange({ ...editToolSettings, tool: "select_rect" });
      } else {
        handleEditToolChange({ ...editToolSettings, tool: "move" });
      }
    };
    window.addEventListener("mousedown", onMouseShortcut, true);
    window.addEventListener("mouseup", onMouseShortcut, true);
    window.addEventListener("auxclick", onMouseShortcut, true);
    return () => {
      window.removeEventListener("mousedown", onMouseShortcut, true);
      window.removeEventListener("mouseup", onMouseShortcut, true);
      window.removeEventListener("auxclick", onMouseShortcut, true);
    };
  }, [studioOpen, editToolSettings]);

  const handlePickColor = (hex: string, target: "primary" | "secondary") => {
    setEditToolSettings((prev) =>
      target === "secondary" ? { ...prev, secondaryColor: hex } : { ...prev, primaryColor: hex },
    );
  };

  const telemetrySubscribersRef = useRef(new Set<(t: EditLiveTelemetry | null) => void>());
  const emitEditTelemetry = useCallback((t: EditLiveTelemetry | null) => {
    for (const fn of telemetrySubscribersRef.current) fn(t);
  }, []);
  const subscribeEditTelemetry = useCallback((fn: (t: EditLiveTelemetry | null) => void) => {
    telemetrySubscribersRef.current.add(fn);
    return () => {
      telemetrySubscribersRef.current.delete(fn);
    };
  }, []);

  const requestClearPane = (paneIdx: number) => {
    const pane = panes[paneIdx];
    if (!pane?.entry) return;
    if (isPaneDirty(pane)) {
      setActivePaneIndex(paneIdx);
      setPendingUnsaved({ kind: "pane", paneIndex: paneIdx });
      return;
    }
    setPaneEntry(paneIdx, null);
  };

  const handleCreateNewImage = (width: number, height: number, fill: NewCanvasFill) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (ctx && fill !== "transparent") {
      ctx.fillStyle = fill === "black" ? "#000000" : "#ffffff";
      ctx.fillRect(0, 0, width, height);
    }
    const dataUrl = canvas.toDataURL("image/png");
    const entry: ImageEntry = {
      path: `untitled://${Date.now()}.png`,
      name: "Untitled.png",
      ext: "png",
      size_bytes: dataUrlByteSize(dataUrl),
      browser_native: true,
      objectUrl: dataUrl,
    };
    setPaneEntry(activePaneIndex, entry, [entry]);
    setStudioOpen(true);
    setNewModalOpen(false);
  };

  // In New Image mode (`untitled://`), force Studio Edit panels (left dock + top options) open
  useEffect(() => {
    if (activeIsNewImage && !studioOpen) {
      setStudioOpen(true);
    }
  }, [activeIsNewImage, studioOpen]);

  const paneCount = visiblePaneCount(layout);

  // Lazy Edit Session Hydration: all visible panes with images enter Edit Mode when studioOpen=true;
  // clean (non-dirty) canvas sessions are freed automatically when returning to View Mode.
  useEffect(() => {
    if (!studioOpen) {
      setPanes((prev) => {
        const hasCleanSession = prev.some((p) => p.editSession && !p.editSession.dirty);
        if (!hasCleanSession) return prev;
        return prev.map((p) =>
          p.editSession && !p.editSession.dirty ? { ...p, editSession: null } : p,
        );
      });
      return;
    }

    const hydratingTabId = activeTabId;
    for (let idx = 0; idx < paneCount; idx++) {
      const pane = panes[idx];
      if (!pane?.entry) continue;
      if (pane.editSession && pane.editSession.sourceKey === pane.entry.path) continue;
      if (pane.editSession?.dirty) continue;

      const src = resolveImageSrc(pane.entry, engine);
      if (!src) continue;
      const sourceKey = pane.entry.path;
      const lockKey = `${hydratingTabId}:${idx}:${sourceKey}`;
      if (hydratingRef.current.has(lockKey)) continue;

      hydratingRef.current.add(lockKey);
      const targetIdx = idx;
      const engineBase = engineBaseUrl(engine);
      const fallbackSrc =
        engineBase && !pane.entry.objectUrl
          ? `${engineBase}/image/render?path=${encodeURIComponent(sourceKey)}`
          : undefined;

      void createEditSessionFromSrc(src, sourceKey, fallbackSrc)
        .then((session) => {
          updateTabById(hydratingTabId, (tab) => ({
            ...tab,
            panes: tab.panes.map((p, pIdx) => {
              if (
                pIdx !== targetIdx ||
                p.entry?.path !== sourceKey ||
                p.editSession?.dirty ||
                p.editSession?.sourceKey === sourceKey
              ) {
                return p;
              }
              return { ...p, editSession: session };
            }),
          }));
        })
        .catch(() => {})
        .finally(() => {
          hydratingRef.current.delete(lockKey);
        });
    }
  }, [activeTabId, engine, paneCount, panes, studioOpen, updateTabById]);

  const handleTabContextMenu = (e: React.MouseEvent, tabId: string) => {
    e.preventDefault();
    e.stopPropagation();
    const tabIdx = tabs.findIndex((t) => t.id === tabId);
    const targetTab = tabs[tabIdx];
    const targetEntry =
      targetTab?.panes[targetTab.activePaneIndex]?.entry ??
      targetTab?.panes.find((p) => p.entry !== null)?.entry ??
      null;
    const targetPath = targetEntry?.originPath ?? targetEntry?.path;
    const canCopyPath = Boolean(
      targetPath &&
        !targetPath.startsWith("untitled://") &&
        !targetPath.startsWith("clipboard://") &&
        !targetPath.startsWith("item://") &&
        !targetPath.startsWith("edit://"),
    );

    const items: ContextMenuEntry[] = [
      ...(selectedTabIds.length > 1 && selectedTabIds.includes(tabId)
        ? [
            {
              id: "tab-merge-selected",
              label: `Merge ${selectedTabIds.length} Selected Tabs as Panes`,
              icon: Columns2,
              onSelect: mergeSelectedTabs,
            } satisfies ContextMenuEntry,
            { type: "separator" } satisfies ContextMenuEntry,
          ]
        : []),
      {
        id: "tab-new",
        label: "New Tab",
        shortcut: "Ctrl+T",
        icon: FilePlus2,
        onSelect: handleNewTab,
      },
      ...(isTauriRuntime()
        ? [
            {
              id: "tab-new-window",
              label: "Open Tab in New Window",
              icon: ExternalLink,
              onSelect: () => {
                void handleDetachTabToWindow(tabId);
              },
            } satisfies ContextMenuEntry,
          ]
        : []),
      { type: "separator" },
      {
        id: "tab-close",
        label: "Close Tab",
        shortcut: "Ctrl+W",
        icon: X,
        onSelect: () => requestCloseTab(tabId),
      },
      {
        id: "tab-close-others",
        label: "Close Other Tabs",
        disabled: tabs.length <= 1,
        onSelect: () => requestCloseOtherTabs(tabId),
      },
      {
        id: "tab-close-right",
        label: "Close Tabs to the Right",
        disabled: tabIdx < 0 || tabIdx >= tabs.length - 1,
        onSelect: () => requestCloseTabsToRight(tabId),
      },
      ...(canCopyPath && targetPath
        ? [
            { type: "separator" } satisfies ContextMenuEntry,
            {
              id: "tab-open-explorer",
              label: "Open in Explorer",
              icon: FolderOpen,
              onSelect: () => {
                void revealInExplorer(targetPath);
              },
            } satisfies ContextMenuEntry,
          ]
        : []),
    ];
    setContextMenu({ x: e.clientX, y: e.clientY, items });
  };
  const handleAppContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target;
    if (
      target instanceof HTMLElement &&
      target.closest('input, textarea, select, [contenteditable="true"]')
    ) {
      return;
    }

    e.preventDefault();
    const paneEl =
      target instanceof HTMLElement ? target.closest<HTMLElement>("[data-pane-index]") : null;
    const rawCtxIdx = paneEl ? Number(paneEl.dataset.paneIndex) : activePaneIndex;
    const ctxPaneIdx = Number.isFinite(rawCtxIdx) ? rawCtxIdx : activePaneIndex;
    const sess = activePane.editSession;
    const canUndoActive =
      Boolean(sess && (sess.undoStack.length > 0 || Boolean(sess.floating))) ||
      activePane.historyIndex > 0;
    const canRedoActive =
      Boolean(
        sess &&
          (sess.redoStack.length > 0 || Boolean(sess.floating?.redoTransforms?.length)),
      ) ||
      (activePane.historyIndex >= 0 && activePane.historyIndex < activePane.history.length - 1);

    const items: ContextMenuEntry[] = [];

    if (studioOpen && sess && (sess.floating || sess.selection)) {
      if (sess.floating) {
        items.push({
          id: "ctx-done-floating",
          label: "Done (Commit Move)",
          shortcut: "Enter",
          icon: Check,
          active: true,
          onSelect: () =>
            handleUpdateEditSession(activePaneIndex, commitFloatingSelection(sess, true)),
        });
        items.push({
          id: "ctx-revert-floating",
          label: "Revert Move",
          icon: RotateCcw,
          onSelect: () =>
            handleUpdateEditSession(activePaneIndex, cancelFloatingSelection(sess)),
        });
      } else if (sess.selection) {
        items.push({
          id: "ctx-crop-sel",
          label: "Crop to Selection",
          shortcut: "Ctrl+Shift+X",
          icon: Crop,
          onSelect: () =>
            handleUpdateEditSession(
              activePaneIndex,
              cropSessionToSelection(commitFloatingSelection(sess, false)),
            ),
        });
        items.push({
          id: "ctx-invert-sel",
          label: "Invert Selection",
          shortcut: "Ctrl+I",
          icon: Contrast,
          onSelect: () =>
            handleUpdateEditSession(activePaneIndex, {
              ...sess,
              selection: invertSelection(sess.width, sess.height, sess.selection),
              revision: sess.revision + 1,
            }),
        });
      }
      items.push({
        id: "ctx-clear-sel",
        label: "Clear Selected Pixels",
        shortcut: "Del",
        icon: Trash2,
        danger: true,
        onSelect: () => handleUpdateEditSession(activePaneIndex, clearSelectionPixels(sess)),
      });
      items.push({
        id: "ctx-deselect",
        label: "Deselect",
        shortcut: "Ctrl+D",
        icon: X,
        onSelect: () =>
          handleUpdateEditSession(activePaneIndex, commitFloatingSelection(sess, true)),
      });
      items.push({ type: "separator" });
    }

    if (activeEntry) {
      items.push(
        {
          id: "ctx-fit",
          label: "Fit to Window",
          shortcut: "F",
          icon: Maximize,
          onSelect: () => applyZoomFactor("fit"),
        },
        {
          id: "ctx-actual",
          label: "Actual Size (100%)",
          shortcut: "1",
          icon: Maximize,
          onSelect: () => applyZoomFactor("actual"),
        },
        {
          id: "ctx-zoom-in",
          label: "Zoom In",
          shortcut: "+",
          icon: ZoomIn,
          onSelect: () => applyZoomFactor(1.2),
        },
        {
          id: "ctx-zoom-out",
          label: "Zoom Out",
          shortcut: "-",
          icon: ZoomOut,
          onSelect: () => applyZoomFactor(1 / 1.2),
        },
        { type: "separator" },
        {
          id: "ctx-copy",
          label: "Copy Image",
          shortcut: "Ctrl+C",
          icon: Copy,
          onSelect: () => void handleCopyImage(false),
        },
        ...(canUndoActive || canRedoActive
          ? [
              {
                id: "ctx-undo",
                label: "Undo",
                shortcut: "Ctrl+Z",
                icon: Undo2,
                disabled: !canUndoActive,
                onSelect: handleUndo,
              } satisfies ContextMenuEntry,
              {
                id: "ctx-redo",
                label: "Redo",
                shortcut: "Ctrl+Y",
                icon: Redo2,
                disabled: !canRedoActive,
                onSelect: handleRedo,
              } satisfies ContextMenuEntry,
            ]
          : []),
        {
          id: "ctx-studio",
          label: studioOpen ? "Exit Edit Studio" : "Enter Edit Studio",
          shortcut: "E",
          icon: Paintbrush,
          active: studioOpen,
          disabled: activeIsNewImage && studioOpen,
          onSelect: () => setStudioOpen((v) => (activeIsNewImage ? true : !v)),
        },
        {
          id: "ctx-save",
          label: "Save",
          shortcut: "Ctrl+S",
          icon: Save,
          onSelect: () => void handleSavePane(activePaneIndex),
        },
        {
          id: "ctx-save-as",
          label: "Save As...",
          shortcut: "Ctrl+Shift+S",
          icon: Save,
          onSelect: () => {
            setSaveSuggestSame(false);
            setSaveModalOpen(true);
          },
        },
      );

      if (activePaneFiles.length > 1) {
        items.push(
          { type: "separator" },
          {
            id: "ctx-prev",
            label: "Previous Image",
            shortcut: "Left",
            icon: ChevronLeft,
            onSelect: handlePrev,
          },
          {
            id: "ctx-next",
            label: "Next Image",
            shortcut: "Right",
            icon: ChevronRight,
            onSelect: handleNext,
          },
        );
      }

      if (canCurtain || paneCount > 1) {
        items.push(
          { type: "separator" },
          ...(canCurtain
            ? [
                {
                  id: "ctx-curtain",
                  label: curtainMode ? "Disable Compare Curtain" : "Compare Curtain (A | B)",
                  shortcut: "B",
                  icon: Columns2,
                  active: curtainMode,
                  onSelect: handleToggleCurtain,
                } satisfies ContextMenuEntry,
              ]
            : []),
          ...(paneCount > 1
            ? [
                {
                  id: "ctx-sync",
                  label: syncPanZoom ? "Disable Sync Pan & Zoom" : "Sync Pan & Zoom",
                  shortcut: "S",
                  icon: Layers,
                  active: syncPanZoom,
                  onSelect: handleToggleSync,
                } satisfies ContextMenuEntry,
              ]
            : []),
        );
      }

      items.push(
        { type: "separator" },
        ...(paneCount > 1 && panes[ctxPaneIdx]?.entry
          ? [
              ...(paneCount === 2
                ? (() => {
                    const otherIdx = ctxPaneIdx === 0 ? 1 : 0;
                    const otherOccupied = Boolean(panes[otherIdx]?.entry);
                    return [
                      {
                        id: `ctx-pane-swap-${otherIdx}`,
                        label: otherOccupied
                          ? `Swap Pane ${PANE_LABELS[ctxPaneIdx]} ↔ Pane ${PANE_LABELS[otherIdx]}`
                          : `Move Pane ${PANE_LABELS[ctxPaneIdx]} → Pane ${PANE_LABELS[otherIdx]}`,
                        icon: ArrowLeftRight,
                        onSelect: () => swapOrMovePanes(ctxPaneIdx, otherIdx),
                      } satisfies ContextMenuEntry,
                    ];
                  })()
                : [
                    {
                      id: "ctx-pane-move-swap",
                      label: `Move / Swap Pane ${PANE_LABELS[ctxPaneIdx]}`,
                      icon: ArrowLeftRight,
                      submenu: Array.from({ length: paneCount }, (_, otherIdx) => otherIdx)
                        .filter((otherIdx) => otherIdx !== ctxPaneIdx)
                        .map((otherIdx) => {
                          const targetEntry = panes[otherIdx]?.entry;
                          return {
                            id: `ctx-pane-target-${otherIdx}`,
                            label: targetEntry
                              ? `Swap with Pane ${PANE_LABELS[otherIdx]} (${targetEntry.name})`
                              : `Move to Pane ${PANE_LABELS[otherIdx]} (Empty)`,
                            icon: ArrowLeftRight,
                            onSelect: () => swapOrMovePanes(ctxPaneIdx, otherIdx),
                          } satisfies ContextMenuEntry;
                        }),
                    } satisfies ContextMenuEntry,
                  ]),
              {
                id: "ctx-move-pane-tab",
                label: `Move Pane ${PANE_LABELS[ctxPaneIdx]} to New Tab`,
                icon: ExternalLink,
                onSelect: () => movePaneToNewTab(ctxPaneIdx),
              } satisfies ContextMenuEntry,
            ]
          : []),
        {
          id: "ctx-close-pane",
          label: "Close View",
          icon: X,
          danger: true,
          onSelect: () => requestClearPane(ctxPaneIdx),
        },
      );
    }

    if (items.length > 0) {
      items.push({ type: "separator" });
    }

    items.push(
      {
        id: "ctx-open-files",
        label: "Open Image(s)...",
        shortcut: "Ctrl+O",
        icon: ImagePlus,
        onSelect: () => void handleOpenFiles(),
      },
      {
        id: "ctx-open-folder",
        label: "Open Folder...",
        shortcut: "Ctrl+Shift+O",
        icon: FolderOpen,
        onSelect: () => void handleOpenFolder(),
      },
      {
        id: "ctx-new-image",
        label: "New Blank Canvas...",
        icon: FilePlus2,
        onSelect: () => requestNewImage(),
      },
      { type: "separator" },
      {
        id: "ctx-updates",
        label: updateInfo?.update_available
          ? `Update Available (v${updateInfo.latest_version})`
          : "Check for Updates...",
        icon: updateInfo?.update_available ? Sparkles : RefreshCw,
        active: Boolean(updateInfo?.update_available),
        onSelect: () => {
          setUpdateModalOpen(true);
          if (!checkingUpdates) void handleCheckUpdates(false);
        },
      },
      {
        id: "ctx-github",
        label: "Open GitHub Page",
        icon: ExternalLink,
        onSelect: () =>
          void openExternalUrl(updateInfo?.release_url || AXPRO_GITHUB_REPO_URL || AXPRO_GITHUB_RELEASES_URL),
      },
      {
        id: "ctx-settings",
        label: "Settings...",
        shortcut: "Ctrl+,",
        icon: Settings,
        onSelect: () => setSettingsModalOpen(true),
      },
      {
        id: "ctx-help",
        label: "Shortcuts & Diagnostics",
        shortcut: "F1",
        icon: HelpCircle,
        onSelect: () => setHelpModalOpen(true),
      },
    );

    setContextMenu({ x: e.clientX, y: e.clientY, items });
  };

  const gridClass =
    layout === "1"
      ? "grid-cols-1 grid-rows-1"
      : layout === "2h"
        ? "grid-cols-2 grid-rows-1"
        : layout === "2v"
          ? "grid-cols-1 grid-rows-2"
          : layout === "4"
            ? "grid-cols-2 grid-rows-2"
            : "grid-cols-3 grid-rows-2";

  return (
    <div
      onContextMenu={handleAppContextMenu}
      className="h-screen w-screen flex flex-col bg-neutral-950 text-neutral-100 overflow-hidden"
    >
      <TitleBar
        activeEntry={activeEntry}
        studioOpen={studioOpen}
        curtainMode={curtainMode}
        isDirty={isPaneDirty(activePane)}
        appVersion={appVersion}
        updateAvailable={Boolean(updateInfo?.update_available)}
        latestVersion={updateInfo?.latest_version}
        selectedTabCount={selectedTabIds.length}
        onMergeSelectedTabs={mergeSelectedTabs}
        onClearTabSelection={() => setSelectedTabIds([])}
        onOpenUpdateModal={() => {
          setUpdateModalOpen(true);
          if (!checkingUpdates) void handleCheckUpdates(false);
        }}
      />
      <TopToolbar
        activeEntry={activeEntry}
        imageInfo={imageInfo}
        naturalSize={activePane.naturalSize}
        zoom={activePane.transform.zoom}
        fitMode={activePane.transform.fitMode}
        backdrop={backdrop}
        layout={layout}
        syncPanZoom={syncPanZoom}
        curtainMode={curtainMode}
        canCurtain={canCurtain}
        engine={engine}
        studioOpen={studioOpen}
        batchRunning={
          activeBatchJob?.status === "running" || activeBatchJob?.status === "cancelling"
        }
        copySuccess={copySuccess}
        saveSuccess={saveSuccess}
        isDirty={isPaneDirty(activePane)}
        onNewFile={() => requestNewImage()}
        onOpenFile={() => void handleOpenFiles()}
        onOpenFolder={() => void handleOpenFolder()}
        onSave={() => void handleSavePane(activePaneIndex)}
        onSaveAs={() => {
          setSaveSuggestSame(false);
          setSaveModalOpen(true);
        }}
        onOpenBatch={() => setBatchModalOpen(true)}
        onOpenSettings={() => setSettingsModalOpen(true)}
        onOpenHelp={() => setHelpModalOpen(true)}
        onZoomIn={() => applyZoomFactor(1.2)}
        onZoomOut={() => applyZoomFactor(1 / 1.2)}
        onZoomActual={() => applyZoomFactor("actual")}
        onZoomFit={() => applyZoomFactor("fit")}
        onCycleBackdrop={handleCycleBackdrop}
        onSetLayout={handleLayoutChange}
        onToggleSync={handleToggleSync}
        onToggleCurtain={handleToggleCurtain}
        onCopyImage={() => void handleCopyImage()}
        onToggleStudio={() => setStudioOpen((v) => (activeIsNewImage ? true : !v))}
      />

      <TabBar
        tabs={tabBarItems}
        activeTabId={activeTabId}
        selectedTabIds={selectedTabIds}
        onSelectTab={handleTabClick}
        onCloseTab={requestCloseTab}
        onNewTab={handleNewTab}
        onReorderTabs={handleReorderTabs}
        onDetachTab={(tabId, sx, sy) => {
          void handleDetachTabToWindow(tabId, sx, sy);
        }}
        onContextMenuTab={handleTabContextMenu}
      />

      {studioOpen && (
        <EditToolOptionsBar
          settings={editToolSettings}
          session={activePane.editSession}
          busy={studioBusy}
          floating={activePane.editSession?.floating ?? null}
          spacePanning={spacePanning}
          onChange={handleEditToolChange}
          onUpdateSession={(next) => handleUpdateEditSession(activePaneIndex, next)}
        />
      )}

      <div className="flex-1 min-h-0 flex">
        {studioOpen && (
          <EditToolDock settings={editToolSettings} onChange={handleEditToolChange} />
        )}

        {/* Multi-pane or Curtain Viewport Grid */}
        <main className={`flex-1 min-w-0 min-h-0 grid ${gridClass} gap-[1px] bg-neutral-800`}>
          {Array.from({ length: paneCount }).map((_, idx) => {
            const pane = panes[idx];
            const paneFileIdx = findEntryIndexInPane(pane);
            const showCurtain = curtainMode && idx === 0 && panes[1].entry !== null;
            const prevHistoryEntry =
              pane.historyIndex > 0 ? pane.history[pane.historyIndex - 1] : pane.entry;
            const restoreSrc = prevHistoryEntry ? resolveImageSrc(prevHistoryEntry, engine) : null;
            const liveSrcOverride =
              studioOpen && maskEditor.active && idx === activePaneIndex && pane.editSession?.dirty
                ? exportSessionPngDataUrl(pane.editSession)
                : null;
            return (
              <ViewerPane
                key={idx}
                paneIndex={idx}
                paneLabel={PANE_LABELS[idx]}
                isActive={idx === activePaneIndex}
                showPaneChrome={paneCount > 1}
                entry={pane.entry}
                previewSrc={pane.previewDataUrl ?? liveSrcOverride}
                compareEntry={showCurtain ? panes[1].entry : null}
                beforeLabel={panes[0].entry ? `A: ${panes[0].entry.name}` : "Pane A"}
                afterLabel={panes[1].entry ? `B: ${panes[1].entry.name}` : "Pane B"}
                overlays={pane.overlays}
                onOverlayClick={(_box, boxIdx) => {
                  setActivePaneIndex(idx);
                  setInspectIdx(boxIdx);
                }}
                onExitPreview={() => handleExitPreview(idx)}
                cropActive={studioOpen && cropActive && idx === activePaneIndex}
                cropRect={idx === activePaneIndex ? cropRect : null}
                onCropChange={setCropRect}
                maskEditor={
                  studioOpen && idx === activePaneIndex ? maskEditor : undefined
                }
                maskRestoreSrc={idx === activePaneIndex ? restoreSrc : null}
                maskCanvasRef={idx === activePaneIndex ? maskCanvasRef : undefined}
                onCanUndoMaskStroke={setCanUndoMaskStroke}
                engine={engine}
                backdrop={backdrop}
                transform={pane.transform}
                canPrev={paneFileIdx > 0}
                canNext={paneFileIdx >= 0 && paneFileIdx < pane.files.length - 1}
                isDraggingOver={isDraggingOver && idx === activePaneIndex}
                isPaneDragSource={paneDrag?.sourceIdx === idx}
                paneDropKind={
                  paneDrag && paneDrag.targetIdx === idx
                    ? pane.entry
                      ? "swap"
                      : "move"
                    : null
                }
                onStartPaneDrag={
                  paneCount > 1 && pane.entry ? (e) => startPaneDrag(idx, e) : undefined
                }
                editSession={pane.editSession}
                isEditMode={studioOpen}
                toolSettings={editToolSettings}
                spacePanning={spacePanning}
                onUpdateEditSession={(next) => handleUpdateEditSession(idx, next)}
                onPickColor={handlePickColor}
                onEditTelemetry={emitEditTelemetry}
                onDeselectEdit={() => {
                  if (!pane.editSession) return;
                  handleUpdateEditSession(idx, commitFloatingSelection(pane.editSession, true));
                }}
                onFocus={() => setActivePaneIndex(idx)}
                onClearPane={() => requestClearPane(idx)}
                onTransformChange={(next, delta) => handlePaneTransform(idx, next, delta)}
                onNaturalSize={(size) => {
                  setPanes((prev) =>
                    prev.map((p, pIdx) => (pIdx === idx ? { ...p, naturalSize: size } : p)),
                  );
                }}
                onPrev={() => {
                  setActivePaneIndex(idx);
                  stepPaneFile(idx, -1);
                }}
                onNext={() => {
                  setActivePaneIndex(idx);
                  stepPaneFile(idx, 1);
                }}
                onOpenFile={() => void handleOpenFiles(idx)}
                onOpenFolder={() => void handleOpenFolder(idx)}
              />
            );
          })}
        </main>

        {studioOpen && (
          <StudioPanel
            paneLabel={PANE_LABELS[activePaneIndex]}
            activeEntry={activeEntry}
            resolveEffectiveEntry={resolveActiveEffectiveEntry}
            naturalSize={activePane.naturalSize}
            engine={engine}
            tools={tools}
            pluginErrors={pluginErrors}
            pluginsDir={pluginsDir}
            canUndo={
              Boolean(
                activePane.editSession &&
                  (activePane.editSession.undoStack.length > 0 ||
                    Boolean(activePane.editSession.floating)),
              ) || activePane.historyIndex > 0
            }
            canRedo={
              Boolean(
                activePane.editSession &&
                  (activePane.editSession.redoStack.length > 0 ||
                    Boolean(activePane.editSession.floating?.redoTransforms?.length)),
              ) ||
              (activePane.historyIndex >= 0 &&
                activePane.historyIndex < activePane.history.length - 1)
            }
            canReset={Boolean(activePane.editSession?.dirty) || activePane.historyIndex > 0}
            historyCount={
              (activePane.editSession?.undoStack.length ?? 0) +
              Math.max(0, activePane.history.length - 1)
            }
            historyIndex={
              (activePane.editSession?.undoStack.length ?? 0) +
              Math.max(0, activePane.historyIndex)
            }
            overlays={activePane.overlays}
            hasPreview={activePane.previewDataUrl !== null}
            separatedItems={activePane.separatedItems}
            customNames={activePane.customNames}
            cropActive={cropActive}
            cropRect={cropRect}
            maskEditor={maskEditor}
            canUndoMaskStroke={canUndoMaskStroke}
            aiStatus={aiStatus}
            aiDownloadProgress={aiDownloadProgress}
            captionModelId={captionModelId}
            onChangeCaptionModel={setCaptionModelId}
            busy={studioBusy}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onReset={handleResetEdits}
            onTransform={(opts) => void handleTransform(opts)}
            onToggleCrop={() => {
              setMaskEditor((m) => ({ ...m, active: false }));
              handleToggleCrop();
            }}
            onApplyCrop={handleApplyCrop}
            onMaskEditorChange={(next) => {
              if (next.active) {
                setCropActive(false);
                handleExitPreview(activePaneIndex);
              }
              setMaskEditor(next);
            }}
            onUndoMaskStroke={() => maskCanvasRef.current?.undoStroke()}
            onApplyMask={() => {
              const dataUrl = maskCanvasRef.current?.exportPngDataUrl();
              setMaskEditor((m) => ({ ...m, active: false }));
              if (dataUrl) {
                pushPaneEdit(activePaneIndex, dataUrl, "Mask Touch-Up");
              }
            }}
            onCancelMask={() => setMaskEditor((m) => ({ ...m, active: false }))}
            onAIStatusUpdated={(next) => setAiStatus(next)}
            onExitPreview={() => handleExitPreview(activePaneIndex)}
            onPreviewResult={(res, outFmt, outQual) => {
              const items = Array.isArray(res.metadata?.items)
                ? (res.metadata.items as SeparatedItemMeta[])
                : [];
              setInspectFormat(outFmt);
              setInspectQuality(outQual);
              setPanes((prev) =>
                prev.map((p, i) =>
                  i === activePaneIndex
                    ? {
                        ...p,
                        overlays: res.overlays,
                        previewDataUrl: res.result_data_url,
                        separatedItems: items,
                      }
                    : p,
                ),
              );
            }}
            onInspectItem={(idx, outFmt, outQual) => {
              setInspectFormat(outFmt);
              setInspectQuality(outQual);
              setInspectIdx(idx);
            }}
            onApplyAutoNames={(namesMap) => {
              setPanes((prev) =>
                prev.map((p, i) => {
                  if (i !== activePaneIndex) return p;
                  const nextNames = { ...p.customNames, ...namesMap };
                  const nextOverlays = p.overlays.map((ov) => {
                    const renamed = namesMap[ov.id];
                    if (!renamed) return ov;
                    const itemNum = ov.id.replace("item_", "");
                    return { ...ov, label: `#${itemNum} ${renamed}` };
                  });
                  return { ...p, customNames: nextNames, overlays: nextOverlays };
                }),
              );
            }}
            onToolImageResult={(dataUrl, label) => pushPaneEdit(activePaneIndex, dataUrl, label)}
            onOpenExtractedPaths={async (paths) => {
              const entries = await inspectDroppedPaths(paths.slice(0, 6));
              if (entries.length > 0) {
                populateMultipleEntries(entries);
              }
            }}
            onToolsReloaded={(nextTools, nextErrors) => {
              setTools(nextTools);
              setPluginErrors(nextErrors);
            }}
          />
        )}
      </div>

      {studioOpen && (
        <EditStatusBar
          paneLabel={PANE_LABELS[activePaneIndex]}
          paneIndex={activePaneIndex}
          session={activePane.editSession}
          floating={activePane.editSession?.floating ?? null}
          zoom={activePane.transform.zoom}
          toolSettings={editToolSettings}
          subscribeTelemetry={subscribeEditTelemetry}
          onClearSelection={() => {
            if (!activePane.editSession) return;
            handleUpdateEditSession(
              activePaneIndex,
              commitFloatingSelection(activePane.editSession, true),
            );
          }}
          onDeleteSelectionPixels={() => {
            if (!activePane.editSession) return;
            handleUpdateEditSession(
              activePaneIndex,
              clearSelectionPixels(activePane.editSession),
            );
          }}
          onCropToSelection={() => {
            if (!activePane.editSession) return;
            handleUpdateEditSession(
              activePaneIndex,
              cropSessionToSelection(commitFloatingSelection(activePane.editSession, false)),
            );
          }}
          onInvertSelection={() => {
            if (!activePane.editSession) return;
            const settled = activePane.editSession.floating
              ? commitFloatingSelection(activePane.editSession, false)
              : activePane.editSession;
            handleUpdateEditSession(activePaneIndex, {
              ...settled,
              selection: invertSelection(settled.width, settled.height, settled.selection),
              revision: settled.revision + 1,
            });
          }}
          onCommitFloating={() => {
            if (!activePane.editSession) return;
            handleUpdateEditSession(
              activePaneIndex,
              commitFloatingSelection(activePane.editSession, true),
            );
          }}
          onCancelFloating={() => {
            if (!activePane.editSession) return;
            handleUpdateEditSession(
              activePaneIndex,
              cancelFloatingSelection(activePane.editSession),
            );
          }}
        />
      )}

      <Filmstrip
        files={activePaneFiles}
        activePath={activeEntry ? (activeEntry.originPath ?? activeEntry.path) : null}
        paneLabel={PANE_LABELS[activePaneIndex]}
        showPaneBadge={paneCount > 1}
        engine={engine}
        onSelect={(item) => {
          if (isPaneDirty(activePane)) {
            setPendingUnsaved({ kind: "select_entry", paneIndex: activePaneIndex, entry: item });
            return;
          }
          setPaneEntry(activePaneIndex, item);
        }}
        onMiddleClick={(item) => openEntryInNewTab(item)}
      />

      <NewImageModal
        open={newModalOpen}
        clipboardFallbackSize={
          lastCopiedRegionRef.current
            ? { width: lastCopiedRegionRef.current.w, height: lastCopiedRegionRef.current.h }
            : null
        }
        onClose={() => setNewModalOpen(false)}
        onCreate={handleCreateNewImage}
      />

      <UnsavedChangesModal
        open={pendingUnsaved !== null}
        targetDescription={
          pendingUnsaved?.kind === "app" || pendingUnsaved?.kind === "close_tabs"
            ? pendingUnsaved.dirtyTargets.length > 1
              ? `${pendingUnsaved.dirtyTargets.length} unsaved documents`
              : (() => {
                  const first = pendingUnsaved.dirtyTargets[0];
                  const t = tabs.find((x) => x.id === first?.tabId);
                  const p = first ? t?.panes[first.paneIndex] : undefined;
                  return `Pane ${PANE_LABELS[first?.paneIndex ?? 0]} (${p?.entry?.name ?? "Image"})`;
                })()
            : pendingUnsaved
              ? `Pane ${PANE_LABELS[pendingUnsaved.paneIndex]} (${panes[pendingUnsaved.paneIndex]?.entry?.name ?? "Image"})`
              : "This document"
        }
        onCancel={() => {
          continueAfterSaveRef.current = null;
          setPendingUnsaved(null);
        }}
        onDiscard={() => {
          const pending = pendingUnsaved;
          setPendingUnsaved(null);
          continueAfterSaveRef.current = null;
          if (!pending) return;
          void runPendingUnsavedAction(pending);
        }}
        onSave={() => {
          const pending = pendingUnsaved;
          if (!pending) return;
          if (pending.kind === "app" || pending.kind === "close_tabs") {
            const first = pending.dirtyTargets[0];
            if (!first) return;
            switchToTab(first.tabId);
            updateTabById(first.tabId, (tab) => ({ ...tab, activePaneIndex: first.paneIndex }));
            continueAfterSaveRef.current = pending;
            setPendingUnsaved(null);
            void handleSavePane(first.paneIndex);
            return;
          }
          continueAfterSaveRef.current = pending;
          setPendingUnsaved(null);
          void handleSavePane(pending.paneIndex);
        }}
      />

      <PasteSizeModal
        open={pendingPaste !== null}
        imageWidth={pendingPaste?.imageWidth ?? 0}
        imageHeight={pendingPaste?.imageHeight ?? 0}
        canvasWidth={pendingPaste?.canvasWidth ?? 0}
        canvasHeight={pendingPaste?.canvasHeight ?? 0}
        onCancel={cancelPendingPaste}
        onSelect={(mode) => {
          const pending = pendingPaste;
          setPendingPaste(null);
          if (!pending) return;
          try {
            applyPastedImage(pending.tabId, pending.paneIndex, pending.image, mode);
          } finally {
            URL.revokeObjectURL(pending.objectUrl);
          }
        }}
      />

      <DropActionModal
        open={pendingDrop !== null}
        fileNames={
          pendingDrop
            ? pendingDrop.entries.length > 0
              ? pendingDrop.entries.map((item) => item.name)
              : pendingDrop.paths.map((p) => p.split(/[\\/]/).pop() || p)
            : []
        }
        isEditMode={studioOpen}
        splitPaneDisabled={panes.filter((p) => p.entry !== null).length >= 6}
        splitPaneSubtitle={(() => {
          const occupied = panes.filter((p) => p.entry !== null).length;
          const free = 6 - occupied;
          if (free <= 0) return "All 6 split panes are already occupied.";
          return `Open in available split pane (${free} of 6 slot${free === 1 ? "" : "s"} free).`;
        })()}
        onCancel={() => setPendingDrop(null)}
        onOpenNewTab={async () => {
          const drop = pendingDrop;
          setPendingDrop(null);
          if (!drop) return;
          if (drop.entries.length > 6) {
            setPendingSplitLimit({
              entries: drop.entries,
              maxCount: 6,
              occupiedCount: 0,
              mode: "new_tab",
            });
            return;
          }
          if (drop.entries.length > 0) {
            openEntriesInNewTab(drop.entries);
            return;
          }
          if (drop.paths[0]) {
            try {
              const listing = await openPath(drop.paths[0]);
              const chosen =
                listing.files.find((f) => f.path === listing.active_file) ??
                listing.files[0] ??
                null;
              if (chosen) {
                openEntryInNewTab(chosen, listing.files);
              }
            } catch (err) {
              console.error("Failed to open dropped path in new tab:", err);
            }
          }
        }}
        onOpenSplitPane={async () => {
          const drop = pendingDrop;
          setPendingDrop(null);
          if (!drop) return;
          const curPanes = panesRef.current;
          const occupiedCount = curPanes.filter((p) => p.entry !== null).length;
          const freeCount = 6 - occupiedCount;
          if (freeCount <= 0) return;

          let resolved = drop.entries;
          let resolvedListing: ImageEntry[] | undefined;
          if (resolved.length === 0 && drop.paths[0]) {
            try {
              const listing = await openPath(drop.paths[0]);
              const chosen =
                listing.files.find((f) => f.path === listing.active_file) ??
                listing.files[0] ??
                null;
              if (chosen) {
                resolved = [chosen];
                resolvedListing = listing.files;
              }
            } catch {
              return;
            }
          }
          if (resolved.length === 0) return;

          if (resolved.length > freeCount) {
            setPendingSplitLimit({
              entries: resolved,
              maxCount: freeCount,
              occupiedCount,
              mode: "current_tab",
            });
            return;
          }
          openEntriesIntoFreePanes(resolved, undefined, resolvedListing);
        }}
        onPrimaryTargetAction={async () => {
          const drop = pendingDrop;
          setPendingDrop(null);
          if (!drop) return;
          const targetIdx = drop.targetPaneIndex;

          if (studioOpen) {
            let entriesToAdd = drop.entries;
            if (entriesToAdd.length === 0 && drop.paths[0]) {
              try {
                const listing = await openPath(drop.paths[0]);
                const chosen =
                  listing.files.find((f) => f.path === listing.active_file) ??
                  listing.files[0] ??
                  null;
                if (chosen) entriesToAdd = [chosen];
              } catch {
                return;
              }
            }
            if (entriesToAdd.length === 0) return;

            const targetPane = panesRef.current[targetIdx];
            if (!targetPane?.entry) return;
            let session = targetPane.editSession;
            if (!session) {
              const baseSrc = resolveImageSrc(targetPane.entry, engine);
              if (!baseSrc) return;
              const engineBase = engineBaseUrl(engine);
              const fallbackSrc =
                engineBase && !targetPane.entry.objectUrl
                  ? `${engineBase}/image/render?path=${encodeURIComponent(targetPane.entry.path)}`
                  : undefined;
              session = await createEditSessionFromSrc(
                baseSrc,
                targetPane.entry.path,
                fallbackSrc,
              );
            }
            for (const entry of entriesToAdd) {
              const layerSrc = resolveImageSrc(entry, engine);
              if (!layerSrc) continue;
              session = await addImageLayerFromSrc(session, layerSrc, entry.name);
            }
            const nextSession = session;
            setPanes((prev) =>
              prev.map((p, i) => (i === targetIdx ? { ...p, editSession: nextSession } : p)),
            );
            return;
          }

          if (isPaneDirty(panesRef.current[targetIdx])) {
            setPendingUnsaved({
              kind: "drop_paths",
              paneIndex: targetIdx,
              paths: drop.paths,
            });
            return;
          }
          if (drop.entries.length > 1) {
            populateMultipleEntries(drop.entries);
            return;
          }
          if (drop.paths[0]) {
            void loadTargetPathRef.current(drop.paths[0], targetIdx);
          }
        }}
      />

      <SplitPaneLimitModal
        open={pendingSplitLimit !== null}
        entries={pendingSplitLimit?.entries ?? []}
        maxCount={pendingSplitLimit?.maxCount ?? 6}
        occupiedCount={pendingSplitLimit?.occupiedCount ?? 0}
        targetLabel={pendingSplitLimit?.mode === "new_tab" ? "New Tab" : "Split View"}
        onCancel={() => setPendingSplitLimit(null)}
        onConfirm={(selected) => {
          const pending = pendingSplitLimit;
          setPendingSplitLimit(null);
          if (!pending || selected.length === 0) return;
          if (pending.mode === "new_tab") {
            openEntriesInNewTab(selected);
            return;
          }
          openEntriesIntoFreePanes(selected, pending.preferredPaneIndex);
        }}
      />

      <SaveAsModal
        open={saveModalOpen}
        entry={saveModalEntry}
        imageInfo={imageInfo}
        formats={exportFormats}
        engine={engine}
        backdrop={backdrop}
        suggestSameFormat={saveSuggestSame}
        hasFreeSplitPane={panes.some((p) => p.entry === null)}
        onClose={() => {
          continueAfterSaveRef.current = null;
          setSaveModalOpen(false);
        }}
        onSaved={async (savedPath, openInComparePane) => {
          setSaveModalOpen(false);
          const savedName = savedPath.split(/[\\/]/).pop() || "Saved.png";
          const savedExt = savedName.split(".").pop()?.toLowerCase() || "png";
          setPanes((prev) =>
            prev.map((p, i) =>
              i === activePaneIndex
                ? {
                    ...p,
                    entry: p.entry
                      ? { ...p.entry, originPath: savedPath, name: savedName, ext: savedExt }
                      : p.entry,
                    savedHistoryIndex: p.historyIndex,
                    editSession: p.editSession
                      ? { ...p.editSession, dirty: false, diskOverwritten: true }
                      : null,
                  }
                : p,
            ),
          );
          setSaveSuccess(true);
          setTimeout(() => setSaveSuccess(false), 1400);
          if (continueAfterSaveRef.current) {
            finalizePendingCloseAfterSave(activePaneIndex);
            return;
          }
          if (openInComparePane) {
            if (!panesRef.current.some((p) => p.entry === null)) return;
            try {
              const listing = await openPath(savedPath);
              const chosen =
                listing.files.find((f) => f.path === listing.active_file) ??
                listing.files[0] ??
                null;
              if (chosen) {
                openEntriesIntoFreePanes([chosen], undefined, listing.files);
                return;
              }
            } catch {
              // Fall back to direct inspect when path lookup is unavailable
            }
            const entries = await inspectDroppedPaths([savedPath]);
            if (entries[0]) {
              openEntriesIntoFreePanes([entries[0]], undefined, [entries[0]]);
            }
          }
        }}
      />

      <ItemInspectorModal
        open={inspectIdx !== null}
        items={activePane.separatedItems}
        overlays={activePane.overlays}
        activeIndex={inspectIdx ?? 0}
        previewDataUrl={activePane.previewDataUrl}
        sourceDir={
          activeEntry
            ? parentDirOf(activeEntry.originPath ?? activeEntry.path)
            : undefined
        }
        defaultFormat={inspectFormat}
        defaultQuality={inspectQuality}
        customNames={activePane.customNames}
        formats={exportFormats}
        engine={engine}
        backdrop={backdrop}
        aiStatus={aiStatus}
        captionModels={captionModels}
        captionModelId={captionModelId}
        onChangeCaptionModel={setCaptionModelId}
        onAIStatusUpdated={(next) => setAiStatus(next)}
        onChangeIndex={(idx) => setInspectIdx(idx)}
        onRename={(itemId, newName) => {
          setPanes((prev) =>
            prev.map((p, i) => {
              if (i !== activePaneIndex) return p;
              const nextNames = { ...p.customNames, [itemId]: newName };
              const nextOverlays = p.overlays.map((ov) => {
                if (ov.id !== itemId) return ov;
                const itemNum = itemId.replace("item_", "");
                return { ...ov, label: newName.trim() ? `#${itemNum} ${newName.trim()}` : ov.label };
              });
              return { ...p, customNames: nextNames, overlays: nextOverlays };
            }),
          );
        }}
        onOpenInPane={(dataUrl, fileName, targetPane) => {
          const entry: ImageEntry = {
            path: `item://${Date.now()}/${fileName}`,
            name: fileName,
            ext: "png",
            size_bytes: dataUrlByteSize(dataUrl),
            browser_native: true,
            objectUrl: dataUrl,
            originPath: activeEntry?.originPath ?? activeEntry?.path,
          };
          if (targetPane === "paneB") {
            const targetIdx = activePaneIndex === 0 ? 1 : 0;
            setPaneEntry(targetIdx, entry);
            if (layout === "1") setLayout("2h");
            setActivePaneIndex(targetIdx);
          } else {
            setPaneEntry(activePaneIndex, entry);
          }
        }}
        onClose={() => setInspectIdx(null)}
      />

      <BatchModal
        open={batchModalOpen}
        folderFiles={activePaneFiles}
        formats={exportFormats}
        engine={engine}
        activeBatchJob={activeBatchJob}
        aiStatus={aiStatus}
        captionModels={captionModels}
        captionModelId={captionModelId}
        onChangeCaptionModel={setCaptionModelId}
        onAIStatusUpdated={(next) => setAiStatus(next)}
        onBatchJobChange={setActiveBatchJob}
        onOpenOutputsInSplit={async (paths) => {
          const entries = await inspectDroppedPaths(paths.slice(0, 6));
          if (entries.length > 0) populateMultipleEntries(entries);
        }}
        onClose={() => setBatchModalOpen(false)}
      />

      <SettingsModal
        open={settingsModalOpen}
        settings={appSettings}
        saving={settingsSaving}
        saveError={settingsSaveError}
        onUpdateSettings={(next) => {
          void handleUpdateAppSettings(next);
        }}
        onOpenDiagnostics={() => {
          setSettingsModalOpen(false);
          setHelpModalOpen(true);
        }}
        onClose={() => setSettingsModalOpen(false)}
      />

      <DiagnosticsModal
        open={helpModalOpen}
        engine={engine}
        aiStatus={aiStatus}
        pluginsDir={pluginsDir}
        pluginErrors={pluginErrors}
        appVersion={appVersion}
        updateAvailable={Boolean(updateInfo?.update_available)}
        latestVersion={updateInfo?.latest_version}
        onCheckUpdates={() => {
          setHelpModalOpen(false);
          setUpdateModalOpen(true);
          void handleCheckUpdates(false);
        }}
        onAIStatusUpdated={(next) => setAiStatus(next)}
        onClose={() => setHelpModalOpen(false)}
      />

      <UpdateModal
        open={updateModalOpen}
        appVersion={appVersion}
        updateInfo={updateInfo}
        checking={checkingUpdates}
        checkError={updateError}
        onCheckNow={() => handleCheckUpdates(false)}
        onClose={() => setUpdateModalOpen(false)}
      />

      {paneDrag && (
        <div
          style={{ left: `${paneDrag.clientX + 14}px`, top: `${paneDrag.clientY + 14}px` }}
          className="fixed z-50 pointer-events-none flex items-center gap-2 px-3 py-1.5 rounded-lg bg-neutral-950/92 border border-sky-400/60 shadow-2xl text-[11px] text-neutral-100 max-w-[280px]"
        >
          <ArrowLeftRight className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span className="truncate font-medium">{paneDrag.label}</span>
          {paneDrag.targetIdx !== null && (
            <span className="shrink-0 text-sky-300 font-semibold">
              {panes[paneDrag.targetIdx]?.entry
                ? `↔ ${PANE_LABELS[paneDrag.targetIdx]}`
                : `→ ${PANE_LABELS[paneDrag.targetIdx]}`}
            </span>
          )}
        </div>
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
