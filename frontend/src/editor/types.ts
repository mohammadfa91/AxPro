export type EditBlendMode =
  | "normal"
  | "multiply"
  | "screen"
  | "overlay"
  | "darken"
  | "lighten";

export type EditToolId =
  | "brush"
  | "pencil"
  | "eraser"
  | "bucket"
  | "eyedropper"
  | "move"
  | "select_rect"
  | "select_ellipse"
  | "select_lasso"
  | "wand"
  | "hand";

export interface EditToolSettings {
  tool: EditToolId;
  primaryColor: string;
  secondaryColor: string;
  brushSize: number; // 1..128 px
  hardness: number; // 0..100 %
  opacity: number; // 1..100 %
  tolerance: number; // 0..255 for bucket & magic wand
  antialiased: boolean;
}

export interface SelectionRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface EditLiveTelemetry {
  paneIndex: number;
  cursorX: number | null;
  cursorY: number | null;
  liveSelection: SelectionRect | null;
  liveTransform: { x: number; y: number; w: number; h: number; angleDeg: number } | null;
  hoverColor: { hex: string; r: number; g: number; b: number; a: number } | null;
}

export interface EditSelection {
  width: number;
  height: number;
  bounds: SelectionRect;
  /** Optional per-pixel selection mask (0 = unselected, 255 = selected). Omit for pure rectangle. */
  mask?: Uint8Array;
}

export interface FloatingSelectionState {
  layerId: string;
  /** Original full layer snapshot before lift (for clean cancel / atomic Undo) */
  beforeCanvas: HTMLCanvasElement;
  /** Underlying layer with lifted source pixels cleared */
  baseCanvas: HTMLCanvasElement;
  /** Unclipped extracted bitmap so dragging outside viewport never crops pixels */
  bitmap: HTMLCanvasElement;
  origBounds: SelectionRect;
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  flipX?: boolean;
  flipY?: boolean;
  rotationRad: number;
  pivotOffsetX: number;
  pivotOffsetY: number;
  label: string;
}

export interface EditLayer {
  id: string;
  name: string;
  visible: boolean;
  opacity: number; // 0..100
  blendMode: EditBlendMode;
  canvas: HTMLCanvasElement;
}

export interface LayerMetaSnapshot {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  blendMode: EditBlendMode;
  canvas: HTMLCanvasElement;
}

export type EditHistoryOp =
  | {
      kind: "patch";
      layerId: string;
      x: number;
      y: number;
      width: number;
      height: number;
      before: ImageData;
      after: ImageData;
      label: string;
    }
  | {
      kind: "layers";
      before: LayerMetaSnapshot[];
      after: LayerMetaSnapshot[];
      beforeActiveId: string;
      afterActiveId: string;
      label: string;
    };

export interface EditSession {
  width: number;
  height: number;
  sourceKey: string;
  layers: EditLayer[];
  activeLayerId: string;
  selection: EditSelection | null;
  floating?: FloatingSelectionState | null;
  undoStack: EditHistoryOp[];
  redoStack: EditHistoryOp[];
  dirty: boolean;
  /** True once this session overwrote its disk target, so undoing back to step 0 stays dirty. */
  diskOverwritten?: boolean;
  revision: number;
}
