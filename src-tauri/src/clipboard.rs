use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ClipboardImageSize {
    pub width: u32,
    pub height: u32,
}

const PNG_SIGNATURE: &[u8; 8] = b"\x89PNG\r\n\x1a\n";

/// Reads width/height from a PNG stream's IHDR header without decoding pixel data.
pub fn parse_png_dimensions(bytes: &[u8]) -> Option<ClipboardImageSize> {
    if bytes.len() < 24 {
        return None;
    }
    if &bytes[0..8] != PNG_SIGNATURE {
        return None;
    }
    if &bytes[12..16] != b"IHDR" {
        return None;
    }
    let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    if width == 0 || height == 0 {
        return None;
    }
    Some(ClipboardImageSize { width, height })
}

/// Reads width/height from a Windows CF_DIB / CF_DIBV5 header without decoding pixel data.
pub fn parse_dib_dimensions(bytes: &[u8]) -> Option<ClipboardImageSize> {
    if bytes.len() < 12 {
        return None;
    }
    let header_size = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
    let (width, height) = if header_size == 12 {
        // Legacy BITMAPCOREHEADER (OS/2 DIB)
        let w = u16::from_le_bytes([bytes[4], bytes[5]]) as u32;
        let h = u16::from_le_bytes([bytes[6], bytes[7]]) as u32;
        (w, h)
    } else if header_size >= 40 {
        // BITMAPINFOHEADER / BITMAPV4HEADER / BITMAPV5HEADER
        let w = i32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]).unsigned_abs();
        let h = i32::from_le_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]).unsigned_abs();
        (w, h)
    } else {
        return None;
    };
    if width == 0 || height == 0 {
        return None;
    }
    Some(ClipboardImageSize { width, height })
}

#[cfg(windows)]
mod imp {
    use super::{parse_dib_dimensions, parse_png_dimensions, ClipboardImageSize};
    use std::ffi::c_void;
    use std::ptr;
    use std::thread;
    use std::time::Duration;

    const CF_DIB: u32 = 8;
    const CF_DIBV5: u32 = 17;

    #[link(name = "user32")]
    extern "system" {
        fn OpenClipboard(hwnd_new_owner: *mut c_void) -> i32;
        fn CloseClipboard() -> i32;
        fn IsClipboardFormatAvailable(format: u32) -> i32;
        fn GetClipboardData(format: u32) -> *mut c_void;
        fn RegisterClipboardFormatW(format_name: *const u16) -> u32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalLock(h_mem: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(h_mem: *mut c_void) -> i32;
        fn GlobalSize(h_mem: *mut c_void) -> usize;
    }

    struct ClipboardGuard;

    impl Drop for ClipboardGuard {
        fn drop(&mut self) {
            unsafe {
                CloseClipboard();
            }
        }
    }

    struct GlobalLockGuard {
        handle: *mut c_void,
    }

    impl Drop for GlobalLockGuard {
        fn drop(&mut self) {
            unsafe {
                GlobalUnlock(self.handle);
            }
        }
    }

    fn with_clipboard_bytes<T>(format: u32, f: impl FnOnce(&[u8]) -> Option<T>) -> Option<T> {
        unsafe {
            if IsClipboardFormatAvailable(format) == 0 {
                return None;
            }
            let handle = GetClipboardData(format);
            if handle.is_null() {
                return None;
            }
            let size = GlobalSize(handle);
            if size == 0 {
                return None;
            }
            let ptr = GlobalLock(handle) as *const u8;
            if ptr.is_null() {
                return None;
            }
            let _lock = GlobalLockGuard { handle };
            let bytes = std::slice::from_raw_parts(ptr, size);
            f(bytes)
        }
    }

    pub fn read_clipboard_image_dimensions() -> Option<ClipboardImageSize> {
        let mut opened = false;
        for attempt in 0..3 {
            if unsafe { OpenClipboard(ptr::null_mut()) } != 0 {
                opened = true;
                break;
            }
            if attempt < 2 {
                thread::sleep(Duration::from_millis(5));
            }
        }
        if !opened {
            return None;
        }
        let _guard = ClipboardGuard;

        // 1. Registered "PNG" format (used by browsers, Electron, Snipping Tool, etc.)
        let png_name: Vec<u16> = "PNG\0".encode_utf16().collect();
        let png_format = unsafe { RegisterClipboardFormatW(png_name.as_ptr()) };
        if png_format != 0 {
            if let Some(size) = with_clipboard_bytes(png_format, parse_png_dimensions) {
                return Some(size);
            }
        }

        // 2. CF_DIBV5 / CF_DIB (standard Windows bitmap clipboard formats)
        if let Some(size) = with_clipboard_bytes(CF_DIBV5, parse_dib_dimensions) {
            return Some(size);
        }
        if let Some(size) = with_clipboard_bytes(CF_DIB, parse_dib_dimensions) {
            return Some(size);
        }

        None
    }
}

#[cfg(not(windows))]
mod imp {
    use super::ClipboardImageSize;

