import { convertFileSrc, invoke } from "@tauri-apps/api/core";

export interface ImageEntry {
  path: string;
  name: string;
  ext: string;
  size_bytes: number;
  browser_native: boolean;
  /** Present for in-memory clipboard pastes or non-destructive Studio edits */
  objectUrl?: string;
  /** Original disk path preserved across non-destructive Studio edits */
  originPath?: string;
}

export interface ToolParamSchema {
  name: string;
  label: string;
  type: "float" | "int" | "bool" | "select" | "color" | "str";
  default: string | number | boolean;
  min?: number | null;
  max?: number | null;
  step?: number | null;
  options?: string[];
  description?: string;
}

export interface ToolSchema {
  id: string;
  name: string;
  category: string;
  description: string;
  supports_preview: boolean;
  modifies_canvas: boolean;
  is_plugin: boolean;
  source_file: string | null;
  params: ToolParamSchema[];
}

export interface ToolsListResponse {
  revision: number;
  plugins_dir: string;
  tools: ToolSchema[];
  plugin_errors: Record<string, string>;
}

export interface OverlayBox {
  id: string;
  label: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  color: string;
}

export interface SeparatedItemMeta {
  id: string;
  index: number;
  row: number;
  col: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  default_name: string;
}

export interface RunToolResponse {
  tool_id: string;
  summary: string;
  result_data_url: string | null;
  width: number;
  height: number;
  overlays: OverlayBox[];
  output_paths: string[];
  metadata: Record<string, unknown>;
}

export interface TransformResponse {
  result_data_url: string;
  width: number;
  height: number;
}

export interface AIDownloadInfo {
  status?: "idle" | "downloading" | "paused" | "completed" | "cancelled" | "error";
  active?: boolean;
  progress?: number;
  downloaded_bytes?: number;
  total_bytes?: number;
  stage?: string;
  error?: string | null;
}

export interface AIModelInfo {
  id: string;
  name: string;
  filename: string;
  approx_mb: number;
  input_size: number;
  category: string;
  online?: boolean;
  description: string;
  downloaded: boolean;
  disk_bytes: number;
  loaded: boolean;
  download?: AIDownloadInfo;
}

export interface GeminiModelOption {
  id: string;
  name: string;
}

export interface AIStatusResponse {
  runtime_installed: boolean;
  runtime_version: string | null;
  providers: string[];
  active_provider: string | null;
  runtime_installing: boolean;
  runtime_error: string | null;
  runtime_download?: AIDownloadInfo;
  models_dir: string;
  gemini_configured?: boolean;
  gemini_key_masked?: string;
  gemini_model?: string;
  gemini_models?: GeminiModelOption[];
  models: AIModelInfo[];
}

export function formatAIModelLabel(
  model: AIModelInfo,
  aiStatus?: AIStatusResponse | null,
  includeMissingHint = true,
): string {
  if (model.online) {
    const ready = Boolean(aiStatus?.gemini_configured || model.downloaded);
    if (ready) {
      const gm = aiStatus?.gemini_model;
      return gm ? `Gemini: ${gm} ✓` : `${model.name} ✓`;
    }
    return includeMissingHint ? `${model.name} (API key needed)` : model.name;
  }
  if (model.downloaded) return `${model.name} ✓`;
  return includeMissingHint ? `${model.name} (not downloaded)` : model.name;
}

export type MaskToolMode = "erase" | "restore" | "lasso-erase" | "lasso-restore";

export interface MaskEditorState {
  active: boolean;
  mode: MaskToolMode;
  brushSize: number;
  hardness: number; // 0..100
}

export interface BatchJobStatus {
  job_id: string;
  status: "running" | "cancelling" | "completed" | "cancelled" | "error";
  total: number;
  completed: number;
  succeeded: number;
  failed: number;
  progress: number;
  output_dir: string;
  current_file: string;
  outputs: string[];
  errors: string[];
}

export interface EngineHealth {
  status: string;
  version: string;
  pid: number;
  codecs: string[];
}

export interface FolderListing {
  active_file: string | null;
  folder: string;
  files: ImageEntry[];
}

export interface EngineStatus {
  ready: boolean;
  port: number | null;
  error: string | null;
}

export interface ImageInfo {
  path: string;
  name: string;
  width: number;
  height: number;
  format: string;
  mode: string;
  has_alpha: boolean;
  size_bytes: number;
}

