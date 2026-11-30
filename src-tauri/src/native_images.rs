use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use image::codecs::webp::WebPEncoder;
use image::imageops::FilterType;
use image::{ColorType, DynamicImage, GenericImageView, ImageEncoder, ImageFormat, Rgba, RgbaImage};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Serialize)]
pub struct NativeExportPreview {
    pub format: String,
    pub size_bytes: usize,
    pub original_size_bytes: u64,
    pub width: u32,
    pub height: u32,
    pub preview_data_url: String,
}

#[derive(Clone, Serialize)]
pub struct NativeExportSaveResult {
    pub saved_path: String,
    pub format: String,
    pub size_bytes: u64,
    pub width: u32,
    pub height: u32,
}

#[derive(Deserialize)]
pub struct NativeSaveRequest {
    pub source_path: Option<String>,
    pub image_b64: Option<String>,
    pub output_path: String,
    pub format: String,
    pub quality: Option<u8>,
    pub lossless: Option<bool>,
    pub matte_color: Option<String>,
    pub resize_mode: Option<String>,
    pub resize_value: Option<u32>,
}

#[derive(Deserialize)]
pub struct NativePreviewRequest {
    pub source_path: Option<String>,
    pub image_b64: Option<String>,
    pub format: String,
    pub quality: Option<u8>,
    pub lossless: Option<bool>,
    pub matte_color: Option<String>,
    pub resize_mode: Option<String>,
    pub resize_value: Option<u32>,
}

#[derive(Deserialize)]
pub struct NativeBatchRequest {
    pub paths: Vec<String>,
    pub input_dir: Option<String>,
    pub recursive: Option<bool>,
    pub output_dir: Option<String>,
    pub format: String,
    pub quality: Option<u8>,
    pub lossless: Option<bool>,
    pub matte_color: Option<String>,
    pub resize_mode: Option<String>,
    pub resize_value: Option<u32>,
    pub preset: Option<String>,
    pub rename_template: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct NativeBatchStatus {
    pub job_id: String,
    pub status: String,
    pub total: usize,
    pub completed: usize,
    pub succeeded: usize,
    pub failed: usize,
    pub progress: f64,
    pub output_dir: String,
    pub current_file: String,
    pub outputs: Vec<String>,
    pub errors: Vec<String>,
}

const NATIVE_READ_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "webp", "bmp", "gif", "tif", "tiff", "ico", "tga",
];

fn parse_hex_rgb(hex: &str) -> (u8, u8, u8) {
    let clean = hex.trim().trim_start_matches('#');
    if clean.len() == 6 {
        if let (Ok(r), Ok(g), Ok(b)) = (
            u8::from_str_radix(&clean[0..2], 16),
            u8::from_str_radix(&clean[2..4], 16),
            u8::from_str_radix(&clean[4..6], 16),
        ) {
            return (r, g, b);
        }
    }
    (255, 255, 255)
}

fn decode_source(source_path: Option<&str>, image_b64: Option<&str>) -> Result<(DynamicImage, u64), String> {
    if let Some(data_url) = image_b64.filter(|s| !s.is_empty()) {
        let b64_part = data_url
            .split_once(',')
            .map(|(_, rhs)| rhs)
            .unwrap_or(data_url);
        let bytes = BASE64
            .decode(b64_part)
            .map_err(|e| format!("Failed decoding inline image data: {e}"))?;
        let orig_size = bytes.len() as u64;
        let img = image::load_from_memory(&bytes)
            .map_err(|e| format!("Failed decoding inline image: {e}"))?;
        return Ok((img, orig_size));
    }

    let path_str = source_path.ok_or_else(|| "No source image provided.".to_string())?;
    let path = Path::new(path_str);
    let orig_size = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let img = image::open(path).map_err(|e| format!("Failed opening image {path_str}: {e}"))?;
    Ok((img, orig_size))
}