    pub fn read_clipboard_image_dimensions() -> Option<ClipboardImageSize> {
        None
    }
}

pub fn read_clipboard_image_dimensions() -> Option<ClipboardImageSize> {
    imp::read_clipboard_image_dimensions()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_png_ihdr_dimensions() {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(PNG_SIGNATURE);
        bytes.extend_from_slice(&13u32.to_be_bytes());
        bytes.extend_from_slice(b"IHDR");
        bytes.extend_from_slice(&1280u32.to_be_bytes());
        bytes.extend_from_slice(&720u32.to_be_bytes());
        assert_eq!(
            parse_png_dimensions(&bytes),
            Some(ClipboardImageSize {
                width: 1280,
                height: 720,
            })
        );
    }

    #[test]
    fn rejects_invalid_or_truncated_png() {
        assert_eq!(parse_png_dimensions(b"not a png"), None);
        assert_eq!(parse_png_dimensions(PNG_SIGNATURE), None);
    }

    #[test]
    fn parses_dib_bottom_up_and_top_down_dimensions() {
        let mut bottom_up = vec![0u8; 40];
        bottom_up[0..4].copy_from_slice(&40u32.to_le_bytes());
        bottom_up[4..8].copy_from_slice(&640i32.to_le_bytes());
        bottom_up[8..12].copy_from_slice(&480i32.to_le_bytes());
        assert_eq!(
            parse_dib_dimensions(&bottom_up),
            Some(ClipboardImageSize {
                width: 640,
                height: 480,
            })
        );

        let mut top_down = vec![0u8; 40];
        top_down[0..4].copy_from_slice(&124u32.to_le_bytes()); // BITMAPV5HEADER size
        top_down[4..8].copy_from_slice(&1920i32.to_le_bytes());
        top_down[8..12].copy_from_slice(&(-1080i32).to_le_bytes());
        assert_eq!(
            parse_dib_dimensions(&top_down),
            Some(ClipboardImageSize {
                width: 1920,
                height: 1080,
            })
        );
    }

    #[test]
    fn parses_legacy_bitmap_core_header() {
        let mut core = vec![0u8; 12];
        core[0..4].copy_from_slice(&12u32.to_le_bytes());
        core[4..6].copy_from_slice(&320u16.to_le_bytes());
        core[6..8].copy_from_slice(&240u16.to_le_bytes());
        assert_eq!(
            parse_dib_dimensions(&core),
            Some(ClipboardImageSize {
                width: 320,
                height: 240,
            })
        );
    }

    #[test]
    fn rejects_invalid_or_zero_dib() {
        assert_eq!(parse_dib_dimensions(&[0u8; 8]), None);
        let mut zero_dim = vec![0u8; 40];
        zero_dim[0..4].copy_from_slice(&40u32.to_le_bytes());
        assert_eq!(parse_dib_dimensions(&zero_dim), None);
    }
}
