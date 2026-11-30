<div align="center">
  <img src="frontend/public/axpro-icon.png" alt="AxPro Logo" width="84" />
  <h1>AxPro</h1>
  <p><strong>Lightweight desktop image viewer, 6-pane side-by-side compare workbench, non-destructive Canvas2D layer editor, and local AI + Python plugin studio.</strong></p>

  <p>
    <a href="https://github.com/mohammadfa91/AxPro/releases"><img src="https://img.shields.io/github/v/release/mohammadfa91/AxPro?style=flat-square&color=38bdf8" alt="Release" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-10b981?style=flat-square" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/Tauri-v2-f59e0b?style=flat-square" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/React-19%20%2B%20TypeScript-0284c7?style=flat-square" alt="React 19" />
    <img src="https://img.shields.io/badge/Python-FastAPI%20%2B%20ONNX-6366f1?style=flat-square" alt="Python Engine" />
  </p>

  <p>
    <a href="#-features">Features</a> •
    <a href="#-hot-reloading-python-plugins">Python Plugins</a> •
    <a href="#-keyboard-shortcuts">Shortcuts</a> •
    <a href="#-development">Development</a> •
    <a href="https://github.com/mohammadfa91/AxPro/releases">Download</a>
  </p>
</div>

---

<div align="center">
  <img src="docs/media/axpro-demo.gif" alt="AxPro Live Demo — Curtain Compare, Floating Transform & Real-Time Adjustments" width="900" />
</div>

> **Built to stay fast.** Opens folders instantaneously in Viewer Mode, toggles into multi-pane Layer Editing with a single keypress (`E`), and delegates heavy computer vision and format encoding to a lazy local Python engine.

## Screenshots

| Before / After Curtain Compare | Floating Selection, Pivot & Rotation | Real-Time Scoped Color Adjustments |
| :---: | :---: | :---: |
| <img src="docs/media/axpro-compare.png" alt="Curtain Compare" width="290" /> | <img src="docs/media/axpro-edit.png" alt="Edit Mode Floating Transform" width="290" /> | <img src="docs/media/axpro-adjust.png" alt="Live Color & Tone Adjustments" width="290" /> |

## Why AxPro?

| Workflow | Heavy Editors / Electron Tools | AxPro |
| --- | --- | --- |
| **Launch to First Pixel** | Several seconds, splash screens | Instant WebView2 + Tauri v2 window |
| **Multi-Image Comparison** | External tools or manual tabs | **1 / 2H / 2V / 4 / 6-pane grid** + synced pan/zoom + **Curtain Slider** |
| **Layer Editing & Drawing** | Heavy GPU frameworks | Pure lightweight **Canvas2D** layers, masks, selections & live adjustments |
| **Background Removal & Sprites** | Cloud uploads or separate scripts | **Local ONNX (DirectML/CUDA/CPU)** + OpenCV Sprite Sheet Slicer |
| **Custom Image Automation** | Complex SDKs | Drop a single `@axpro_tool` Python script into `engine/plugins/` |

---

## Features

### Fast Viewer & Multi-Pane Compare
- **Universal Format Support:** Instant native rendering for `PNG`, `JPG`, `WebP`, `BMP`, `GIF`, `SVG`, plus local engine decode/export for **`AVIF`**, **`HEIC/HEIF`**, **`JPEG XL`**, **`TIFF`**, and **`ICO`**.
- **1-up, 2-up, 4-up & 6-up Split Grid:** Per-pane independent folder filmstrips, per-pane undo/edit sessions, synchronized pan/zoom toggle, and hover-targeted drag & drop.
- **Before / After Curtain Slider (`B`):** Interactive wipe handle across any two images with live zoom/pan sync.
- **Custom Windows Installer, File Associations & Auto-Updater:** NSIS installer (`AxPro_x64-setup.exe`) with custom format icons, `"Open With AxPro"` registration, and built-in GitHub Release update check + streaming installer downloader.

### Lightweight Studio & Layer Editor (`E`)
- **Non-Destructive Multi-Layer Stack:** Add, duplicate, reorder, merge down, flatten, blend modes (`Normal`, `Multiply`, `Screen`, `Overlay`, `Darken`, `Lighten`), and opacity sliders across every open pane.
- **Selection & Floating Transform Tools:** Rectangle, Ellipse (`1:1` lock via `Shift`), Freehand Lasso, and Magic Wand (`Ctrl` union / `Alt` subtract), plus non-destructive floating Move, Resize, Mirror-past-zero scaling, custom **Pivot Point** positioning, and exterior corner **Rotation**.
- **Text (`T`) & 23 Vector Shape Templates (`O`):** Draw live-editable **Text** (font family, size, Bold/Italic, alignment, fill, outline, opacity) and **Shapes** (`Filled`, `Outline`, or `Both`) across Basic, Polygon/Star, Arrow, and Callout/Symbol templates directly onto the active layer — freely restyle, recolor, resize, move, or rotate until deselected.
- **Paint & Precision Tools:** Soft radial Brush, `1:1` Pixel Pencil, Eraser, tolerance-aware Paint Bucket, live pixel Eyedropper with floating RGB/Hex preview, `New` canvas (`Ctrl+N`) with OS clipboard dimension auto-detection, and `Save` (`Ctrl+S`) / `Save As` (`Ctrl+Shift+S`) with unsaved-changes close guards.
- **Real-Time Color & Effects (`Adjust` Tab):** LUT-accelerated Brightness, Contrast, Saturation, Hue Shift, Gamma, Grayscale, Invert, separable 2-pass Gaussian Blur, Sharpen, Auto Levels, Sepia, and Image/Canvas Resize (bilinear or crisp pixel-art resampling).