export interface ExportFormatSpec {
  id: string;
  label: string;
  pillow_format: string;
  default_ext: string;
  extensions: string[];
  supports_alpha: boolean;
  supports_quality: boolean;
  supports_lossless: boolean;
  supports_metadata: boolean;
}

export interface ExportPreviewResult {
  format: string;
  size_bytes: number;
  original_size_bytes: number;
  width: number;
  height: number;
  preview_data_url: string | null;
}

export interface ExportSaveResult {
  saved_path: string;
  format: string;
  size_bytes: number;
  width: number;
  height: number;
}

export type BackdropMode = "checker-dark" | "checker-light" | "solid-black" | "solid-white";

export interface AppSettings {
  prevent_multiple_windows: boolean;
  focus_window_on_external_open: boolean;
  default_backdrop: BackdropMode;
  auto_check_updates: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  prevent_multiple_windows: true,
  focus_window_on_external_open: true,
  default_backdrop: "checker-dark",
  auto_check_updates: true,
};

export const SUPPORTED_IMAGE_EXTENSIONS: string[] = [
  "png",
  "jpg",
  "jpeg",
  "webp",
  "avif",
  "bmp",
  "gif",
  "svg",
  "tif",
  "tiff",
  "ico",
  "heic",
  "heif",
  "jxl",
  "tga",
];

export const NATIVE_EXPORT_FORMATS: ExportFormatSpec[] = [
  { id: "png", label: "PNG (Lossless Alpha)", pillow_format: "PNG", default_ext: "png", extensions: ["png"], supports_alpha: true, supports_quality: false, supports_lossless: true, supports_metadata: false },
  { id: "jpg", label: "JPEG (Compact Photo)", pillow_format: "JPEG", default_ext: "jpg", extensions: ["jpg", "jpeg"], supports_alpha: false, supports_quality: true, supports_lossless: false, supports_metadata: false },
  { id: "webp", label: "WebP (Lossless Native)", pillow_format: "WEBP", default_ext: "webp", extensions: ["webp"], supports_alpha: true, supports_quality: true, supports_lossless: true, supports_metadata: false },
  { id: "bmp", label: "BMP Bitmap", pillow_format: "BMP", default_ext: "bmp", extensions: ["bmp"], supports_alpha: false, supports_quality: false, supports_lossless: true, supports_metadata: false },
  { id: "gif", label: "GIF", pillow_format: "GIF", default_ext: "gif", extensions: ["gif"], supports_alpha: true, supports_quality: false, supports_lossless: true, supports_metadata: false },
  { id: "tiff", label: "TIFF", pillow_format: "TIFF", default_ext: "tiff", extensions: ["tif", "tiff"], supports_alpha: true, supports_quality: false, supports_lossless: true, supports_metadata: false },
  { id: "ico", label: "Windows Icon (.ico)", pillow_format: "ICO", default_ext: "ico", extensions: ["ico"], supports_alpha: true, supports_quality: false, supports_lossless: true, supports_metadata: false },
  { id: "tga", label: "TGA Targa", pillow_format: "TGA", default_ext: "tga", extensions: ["tga"], supports_alpha: true, supports_quality: false, supports_lossless: true, supports_metadata: false },
];
export type LayoutMode = "1" | "2h" | "2v" | "4" | "6";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function getLaunchTarget(): Promise<FolderListing | null> {
  if (!isTauriRuntime()) return null;
  return invoke<FolderListing | null>("get_launch_target");
}

export async function openPath(path: string): Promise<FolderListing> {
  return invoke<FolderListing>("open_path", { path });
}

export async function pickImageFile(): Promise<string | null> {
  return invoke<string | null>("pick_image_file");
}

export async function pickImageFiles(): Promise<ImageEntry[]> {
  return invoke<ImageEntry[]>("pick_image_files");
}

export async function inspectDroppedPaths(paths: string[]): Promise<ImageEntry[]> {
  return invoke<ImageEntry[]>("inspect_dropped_paths", { paths });
}

export async function pickSaveFile(opts: {
  defaultDir?: string;
  defaultName: string;
  formatLabel: string;
  extensions: string[];
}): Promise<string | null> {
  return invoke<string | null>("pick_save_file", {
    defaultDir: opts.defaultDir ?? null,
    defaultName: opts.defaultName,
    formatLabel: opts.formatLabel,
    extensions: opts.extensions,
  });
}

export async function fileExists(path: string): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("file_exists", { path });
}

export async function pickFolder(): Promise<string | null> {
  return invoke<string | null>("pick_folder");
}