fn apply_resize(img: DynamicImage, mode: &str, value: u32) -> DynamicImage {
    if mode == "none" || value == 0 {
        return img;
    }
    let (w, h) = img.dimensions();
    if w == 0 || h == 0 {
        return img;
    }
    match mode {
        "max_side" => {
            let max_cur = w.max(h);
            if max_cur <= value {
                return img;
            }
            let scale = value as f64 / max_cur as f64;
            let nw = ((w as f64 * scale).round() as u32).max(1);
            let nh = ((h as f64 * scale).round() as u32).max(1);
            img.resize_exact(nw, nh, FilterType::Lanczos3)
        }
        "width" => {
            let nh = ((h as f64 * (value as f64 / w as f64)).round() as u32).max(1);
            img.resize_exact(value.max(1), nh, FilterType::Lanczos3)
        }
        "height" => {
            let nw = ((w as f64 * (value as f64 / h as f64)).round() as u32).max(1);
            img.resize_exact(nw, value.max(1), FilterType::Lanczos3)
        }
        "exact_square" => img.resize_exact(value.max(1), value.max(1), FilterType::Lanczos3),
        _ => img,
    }
}

fn trim_alpha_rgba(rgba: RgbaImage) -> RgbaImage {
    let (w, h) = rgba.dimensions();
    let mut min_x = w;
    let mut min_y = h;
    let mut max_x = 0u32;
    let mut max_y = 0u32;
    let mut any = false;
    for y in 0..h {
        for x in 0..w {
            if rgba.get_pixel(x, y)[3] > 0 {
                any = true;
                min_x = min_x.min(x);
                min_y = min_y.min(y);
                max_x = max_x.max(x);
                max_y = max_y.max(y);
            }
        }
    }
    if !any {
        return rgba;
    }
    let cw = (max_x - min_x + 1).max(1);
    let ch = (max_y - min_y + 1).max(1);
    image::imageops::crop_imm(&rgba, min_x, min_y, cw, ch).to_image()
}

fn pad_to_size(rgba: RgbaImage, tw: u32, th: u32) -> RgbaImage {
    let (w, h) = rgba.dimensions();
    let mut out = RgbaImage::from_pixel(tw.max(w), th.max(h), Rgba([0, 0, 0, 0]));
    let dx = (out.width() - w) / 2;
    let dy = (out.height() - h) / 2;
    image::imageops::overlay(&mut out, &rgba, dx as i64, dy as i64);
    out
}

fn apply_preset(img: DynamicImage, preset: &str) -> DynamicImage {
    match preset {
        "trim_alpha" => DynamicImage::ImageRgba8(trim_alpha_rgba(img.to_rgba8())),
        "pad_square" => {
            let trimmed = trim_alpha_rgba(img.to_rgba8());
            let side = trimmed.width().max(trimmed.height()).max(1);
            DynamicImage::ImageRgba8(pad_to_size(trimmed, side, side))
        }
        "pad_pow2" => {
            let trimmed = trim_alpha_rgba(img.to_rgba8());
            let tw = trimmed.width().max(1).next_power_of_two();
            let th = trimmed.height().max(1).next_power_of_two();
            DynamicImage::ImageRgba8(pad_to_size(trimmed, tw, th))
        }
        _ => img,
    }
}

fn flatten_matte_if_needed(img: DynamicImage, format: &str, matte_hex: &str) -> DynamicImage {
    let fmt = format.to_ascii_lowercase();
    let needs_opaque = matches!(fmt.as_str(), "jpg" | "jpeg" | "bmp");
    if !needs_opaque {
        return img;
    }
    let (mr, mg, mb) = parse_hex_rgb(matte_hex);
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let mut out = RgbaImage::new(w, h);
    for (dst, src) in out.pixels_mut().zip(rgba.pixels()) {
        let a = src[3] as f32 / 255.0;
        let r = (src[0] as f32 * a + mr as f32 * (1.0 - a)).round().clamp(0.0, 255.0) as u8;
        let g = (src[1] as f32 * a + mg as f32 * (1.0 - a)).round().clamp(0.0, 255.0) as u8;
        let b = (src[2] as f32 * a + mb as f32 * (1.0 - a)).round().clamp(0.0, 255.0) as u8;
        *dst = Rgba([r, g, b, 255]);
    }
    DynamicImage::ImageRgb8(DynamicImage::ImageRgba8(out).to_rgb8())
}