### Local AI, Cutouts & Batch Processing
- **Dual Background Removal Engine:** Fast parametric flood-fill + edge decontamination alongside local AI segmentation (**BiRefNet** / **IS-Net** via ONNX Runtime with DirectML/CUDA acceleration and resumable model downloads).
- **Sprite Sheet Slicer & Item Inspector:** Automatically detects separated objects/items with editable region overlays, per-item inspection, and optional Gemini-powered auto-naming.
- **Mask Brush & Lasso Touch-Up:** Refine transparent alpha cutouts directly over the before/after layers.
- **Batch Workbench (`Ctrl+B`):** Multi-file conversion, resizing, matte flattening, and naming templates.

---

## Hot-Reloading Python Plugins

Drop any `.py` file into [`engine/plugins/`](engine/plugins) and AxPro automatically hot-reloads it and generates UI sliders, checkboxes, dropdowns, and color pickers from your schema:

```python
import cv2
import numpy as np
from PIL import Image
from core.plugin_loader import ToolContext, ToolParam, ToolResult, axpro_tool

@axpro_tool(
    id="border_halo_cleaner",
    name="Alpha Halo Cleaner",
    category="Plugins",
    description="Softens outer semi-transparent fringes to remove light halos.",
    modifies_canvas=True,
    params=[
        ToolParam("strength", "Erode Strength (px)", "int", 1, min=1, max=5, step=1),
        ToolParam("alpha_cutoff", "Low Alpha Cutoff", "int", 24, min=0, max=128, step=4),
    ],
)
def clean_alpha_halo(ctx: ToolContext) -> ToolResult:
    strength = max(1, int(ctx.params.get("strength", 1)))
    cutoff = max(0, int(ctx.params.get("alpha_cutoff", 24)))
    rgba = np.array(ctx.image.convert("RGBA"))
    alpha = rgba[:, :, 3].copy()
    alpha[alpha < cutoff] = 0
    k = strength * 2 + 1
    eroded = cv2.erode(alpha, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    edge_band = (alpha > 0) & (alpha < 245)
    alpha[edge_band] = np.minimum(alpha[edge_band], eroded[edge_band])
    rgba[:, :, 3] = alpha
    return ToolResult(image=Image.fromarray(rgba), summary="Cleaned alpha fringes")
```

See the full starter plugin at [`engine/plugins/border_halo_cleaner.py`](engine/plugins/border_halo_cleaner.py).

---

## Keyboard Shortcuts

| Action | Shortcut | Action | Shortcut |
| --- | --- | --- | --- |
| **Toggle Edit / Studio Mode** | `E` | **New Canvas (Clipboard size)** | `Ctrl+N` |
| **Open Image(s)** | `Ctrl+O` | **Save / Save As** | `Ctrl+S` / `Ctrl+Shift+S` |
| **Before / After Curtain** | `B` | **Undo / Redo** | `Ctrl+Z` / `Ctrl+Y` |
| **Copy / Cut Selection** | `Ctrl+C` / `Ctrl+X` | **Paste (Floating Move)** | `Ctrl+V` |
| **Select All / Invert / Deselect** | `Ctrl+A` / `Ctrl+I` / `Ctrl+D` | **Crop to Selection** | `Ctrl+Shift+X` |
| **Hand / Move / Select Tools** | `H` / `V` / `M` / `L` / `W` | **Brush / Pencil / Eraser / Fill** | `U` / `P` / `N` / `G` |
| **Shapes / Text Tools** | `O` / `T` | **Eyedropper / Swap Colors** | `I` / `X` |
| **Zoom Fit / 100% / Backdrop** | `F` / `1` / `C` | **Reset Active Mode to Pan** | `Esc` |
| **Clear Selection Pixels** | `Delete` | **Diagnostics & Updates** | `F1` |

---

## Development

### Prerequisites
- **Node.js** 20+
- **Rust** toolchain (`rustup`, MSVC build tools & WebView2 on Windows)
- **Python** 3.11+

### Setup & Run

```bash
# 1. Install workspace & frontend dependencies
npm install
npm --prefix frontend install

# 2. Set up Python engine virtual environment
python -m venv engine/.venv
# Windows PowerShell:
.\engine\.venv\Scripts\Activate.ps1
pip install -r engine/requirements.txt

# 3. Run AxPro in Tauri development mode
npm run dev
```

### Build Windows Installer

```bash
npm --prefix frontend run build
npm run build
```

The NSIS setup binary will be generated under `src-tauri/target/release/bundle/nsis/`.

---

## Windows Installation Notes

- **"Windows protected your PC" (SmartScreen):** Early community releases (`v0.1.x`) are not yet signed with a paid Authenticode certificate, so Windows Defender SmartScreen displays an unrecognized-app prompt on a new PC. Click **More info → Run anyway**, or build the installer directly from source using the steps above. See [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md) and [SECURITY.md](SECURITY.md) for build provenance and privacy details.
- **Zero-Python Local Core + 1-Click Portable AI Engine:** Core image viewing, 6-pane curtain comparison, Canvas2D layers/shapes/text, Rotate/Flip/Crop, Parametric BG Remove, Sprite Sheet Slicer, Smart Trim & Pad, and Rust-native multi-format Save/Batch Export (`PNG`/`JPG`/`WebP`/`BMP`/`GIF`/`TIFF`/`ICO`/`TGA`) run completely offline with zero Python dependency. Whenever you want local **ONNX AI Cutout**, **AI Upscale**, **HEIC/JXL**, or custom `.py` plugins, click **Install Portable Python Engine** inside the Studio right sidebar to bootstrap an isolated Python 3.11 environment into `%LOCALAPPDATA%\AxPro\engine\` without touching your system.

### Code Signing Policy

Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/) *(pending onboarding; see [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md))*.

---

## License

Released under the [MIT License](LICENSE).