export async function getEngineStatus(): Promise<EngineStatus> {
  if (!isTauriRuntime()) {
    return { ready: false, port: null, error: "Not running inside Tauri" };
  }
  return invoke<EngineStatus>("get_engine_status");
}

export function engineBaseUrl(status: EngineStatus): string | null {
  if (!status.ready || status.port == null) return null;
  return `http://127.0.0.1:${status.port}`;
}

export function resolveImageSrc(
  entry: ImageEntry,
  engine: EngineStatus,
  maxDim?: number,
): string | null {
  if (entry.objectUrl) return entry.objectUrl;
  if (entry.browser_native) {
    return isTauriRuntime() ? convertFileSrc(entry.path) : entry.path;
  }
  const base = engineBaseUrl(engine);
  if (!base) return null;
  const params = new URLSearchParams({ path: entry.path });
  if (maxDim) params.set("max_dim", String(maxDim));
  return `${base}/image/render?${params.toString()}`;
}

export async function fetchImageInfo(
  entry: ImageEntry,
  engine: EngineStatus,
): Promise<ImageInfo | null> {
  if (entry.objectUrl) return null;
  const base = engineBaseUrl(engine);
  if (!base) return null;
  const res = await fetch(`${base}/image/info?path=${encodeURIComponent(entry.path)}`);
  if (!res.ok) return null;
  return (await res.json()) as ImageInfo;
}

export async function fetchExportFormats(engine: EngineStatus): Promise<ExportFormatSpec[]> {
  const base = engineBaseUrl(engine);
  if (!base) return [];
  const res = await fetch(`${base}/formats`);
  if (!res.ok) return [];
  const data = (await res.json()) as { formats: ExportFormatSpec[] };
  return data.formats;
}

export async function entryToImageB64IfNeeded(
  entry: ImageEntry,
  engine: EngineStatus,
): Promise<{ path?: string; image_b64?: string }> {
  // Clipboard images and SVGs are rasterized on the client canvas to PNG bytes for export.
  if (entry.objectUrl || entry.ext.toLowerCase() === "svg") {
    const src = resolveImageSrc(entry, engine);
    if (!src) throw new Error("Image source not ready");
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Failed to rasterize image"));
      img.src = src;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth || 512;
    canvas.height = img.naturalHeight || 512;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable");
    ctx.drawImage(img, 0, 0);
    return { image_b64: canvas.toDataURL("image/png") };
  }
  return { path: entry.path };
}

export async function requestExportPreview(
  engine: EngineStatus,
  payload: {
    path?: string;
    image_b64?: string;
    format: string;
    quality: number;
    lossless: boolean;
    matte_color: string;
    strip_metadata: boolean;
    resize_mode?: string;
    resize_value?: number;
    preview_max_dim?: number;
  },
): Promise<ExportPreviewResult> {
  const base = engineBaseUrl(engine);
  if (!base) {
    if (!isTauriRuntime()) throw new Error("Desktop runtime or Python engine required for preview");
    return invoke<ExportPreviewResult>("native_export_preview", {
      req: {
        source_path: payload.path ?? null,
        image_b64: payload.image_b64 ?? null,
        format: payload.format,
        quality: payload.quality,
        lossless: payload.lossless,
        matte_color: payload.matte_color,
        resize_mode: payload.resize_mode ?? "none",
        resize_value: payload.resize_value ?? 0,
      },
    });
  }
  const res = await fetch(`${base}/image/export/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const msg = await res.text();
    throw new Error(msg || "Export preview failed");
  }
  return (await res.json()) as ExportPreviewResult;
}

export async function requestExportSave(
  engine: EngineStatus,
  payload: {
    path?: string;
    image_b64?: string;
    output_path: string;
    format: string;
    quality: number;
    lossless: boolean;
    matte_color: string;
    strip_metadata: boolean;
    resize_mode?: string;
    resize_value?: number;
  },
): Promise<ExportSaveResult> {
  const base = engineBaseUrl(engine);
  if (!base) {
    if (!isTauriRuntime()) throw new Error("Desktop runtime or Python engine required for export");
    return invoke<ExportSaveResult>("native_save_image", {
      req: {
        source_path: payload.path ?? null,
        image_b64: payload.image_b64 ?? null,
        output_path: payload.output_path,
        format: payload.format,
        quality: payload.quality,
        lossless: payload.lossless,
        matte_color: payload.matte_color,
        resize_mode: payload.resize_mode ?? "none",
        resize_value: payload.resize_value ?? 0,
      },
    });
  }
  const res = await fetch(`${base}/image/export/save`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const msg = await res.text();
    throw new Error(msg || "Export save failed");
  }
  return (await res.json()) as ExportSaveResult;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function parentDirOf(filePath: string): string | undefined {
  const idx = Math.max(filePath.lastIndexOf("\\"), filePath.lastIndexOf("/"));
  return idx > 0 ? filePath.slice(0, idx) : undefined;
}

export function fileStemOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

export async function fetchTools(engine: EngineStatus): Promise<ToolsListResponse | null> {
  const base = engineBaseUrl(engine);
  if (!base) return null;
  const res = await fetch(`${base}/tools`);
  if (!res.ok) return null;
  return (await res.json()) as ToolsListResponse;
}

export async function reloadTools(engine: EngineStatus): Promise<ToolsListResponse | null> {
  const base = engineBaseUrl(engine);
  if (!base) return null;
  const res = await fetch(`${base}/tools/reload`, { method: "POST" });
  if (!res.ok) return null;
  return (await res.json()) as ToolsListResponse;
}

export async function runEngineTool(
  engine: EngineStatus,
  payload: {
    tool_id: string;
    path?: string;
    image_b64?: string;
    params: Record<string, unknown>;
    preview: boolean;
  },
): Promise<RunToolResponse> {
  const base = engineBaseUrl(engine);
  if (!base) throw new Error("Python engine is not ready yet");
  const res = await fetch(`${base}/tools/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await res.text());
  }
  return (await res.json()) as RunToolResponse;
}

