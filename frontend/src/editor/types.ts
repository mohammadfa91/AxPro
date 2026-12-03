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
  | "select_bspline"
  | "wand"
  | "line"
  | "shape"
  | "text"
  | "hand";

export type ShapeTemplateId =
  | "rect"
  | "rounded_rect"
  | "ellipse"
  | "triangle"
  | "right_triangle"
  | "diamond"
  | "pentagon"
  | "hexagon"
  | "octagon"
  | "star5"
  | "star6"
  | "burst"
  | "arrow_right"
  | "arrow_left"
  | "arrow_up"
  | "arrow_down"
  | "arrow_double"
  | "chevron"
  | "callout"
  | "cross"
  | "heart"
  | "cloud"
  | "lightning";

export type ShapeDrawMode = "filled" | "outline" | "both";

export type TextAlignMode = "left" | "center" | "right";

export interface TextToolMeta {
  text: string;
  fontFamily: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  align: TextAlignMode;
  color: string;
  strokeColor: string;
  strokeWidth: number;
  opacity: number; // 0..1
}

export interface ShapeToolMeta {
  template: ShapeTemplateId;
  mode: ShapeDrawMode;
  primaryColor: string;
  secondaryColor: string;
  strokeWidth: number;
  opacity: number; // 0..1
}

export interface LineToolMeta {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  strokeWidth: number;
  opacity: number; // 0..1
}

export interface EditToolSettings {
  tool: EditToolId;
  primaryColor: string;
  secondaryColor: string;
  brushSize: number; // 1..128 px
  hardness: number; // 0..100 %
  opacity: number; // 1..100 %
  tolerance: number; // 0..255 for bucket & magic wand
  antialiased: boolean;
  selectionFeather: number; // 0..25 px soft edge feather
  lineWidth: number; // 1..64 px straight line thickness
  shapeTemplate: ShapeTemplateId;
  shapeMode: ShapeDrawMode;
  shapeStrokeWidth: number; // 1..64 px
  textFontFamily: string;
  textFontSize: number; // 8..240 px
  textBold: boolean;
  textItalic: boolean;
  textAlign: TextAlignMode;
  textStrokeWidth: number; // 0..16 px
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

export interface FloatingTransformSnapshot {
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  flipX?: boolean;
  flipY?: boolean;
  rotationRad: number;
  pivotOffsetX: number;
  pivotOffsetY: number;
  lineMeta?: LineToolMeta;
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
  /** Selection that existed before this floating overlay was mounted/lifted (restored on cancel) */
  priorSelection?: EditSelection | null;
  /** Per-gesture floating transform undo/redo history before committing to layer */
  undoTransforms?: FloatingTransformSnapshot[];
  redoTransforms?: FloatingTransformSnapshot[];
  /** Present when floating transform represents a live editable vector shape */
  shapeMeta?: ShapeToolMeta;
  /** Present when floating transform represents live editable text on the active layer */
  textMeta?: TextToolMeta;
  /** Present when floating transform represents an editable straight line */
  lineMeta?: LineToolMeta;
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
