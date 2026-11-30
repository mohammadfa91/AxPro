from __future__ import annotations

import base64
from dataclasses import asdict, dataclass
import io
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

SUPPORTED_PLUGINS: list[str] = ["pillow"]

try:
    import pillow_heif

    pillow_heif.register_heif_opener()
    SUPPORTED_PLUGINS.append("heif/avif")
except ImportError:
    pass

try:
    import pillow_jxl  # noqa: F401

    SUPPORTED_PLUGINS.append("jxl")
except ImportError:
    pass


@dataclass(frozen=True)
class ExportFormatSpec:
    id: str
    label: str
    pillow_format: str
    default_ext: str
    extensions: tuple[str, ...]
    supports_alpha: bool
    supports_quality: bool
    supports_lossless: bool
    supports_metadata: bool


EXPORT_FORMATS: dict[str, ExportFormatSpec] = {
    "png": ExportFormatSpec("png", "PNG", "PNG", "png", ("png",), True, False, False, True),
    "jpg": ExportFormatSpec("jpg", "JPEG", "JPEG", "jpg", ("jpg", "jpeg"), False, True, False, True),
    "webp": ExportFormatSpec("webp", "WebP", "WEBP", "webp", ("webp",), True, True, True, True),
    "avif": ExportFormatSpec("avif", "AVIF", "AVIF", "avif", ("avif",), True, True, True, True),
    "heic": ExportFormatSpec("heic", "HEIC / HEIF", "HEIF", "heic", ("heic", "heif"), True, True, False, True),
    "jxl": ExportFormatSpec("jxl", "JPEG XL", "JXL", "jxl", ("jxl",), True, True, True, True),
    "tiff": ExportFormatSpec("tiff", "TIFF", "TIFF", "tiff", ("tif", "tiff"), True, False, False, True),
    "bmp": ExportFormatSpec("bmp", "BMP", "BMP", "bmp", ("bmp",), False, False, False, False),
    "gif": ExportFormatSpec("gif", "GIF", "GIF", "gif", ("gif",), True, False, False, False),
    "ico": ExportFormatSpec("ico", "ICO (Icon)", "ICO", "ico", ("ico",), True, False, False, False),
    "tga": ExportFormatSpec("tga", "TGA", "TGA", "tga", ("tga",), True, False, False, False),
}


def list_export_formats() -> list[dict[str, Any]]:
    return [asdict(spec) for spec in EXPORT_FORMATS.values()]


def _has_alpha(img: Image.Image) -> bool:
    if img.mode in ("RGBA", "LA", "PA"):
        return True
    if img.mode == "P" and "transparency" in img.info:
        return True
    return False


def _parse_hex_rgb(hex_color: str) -> tuple[int, int, int]:
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(c * 2 for c in cleaned)
    if len(cleaned) != 6:
        return (255, 255, 255)
    try:
        return (
            int(cleaned[0:2], 16),
            int(cleaned[2:4], 16),
            int(cleaned[4:6], 16),
        )
    except ValueError:
        return (255, 255, 255)


def _prepare_for_export(
    img: Image.Image,
    spec: ExportFormatSpec,
    matte_color: str,
) -> Image.Image:
    oriented = ImageOps.exif_transpose(img)
    alpha = _has_alpha(oriented)

    if spec.supports_alpha:
        target_mode = "RGBA" if alpha else "RGB"
        converted = oriented if oriented.mode == target_mode else oriented.convert(target_mode)
    else:
        if alpha:
            rgba = oriented if oriented.mode == "RGBA" else oriented.convert("RGBA")
            bg = Image.new("RGB", rgba.size, _parse_hex_rgb(matte_color))
            bg.paste(rgba, mask=rgba.getchannel("A"))
            converted = bg
        else:
            converted = oriented if oriented.mode == "RGB" else oriented.convert("RGB")

    if spec.id == "gif":
        converted = converted.convert("P", palette=Image.Palette.ADAPTIVE, colors=256)

    return converted


def _build_save_kwargs(
    spec: ExportFormatSpec,
    img_size: tuple[int, int],
    source_info: dict[str, Any],
    quality: int,
    lossless: bool,
    strip_metadata: bool,
) -> dict[str, Any]:
    kwargs: dict[str, Any] = {}
    q = max(1, min(100, int(quality)))

    if spec.supports_quality:
        if spec.id == "avif" and lossless:
            kwargs["quality"] = 100
        else:
            kwargs["quality"] = q

    if spec.supports_lossless and lossless:
        if spec.id in ("webp", "jxl"):
            kwargs["lossless"] = True
            kwargs["quality"] = 100

    if spec.id == "jpg":
        kwargs["optimize"] = True
    elif spec.id == "png":
        kwargs["optimize"] = True
    elif spec.id == "ico":
        max_side = min(img_size[0], img_size[1], 256)
        sizes = [(s, s) for s in (16, 32, 48, 64, 128, 256) if s <= max_side]
        if not sizes:
            sizes = [(max(16, max_side), max(16, max_side))]
        kwargs["sizes"] = sizes

    if spec.supports_metadata and not strip_metadata:
        if isinstance(source_info.get("icc_profile"), (bytes, bytearray)):
            kwargs["icc_profile"] = bytes(source_info["icc_profile"])
        if isinstance(source_info.get("exif"), (bytes, bytearray)) and spec.id in (
            "jpg",
            "webp",
            "png",
            "tiff",
            "avif",
            "heic",
            "jxl",
        ):
            kwargs["exif"] = bytes(source_info["exif"])

    return kwargs