export async function transformEngineImage(
  engine: EngineStatus,
  payload: {
    path?: string;
    image_b64?: string;
    rotate_deg?: number;
    flip?: "h" | "v";
    crop?: { x: number; y: number; w: number; h: number };
  },
): Promise<TransformResponse> {
  const base = engineBaseUrl(engine);
  if (!base) throw new Error("Python engine is not ready yet");
  const res = await fetch(`${base}/image/transform`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await res.text());
  }
  return (await res.json()) as TransformResponse;
}

export function dataUrlByteSize(dataUrl: string): number {
  const b64 = dataUrl.split(",", 2)[1] ?? "";
  return Math.floor((b64.length * 3) / 4);
}

export async function fetchAIStatus(engine: EngineStatus): Promise<AIStatusResponse | null> {
  const base = engineBaseUrl(engine);
  if (!base) return null;
  const res = await fetch(`${base}/ai/status`);
  if (!res.ok) return null;
  return (await res.json()) as AIStatusResponse;
}

export async function installAIRuntime(
  engine: EngineStatus,
  preferGpu = true,
): Promise<AIStatusResponse> {
  const base = engineBaseUrl(engine);
  if (!base) throw new Error("Python engine is not ready");
  const res = await fetch(`${base}/ai/install_runtime`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prefer_gpu: preferGpu }),
  });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as AIStatusResponse;
}

export async function pauseAIRuntimeInstall(engine: EngineStatus): Promise<AIStatusResponse> {
  const base = engineBaseUrl(engine);
  if (!base) throw new Error("Python engine is not ready");
  const res = await fetch(`${base}/ai/runtime/pause`, { method: "POST" });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as AIStatusResponse;
}

export async function cancelAIRuntimeInstall(engine: EngineStatus): Promise<AIStatusResponse> {
  const base = engineBaseUrl(engine);
  if (!base) throw new Error("Python engine is not ready");
  const res = await fetch(`${base}/ai/runtime/cancel`, { method: "POST" });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as AIStatusResponse;
}

export async function downloadAIModel(
  engine: EngineStatus,
  modelId: string,
): Promise<AIStatusResponse> {
  const base = engineBaseUrl(engine);
  if (!base) throw new Error("Python engine is not ready");
  const res = await fetch(`${base}/ai/download_model`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model_id: modelId }),
  });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as AIStatusResponse;
}

export async function pauseAIModelDownload(
  engine: EngineStatus,
  modelId: string,
): Promise<AIStatusResponse> {
  const base = engineBaseUrl(engine);
  if (!base) throw new Error("Python engine is not ready");
  const res = await fetch(`${base}/ai/download/pause`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model_id: modelId }),
  });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as AIStatusResponse;
}

export async function cancelAIModelDownload(
  engine: EngineStatus,
  modelId: string,
): Promise<AIStatusResponse> {
  const base = engineBaseUrl(engine);
  if (!base) throw new Error("Python engine is not ready");
  const res = await fetch(`${base}/ai/download/cancel`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model_id: modelId }),
  });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as AIStatusResponse;
}