fn encode_image_bytes(
    img: &DynamicImage,
    format: &str,
    quality: u8,
    _lossless: bool,
) -> Result<(Vec<u8>, &'static str, &'static str), String> {
    let fmt = format.to_ascii_lowercase();
    let mut buf = Cursor::new(Vec::new());
    match fmt.as_str() {
        "png" => {
            let rgba = img.to_rgba8();
            PngEncoder::new(&mut buf)
                .write_image(rgba.as_raw(), rgba.width(), rgba.height(), ColorType::Rgba8.into())
                .map_err(|e| format!("PNG encode failed: {e}"))?;
            Ok((buf.into_inner(), "image/png", "png"))
        }
        "jpg" | "jpeg" => {
            let rgb = img.to_rgb8();
            JpegEncoder::new_with_quality(&mut buf, quality.clamp(1, 100))
                .encode(rgb.as_raw(), rgb.width(), rgb.height(), ColorType::Rgb8.into())
                .map_err(|e| format!("JPEG encode failed: {e}"))?;
            Ok((buf.into_inner(), "image/jpeg", "jpg"))
        }
        "webp" => {
            let rgba = img.to_rgba8();
            WebPEncoder::new_lossless(&mut buf)
                .encode(rgba.as_raw(), rgba.width(), rgba.height(), ColorType::Rgba8.into())
                .map_err(|e| format!("WebP encode failed: {e}"))?;
            Ok((buf.into_inner(), "image/webp", "webp"))
        }
        "bmp" => {
            img.write_to(&mut buf, ImageFormat::Bmp)
                .map_err(|e| format!("BMP encode failed: {e}"))?;
            Ok((buf.into_inner(), "image/bmp", "bmp"))
        }
        "gif" => {
            img.write_to(&mut buf, ImageFormat::Gif)
                .map_err(|e| format!("GIF encode failed: {e}"))?;
            Ok((buf.into_inner(), "image/gif", "gif"))
        }
        "tif" | "tiff" => {
            img.write_to(&mut buf, ImageFormat::Tiff)
                .map_err(|e| format!("TIFF encode failed: {e}"))?;
            Ok((buf.into_inner(), "image/tiff", "tiff"))
        }
        "ico" => {
            let scaled = if img.width() > 256 || img.height() > 256 {
                img.resize(256, 256, FilterType::Lanczos3)
            } else {
                img.clone()
            };
            scaled
                .write_to(&mut buf, ImageFormat::Ico)
                .map_err(|e| format!("ICO encode failed: {e}"))?;
            Ok((buf.into_inner(), "image/x-icon", "ico"))
        }
        "tga" => {
            img.write_to(&mut buf, ImageFormat::Tga)
                .map_err(|e| format!("TGA encode failed: {e}"))?;
            Ok((buf.into_inner(), "image/x-tga", "tga"))
        }
        _ => Err(format!(
            "Format '{format}' requires installing the optional Python engine."
        )),
    }
}

pub fn run_native_export_preview(req: NativePreviewRequest) -> Result<NativeExportPreview, String> {
    let (src_img, orig_size) = decode_source(req.source_path.as_deref(), req.image_b64.as_deref())?;
    let resized = apply_resize(
        src_img,
        req.resize_mode.as_deref().unwrap_or("none"),
        req.resize_value.unwrap_or(0),
    );
    let prepared = flatten_matte_if_needed(
        resized,
        &req.format,
        req.matte_color.as_deref().unwrap_or("#ffffff"),
    );
    let (w, h) = prepared.dimensions();
    let (bytes, mime, ext) = encode_image_bytes(
        &prepared,
        &req.format,
        req.quality.unwrap_or(88),
        req.lossless.unwrap_or(false),
    )?;

    let preview_b64 = if matches!(ext, "png" | "jpg" | "webp" | "bmp" | "gif") {
        format!("data:{mime};base64,{}", BASE64.encode(&bytes))
    } else {
        // Browsers cannot always render raw TIFF/TGA/ICO inline; render PNG preview matching dimensions
        let (png_bytes, _, _) = encode_image_bytes(&prepared, "png", 95, true)?;
        format!("data:image/png;base64,{}", BASE64.encode(&png_bytes))
    };

    Ok(NativeExportPreview {
        format: req.format,
        size_bytes: bytes.len(),
        original_size_bytes: orig_size,
        width: w,
        height: h,
        preview_data_url: preview_b64,
    })
}