def _open_source(path: Path | None, image_b64: str | None) -> tuple[Image.Image, int]:
    if path is not None:
        if not path.is_file():
            raise FileNotFoundError(f"File not found: {path}")
        return Image.open(path), path.stat().st_size
    if image_b64:
        payload = image_b64.split(",", 1)[-1]
        raw = base64.b64decode(payload)
        return Image.open(io.BytesIO(raw)), len(raw)
    raise ValueError("Either 'path' or 'image_b64' must be provided.")


def inspect_image(path: Path) -> dict[str, Any]:
    """Read lightweight image metadata without decoding full pixel buffers if possible."""
    stat = path.stat()
    with Image.open(path) as img:
        oriented = ImageOps.exif_transpose(img)
        width, height = oriented.size
        fmt = img.format or path.suffix.lstrip(".").upper() or "UNKNOWN"
        mode = img.mode
        alpha = _has_alpha(img)
        if oriented is not img:
            oriented.close()

    return {
        "path": str(path),
        "name": path.name,
        "width": width,
        "height": height,
        "format": fmt,
        "mode": mode,
        "has_alpha": alpha,
        "size_bytes": stat.st_size,
    }


def render_png_bytes(path: Path, max_dim: int | None = None) -> bytes:
    """Decode any supported image format (applying EXIF orientation) and encode as PNG bytes."""
    with Image.open(path) as img:
        oriented = ImageOps.exif_transpose(img)
        target_mode = "RGBA" if _has_alpha(oriented) else "RGB"
        converted = oriented if oriented.mode == target_mode else oriented.convert(target_mode)

        if max_dim is not None and max_dim > 0:
            w, h = converted.size
            if max(w, h) > max_dim:
                copy = converted.copy()
                copy.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
                converted = copy

        buf = io.BytesIO()
        converted.save(buf, format="PNG", compress_level=1)
        return buf.getvalue()


def resize_image(img: Image.Image, mode: str = "none", value: int = 0) -> Image.Image:
    """Resize a PIL image by max side, exact width, exact height, or scale percentage."""
    if mode == "none" or value <= 0:
        return img
    w, h = img.size
    if w <= 0 or h <= 0:
        return img

    if mode == "max_dim":
        if max(w, h) <= value:
            return img
        copy = img.copy()
        copy.thumbnail((value, value), Image.Resampling.LANCZOS)
        return copy
    if mode == "width":
        nw = value
        nh = max(1, round(h * (nw / w)))
        return img.resize((nw, nh), Image.Resampling.LANCZOS)
    if mode == "height":
        nh = value
        nw = max(1, round(w * (nh / h)))
        return img.resize((nw, nh), Image.Resampling.LANCZOS)
    if mode == "scale_pct":
        scale = max(0.05, min(8.0, value / 100.0))
        nw = max(1, round(w * scale))
        nh = max(1, round(h * scale))
        return img.resize((nw, nh), Image.Resampling.LANCZOS)
    return img


def encode_export(
    *,
    path: Path | None = None,
    image_b64: str | None = None,
    format_id: str,
    quality: int = 88,
    lossless: bool = False,
    matte_color: str = "#ffffff",
    strip_metadata: bool = False,
    resize_mode: str = "none",
    resize_value: int = 1024,
    include_preview_png: bool = False,
    preview_max_dim: int = 1600,
) -> dict[str, Any]:
    """Encode a source image to target format, optionally resizing and returning a preview PNG."""
    fmt_key = format_id.lower()
    if fmt_key == "jpeg":
        fmt_key = "jpg"
    elif fmt_key == "heif":
        fmt_key = "heic"
    elif fmt_key == "tif":
        fmt_key = "tiff"

    spec = EXPORT_FORMATS.get(fmt_key)
    if spec is None:
        raise ValueError(f"Unsupported export format: {format_id}")

    src_img, orig_size = _open_source(path, image_b64)
    with src_img:
        source_info = dict(src_img.info)
        prepared = _prepare_for_export(src_img, spec, matte_color=matte_color)
        prepared = resize_image(prepared, mode=resize_mode, value=resize_value)
        save_kwargs = _build_save_kwargs(
            spec=spec,
            img_size=prepared.size,
            source_info=source_info,
            quality=quality,
            lossless=lossless,
            strip_metadata=strip_metadata,
        )

        out_buf = io.BytesIO()
        try:
            prepared.save(out_buf, format=spec.pillow_format, **save_kwargs)
        except Exception:
            # Retry without optional metadata if a specific plugin rejects source EXIF/ICC.
            save_kwargs.pop("exif", None)
            save_kwargs.pop("icc_profile", None)
            out_buf = io.BytesIO()
            prepared.save(out_buf, format=spec.pillow_format, **save_kwargs)

        encoded_bytes = out_buf.getvalue()
        width, height = prepared.size

    preview_data_url: str | None = None
    if include_preview_png:
        with Image.open(io.BytesIO(encoded_bytes)) as redecoded:
            mode = "RGBA" if _has_alpha(redecoded) else "RGB"
            norm = redecoded if redecoded.mode == mode else redecoded.convert(mode)
            if max(norm.size) > preview_max_dim:
                norm = norm.copy()
                norm.thumbnail((preview_max_dim, preview_max_dim), Image.Resampling.LANCZOS)
            pbuf = io.BytesIO()
            norm.save(pbuf, format="PNG", compress_level=1)
            b64 = base64.b64encode(pbuf.getvalue()).decode("ascii")
            preview_data_url = f"data:image/png;base64,{b64}"

    return {
        "format": spec.id,
        "encoded_bytes": encoded_bytes,
        "size_bytes": len(encoded_bytes),
        "original_size_bytes": orig_size,
        "width": width,
        "height": height,
        "preview_data_url": preview_data_url,
    }