export async function unloadAIModels(engine: EngineStatus): Promise<AIStatusResponse | null> {
  const base = engineBaseUrl(engine);
  if (!base) return null;
  const res = await fetch(`${base}/ai/unload`, { method: "POST" });
  if (!res.ok) return null;
  return (await res.json()) as AIStatusResponse;
}

export async function deleteAIModel(
  engine: EngineStatus,
  modelId: string,
): Promise<AIStatusResponse> {
  const base = engineBaseUrl(engine);
  if (!base) throw new Error("Python engine is not ready");
  const res = await fetch(`${base}/ai/delete_model`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model_id: modelId }),
  });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as AIStatusResponse;
}

export async function saveGeminiApiKey(
  engine: EngineStatus,
  apiKey: string,
): Promise<AIStatusResponse> {
  const base = engineBaseUrl(engine);
  if (!base) throw new Error("Python engine is not ready");
  const res = await fetch(`${base}/ai/gemini_key`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: apiKey }),
  });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as AIStatusResponse;
}

export async function saveGeminiModel(
  engine: EngineStatus,
  model: string,
): Promise<AIStatusResponse> {
  const base = engineBaseUrl(engine);
  if (!base) throw new Error("Python engine is not ready");
  const res = await fetch(`${base}/ai/gemini_model`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model }),
  });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as AIStatusResponse;
}

export async function fetchGeminiModels(engine: EngineStatus): Promise<GeminiModelOption[]> {
  const base = engineBaseUrl(engine);
  if (!base) throw new Error("Python engine is not ready");
  const res = await fetch(`${base}/ai/gemini_models`);
  if (!res.ok) throw new Error(await res.text());
  const data = (await res.json()) as { models?: GeminiModelOption[] };
  return data.models ?? [];
}

export async function fetchEngineHealth(engine: EngineStatus): Promise<EngineHealth | null> {
  const base = engineBaseUrl(engine);
  if (!base) return null;
  const res = await fetch(`${base}/health`);
  if (!res.ok) return null;
  return (await res.json()) as EngineHealth;
}