pub fn run_native_save_image(req: NativeSaveRequest) -> Result<NativeExportSaveResult, String> {
    let (src_img, _) = decode_source(req.source_path.as_deref(), req.image_b64.as_deref())?;
    let resized = apply_resize(
        src_img,
        req.resize_mode.as_deref().unwrap_or("none"),
        req.resize_value.unwrap_or(0),
    );
    let prepared = flatten_matte_if_needed(
        resized,
        &req.format,
        req.matte_color.as_deref().unwrap_or("#ffffff"),
    );
    let (w, h) = prepared.dimensions();
    let (bytes, _, _) = encode_image_bytes(
        &prepared,
        &req.format,
        req.quality.unwrap_or(90),
        req.lossless.unwrap_or(false),
    )?;

    let out_path = Path::new(&req.output_path);
    if let Some(parent) = out_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating output directory: {e}"))?;
    }
    fs::write(out_path, &bytes).map_err(|e| format!("Failed saving file {}: {e}", req.output_path))?;

    Ok(NativeExportSaveResult {
        saved_path: req.output_path,
        format: req.format,
        size_bytes: bytes.len() as u64,
        width: w,
        height: h,
    })
}

fn collect_dir_images(dir: &Path, recursive: bool, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            if recursive {
                collect_dir_images(&p, true, out);
            }
        } else if p.is_file() {
            let ext = p
                .extension()
                .and_then(|s| s.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            if NATIVE_READ_EXTS.contains(&ext.as_str()) {
                out.push(p);
            }
        }
    }
}

fn format_rename(template: &str, stem: &str, ext: &str, idx: usize, w: u32, h: u32) -> String {
    let mut name = if template.trim().is_empty() {
        "{stem}".to_string()
    } else {
        template.trim().to_string()
    };
    name = name
        .replace("{stem}", stem)
        .replace("{ai_name}", stem)
        .replace("{ext}", ext)
        .replace("{width}", &w.to_string())
        .replace("{height}", &h.to_string())
        .replace("{index:03d}", &format!("{idx:03}"))
        .replace("{index:02d}", &format!("{idx:02}"))
        .replace("{index}", &idx.to_string());
    let clean: String = name
        .chars()
        .filter(|ch| !matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'))
        .collect();
    if clean.is_empty() {
        format!("{stem}_{idx}")
    } else {
        clean
    }
}

pub fn run_native_batch(
    app: &AppHandle,
    req: NativeBatchRequest,
    cancel_flag: &Arc<AtomicBool>,
) -> Result<NativeBatchStatus, String> {
    let mut sources: Vec<PathBuf> = req.paths.iter().map(PathBuf::from).filter(|p| p.is_file()).collect();
    if sources.is_empty() {
        if let Some(ref dir) = req.input_dir {
            collect_dir_images(Path::new(dir), req.recursive.unwrap_or(false), &mut sources);
        }
    }
    if sources.is_empty() {
        return Err("No valid image files selected for batch conversion.".to_string());
    }

    let base_out_dir = match req.output_dir.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(dir) => PathBuf::from(dir),
        None => sources[0]
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join(format!("axpro_batch_{}", req.format.to_ascii_lowercase())),
    };
    fs::create_dir_all(&base_out_dir)
        .map_err(|e| format!("Failed creating batch output directory: {e}"))?;

    let job_id = format!("native_{}", std::process::id());
    let total = sources.len();
    let mut outputs = Vec::new();
    let mut errors = Vec::new();
    let mut succeeded = 0usize;
    let mut failed = 0usize;

    for (idx, src) in sources.iter().enumerate() {
        if cancel_flag.load(Ordering::Relaxed) {
            let status = NativeBatchStatus {
                job_id,
                status: "cancelled".to_string(),
                total,
                completed: idx,
                succeeded,
                failed,
                progress: idx as f64 / total.max(1) as f64,
                output_dir: base_out_dir.to_string_lossy().to_string(),
                current_file: String::new(),
                outputs,
                errors,
            };
            let _ = app.emit("axpro://batch-progress", status.clone());
            return Ok(status);
        }

        let fname = src
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("image")
            .to_string();
        let stem = src
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("image")
            .to_string();

        let step = (|| -> Result<String, String> {
            let img = image::open(src).map_err(|e| format!("Open failed: {e}"))?;
            let after_preset = apply_preset(img, req.preset.as_deref().unwrap_or("none"));
            let resized = apply_resize(
                after_preset,
                req.resize_mode.as_deref().unwrap_or("none"),
                req.resize_value.unwrap_or(0),
            );
            let prepared = flatten_matte_if_needed(
                resized,
                &req.format,
                req.matte_color.as_deref().unwrap_or("#ffffff"),
            );
            let (w, h) = prepared.dimensions();
            let (bytes, _, ext) = encode_image_bytes(
                &prepared,
                &req.format,
                req.quality.unwrap_or(88),
                req.lossless.unwrap_or(false),
            )?;
            let out_stem = format_rename(
                req.rename_template.as_deref().unwrap_or("{stem}"),
                &stem,
                ext,
                idx + 1,
                w,
                h,
            );
            let dest = base_out_dir.join(format!("{out_stem}.{ext}"));
            fs::write(&dest, bytes).map_err(|e| format!("Write failed: {e}"))?;
            Ok(dest.to_string_lossy().to_string())
        })();

        match step {
            Ok(saved) => {
                succeeded += 1;
                outputs.push(saved);
            }
            Err(err) => {
                failed += 1;
                errors.push(format!("{fname}: {err}"));
            }
        }

        let completed = idx + 1;
        let progress_status = NativeBatchStatus {
            job_id: job_id.clone(),
            status: "running".to_string(),
            total,
            completed,
            succeeded,
            failed,
            progress: completed as f64 / total.max(1) as f64,
            output_dir: base_out_dir.to_string_lossy().to_string(),
            current_file: fname,
            outputs: outputs.clone(),
            errors: errors.clone(),
        };
        let _ = app.emit("axpro://batch-progress", progress_status);
    }

    let final_status = NativeBatchStatus {
        job_id,
        status: "completed".to_string(),
        total,
        completed: total,
        succeeded,
        failed,
        progress: 1.0,
        output_dir: base_out_dir.to_string_lossy().to_string(),
        current_file: String::new(),
        outputs,
        errors,
    };
    let _ = app.emit("axpro://batch-progress", final_status.clone());
    Ok(final_status)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rename_template_substitutes_tokens() {
        assert_eq!(
            format_rename("{stem}_{index:03d}_{width}x{height}", "sprite", "png", 7, 128, 64),
            "sprite_007_128x64"
        );
    }

    #[test]
    fn trim_and_encode_png_roundtrips() {
        let mut rgba = RgbaImage::from_pixel(10, 10, Rgba([0, 0, 0, 0]));
        rgba.put_pixel(3, 4, Rgba([255, 20, 10, 255]));
        rgba.put_pixel(5, 6, Rgba([20, 255, 10, 255]));
        let trimmed = trim_alpha_rgba(rgba);
        assert_eq!(trimmed.dimensions(), (3, 3));
        let (bytes, mime, ext) =
            encode_image_bytes(&DynamicImage::ImageRgba8(trimmed), "png", 90, true).unwrap();
        assert_eq!(mime, "image/png");
        assert_eq!(ext, "png");
        assert!(!bytes.is_empty());
    }
}