export async function startBatchJob(
  engine: EngineStatus,
  payload: Record<string, unknown>,
): Promise<BatchJobStatus> {
  const base = engineBaseUrl(engine);
  if (!base) {
    if (!isTauriRuntime()) throw new Error("Desktop runtime or Python engine is not ready");
    return invoke<BatchJobStatus>("native_start_batch", {
      req: {
        paths: (payload.paths as string[]) ?? [],
        input_dir: (payload.input_dir as string | null) ?? null,
        recursive: Boolean(payload.recursive ?? false),
        output_dir: (payload.output_dir as string | null) ?? null,
        format: String(payload.format ?? "png"),
        quality: Number(payload.quality ?? 88),
        lossless: Boolean(payload.lossless ?? false),
        matte_color: String(payload.matte_color ?? "#ffffff"),
        resize_mode: String(payload.resize_mode ?? "none"),
        resize_value: Number(payload.resize_value ?? 0),
        preset: String(payload.preset ?? "none"),
        rename_template: String(payload.rename_template ?? "{stem}"),
      },
    });
  }
  const res = await fetch(`${base}/batch/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as BatchJobStatus;
}

export async function cancelBatchJob(
  engine: EngineStatus,
  jobId: string,
): Promise<BatchJobStatus> {
  const base = engineBaseUrl(engine);
  if (!base) {
    if (!isTauriRuntime()) throw new Error("Python engine is not ready");
    await invoke("native_cancel_batch");
    return {
      job_id: jobId,
      status: "cancelling",
      total: 0,
      completed: 0,
      succeeded: 0,
      failed: 0,
      progress: 0,
      output_dir: "",
      current_file: "",
      outputs: [],
      errors: [],
    };
  }
  const res = await fetch(`${base}/batch/cancel/${encodeURIComponent(jobId)}`, {
    method: "POST",
  });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as BatchJobStatus;
}

export async function requestAIAutoName(
  engine: EngineStatus,
  payload: {
    path?: string;
    image_b64?: string;
    regions?: Array<{ id: string; x0: number; y0: number; x1: number; y1: number }>;
    max_words?: number;
    model_id?: string;
    gemini_model?: string;
  },
): Promise<{
  caption?: string;
  suggested_name?: string;
  items?: Record<string, { caption: string; name: string }>;
}> {
  const base = engineBaseUrl(engine);
  if (!base) throw new Error("Python engine is not ready");
  const res = await fetch(`${base}/ai/autoname`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as {
    caption?: string;
    suggested_name?: string;
    items?: Record<string, { caption: string; name: string }>;
  };
}

export interface UpdateCheckResult {
  current_version: string;
  latest_version: string;
  update_available: boolean;
  release_url: string;
  release_notes: string;
  published_at: string;
  asset_name: string | null;
  asset_url: string | null;
  asset_size: number | null;
}

export interface UpdateDownloadProgress {
  downloaded: number;
  total: number | null;
  percent: number | null;
  status: "downloading" | "completed" | "error";
  saved_path: string | null;
  error: string | null;
}

export const AXPRO_GITHUB_REPO_URL = "https://github.com/mohammadfa91/AxPro";
export const AXPRO_GITHUB_RELEASES_URL = "https://github.com/mohammadfa91/AxPro/releases";

export async function getAppVersion(): Promise<string> {
  if (!isTauriRuntime()) return "0.1.6";
  return invoke<string>("get_app_version");
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  return invoke<void>("open_external_url", { url });
}

export async function revealInExplorer(path: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("reveal_in_explorer", { path });
}

export async function openDetachedTabWindow(
  payloadJson: string,
  screenX?: number,
  screenY?: number,
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("open_detached_tab_window", {
    payloadJson,
    screenX: screenX ?? null,
    screenY: screenY ?? null,
  });
}

export async function takeDetachedTab(token: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("take_detached_tab", { token });
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  if (!isTauriRuntime()) {
    throw new Error("Auto-update check is available in desktop builds only.");
  }
  return invoke<UpdateCheckResult>("check_for_updates");
}

export async function downloadAndLaunchUpdate(
  url: string,
  fileName: string,
  launchAfter: boolean,
): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("Installer download is available in desktop builds only.");
  }
  return invoke<string>("download_and_launch_update", {
    url,
    fileName,
    launchAfter,
  });
}

export interface EngineInstallProgress {
  stage: string;
  percent: number;
  message: string;
  error: string | null;
}

export async function installPythonEngine(): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error("One-click engine setup requires the AxPro desktop app.");
  }
  return invoke<void>("install_python_engine");
}

export async function retryStartEngine(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("retry_start_engine");
}

const SETTINGS_STORAGE_KEY = "axpro.settings";

const VALID_BACKDROPS: BackdropMode[] = [
  "checker-dark",
  "checker-light",
  "solid-black",
  "solid-white",
];

export function normalizeAppSettings(raw?: Partial<AppSettings> | null): AppSettings {
  const backdrop =
    raw?.default_backdrop && VALID_BACKDROPS.includes(raw.default_backdrop)
      ? raw.default_backdrop
      : DEFAULT_APP_SETTINGS.default_backdrop;
  return {
    prevent_multiple_windows:
      typeof raw?.prevent_multiple_windows === "boolean"
        ? raw.prevent_multiple_windows
        : DEFAULT_APP_SETTINGS.prevent_multiple_windows,
    focus_window_on_external_open:
      typeof raw?.focus_window_on_external_open === "boolean"
        ? raw.focus_window_on_external_open
        : DEFAULT_APP_SETTINGS.focus_window_on_external_open,
    default_backdrop: backdrop,
    auto_check_updates:
      typeof raw?.auto_check_updates === "boolean"
        ? raw.auto_check_updates
        : DEFAULT_APP_SETTINGS.auto_check_updates,
  };
}

export async function getAppSettings(): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      return raw ? normalizeAppSettings(JSON.parse(raw) as Partial<AppSettings>) : DEFAULT_APP_SETTINGS;
    } catch {
      return DEFAULT_APP_SETTINGS;
    }
  }
  const loaded = await invoke<AppSettings>("get_app_settings");
  return normalizeAppSettings(loaded);
}

export async function saveAppSettings(settings: AppSettings): Promise<AppSettings> {
  const normalized = normalizeAppSettings(settings);
  if (!isTauriRuntime()) {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage write failure
    }
    return normalized;
  }
  const saved = await invoke<AppSettings>("save_app_settings", { settings: normalized });
  return normalizeAppSettings(saved);
}

export async function consumePendingExternalPaths(): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  return invoke<string[]>("consume_pending_external_paths");
}

export async function getClipboardImageDimensions(): Promise<{
  width: number;
  height: number;
} | null> {
  if (!isTauriRuntime()) return null;
  return invoke<{ width: number; height: number } | null>(
    "get_clipboard_image_dimensions",
  );
}
