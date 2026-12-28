// Clipboard formats beyond plain text (S15): the HTML on the clipboard (rich paste, FR-EDIT-12) and pasted images saved
// next to the document (FR-LINK-04). Plain text stays in system.rs (`clipboard_text`).
//
// Ctrl+V reads the clipboard in the page (the paste event hands out HTML and image files without a permission prompt);
// these commands serve the context menu's Paste, which cannot read the clipboard in the page, and save the image bytes.

use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};

use crate::logging;

/// Pasted images larger than this are refused (a screenshot of a 4K screen is a few MB).
const MAX_IMAGE_BYTES: usize = 64 * 1024 * 1024;

/// The folder next to the document that pasted images go into.
const IMAGE_DIR: &str = "images";

/// The HTML of a CF_HTML ("HTML Format") payload: from `StartHTML` to `EndHTML` (the fragment with its context, so a
/// copied table row keeps its table), else from `StartFragment` to `EndFragment`, else everything after the header.
pub fn cf_html_body(raw: &[u8]) -> String {
    let raw = match raw.iter().position(|&b| b == 0) {
        Some(n) => &raw[..n],
        None => raw,
    };
    let head_len = raw.len().min(1024);
    let head = String::from_utf8_lossy(&raw[..head_len]);
    let offset = |key: &str| -> Option<usize> {
        let at = head.find(&format!("{key}:"))? + key.len() + 1;
        let digits: String = head[at..].chars().take_while(|c| c.is_ascii_digit() || *c == '-').collect();
        digits.parse::<i64>().ok().filter(|v| *v >= 0).map(|v| v as usize)
    };
    let slice = |a: Option<usize>, b: Option<usize>| -> Option<&[u8]> {
        let (a, b) = (a?, b?);
        if a < b && b <= raw.len() {
            Some(&raw[a..b])
        } else {
            None
        }
    };
    let body = slice(offset("StartHTML"), offset("EndHTML"))
        .or_else(|| slice(offset("StartFragment"), offset("EndFragment")))
        .unwrap_or_else(|| {
            // No usable offsets: drop the "Key:value" header lines.
            let start = raw.iter().position(|&b| b == b'<').unwrap_or(0);
            &raw[start..]
        });
    String::from_utf8_lossy(body).into_owned()
}

/// The file extension for image bytes, by their magic number; None if they are not an image MdTiger shows.
pub fn image_ext(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some("png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("gif")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else if bytes.starts_with(b"BM") && bytes.len() > 54 {
        Some("bmp")
    } else {
        None
    }
}

/// A file-name stem from the front end (e.g. `pasted-20261220-153012`): letters, digits, `-` and `_` only.
fn clean_stem(stem: &str) -> String {
    let s: String = stem.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').take(64).collect();
    if s.is_empty() {
        "pasted".to_owned()
    } else {
        s
    }
}

/// Writes `bytes` to `<folder of doc>/images/<stem>.<ext>` (with `-2`, `-3`, … if that exists; never overwrites) and
/// returns the link to it relative to the document, with forward slashes.
pub fn save_image(doc_path: &Path, bytes: &[u8], stem: &str) -> Result<String, String> {
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(format!("the image is too large ({} MB)", bytes.len() / (1024 * 1024)));
    }
    let ext = image_ext(bytes).ok_or("the clipboard data is not an image MdTiger can save")?;
    let folder = doc_path.parent().filter(|p| !p.as_os_str().is_empty()).ok_or("the document has no folder")?;
    let dir: PathBuf = folder.join(IMAGE_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    let stem = clean_stem(stem);
    for n in 1..=999 {
        let name = if n == 1 { format!("{stem}.{ext}") } else { format!("{stem}-{n}.{ext}") };
        let path = dir.join(&name);
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut f) => {
                if let Err(e) = f.write_all(bytes).and_then(|_| f.sync_all()) {
                    drop(f);
                    let _ = std::fs::remove_file(&path);
                    return Err(format!("cannot write {}: {e}", path.display()));
                }
                logging::info(&format!("pasted image saved: {} ({} bytes)", path.display(), bytes.len()));
                return Ok(format!("{IMAGE_DIR}/{name}"));
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("cannot create {}: {e}", path.display())),
        }
    }
    Err("too many pasted images with the same name".to_owned())
}

/// A CF_DIB (BITMAPINFOHEADER and pixels; 24 or 32 bits, uncompressed or with the standard bit fields) as PNG bytes.
pub fn dib_to_png(dib: &[u8]) -> Option<Vec<u8>> {
    let u32_at = |i: usize| dib.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    let i32_at = |i: usize| u32_at(i).map(|v| v as i32);
    let header = u32_at(0)? as usize;
    if header < 40 {
        return None;
    }
    let width = i32_at(4)?;
    let height = i32_at(8)?;
    let bits = u16::from_le_bytes([*dib.get(14)?, *dib.get(15)?]) as usize;
    let compression = u32_at(16)?;
    if width <= 0 || height == 0 || width > 32768 || height.unsigned_abs() > 32768 || !(bits == 24 || bits == 32) {
        return None;
    }
    // BI_RGB = 0, BI_BITFIELDS = 3 (three masks follow a 40-byte header; later headers contain them).
    let masks = match compression {
        0 => 0,
        3 if header == 40 => 12,
        3 => 0,
        _ => return None,
    };
    let colors = u32_at(32)? as usize;
    let offset = header + masks + colors * 4;
    let (w, h) = (width as usize, height.unsigned_abs() as usize);
    let stride = (w * bits).div_ceil(32) * 4;
    if dib.len() < offset + stride * h {
        return None;
    }
    let bpp = bits / 8;
    let mut rgba = vec![0u8; w * h * 4];
    let mut any_alpha = false;
    for y in 0..h {
        // A positive height is bottom-up.
        let src_row = if height > 0 { h - 1 - y } else { y };
        let row = &dib[offset + src_row * stride..];
        for x in 0..w {
            let p = &row[x * bpp..x * bpp + bpp];
            let o = (y * w + x) * 4;
            rgba[o] = p[2];
            rgba[o + 1] = p[1];
            rgba[o + 2] = p[0];
            rgba[o + 3] = if bpp == 4 { p[3] } else { 255 };
            any_alpha |= bpp == 4 && p[3] != 0;
        }
    }
    // 32-bit DIBs from most programs leave the fourth byte at 0: that is "no alpha", not "fully transparent".
    if bpp == 4 && !any_alpha {
        for px in rgba.chunks_exact_mut(4) {
            px[3] = 255;
        }
    }
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, w as u32, h as u32);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        let mut writer = enc.write_header().ok()?;
        writer.write_image_data(&rgba).ok()?;
    }
    Some(out)
}

/// Percent-decoding for the header values the front end sends with `encodeURIComponent`.
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

// ------------------------------------------------------------------ commands

/// The HTML on the clipboard ("" if there is none).
#[tauri::command]
pub fn clipboard_html() -> String {
    #[cfg(windows)]
    {
        use clipboard_win::{formats, get_clipboard};
        let Some(fmt) = clipboard_win::register_format("HTML Format") else {
            return String::new();
        };
        match get_clipboard::<Vec<u8>, _>(formats::RawData(fmt.get())) {
            Ok(raw) => return cf_html_body(&raw),
            Err(e) => logging::info(&format!("clipboard: no HTML ({e})")),
        }
    }
    #[cfg(not(windows))]
    {
        match arboard::Clipboard::new().and_then(|mut c| c.get().html()) {
            Ok(html) => return html,
            Err(e) => logging::info(&format!("clipboard: no HTML ({e})")),
        }
    }
    #[allow(unreachable_code)]
    String::new()
}

/// Saves the image on the clipboard next to the document and returns its relative link; None if the clipboard holds
/// no image. Windows only: macOS and Linux paste images with Ctrl+V / Cmd+V (the paste event), and answer None here.
#[tauri::command]
pub fn clipboard_save_image(doc_path: String, stem: String) -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        use clipboard_win::{formats, get_clipboard};
        // "PNG" (Snipping Tool, browsers, Office) keeps transparency; CF_DIB is what every program offers.
        let png = clipboard_win::register_format("PNG")
            .filter(|f| clipboard_win::is_format_avail(f.get()))
            .and_then(|f| get_clipboard::<Vec<u8>, _>(formats::RawData(f.get())).ok())
            .filter(|b| image_ext(b) == Some("png"));
        let bytes = match png {
            Some(b) => Some(b),
            None => match get_clipboard::<Vec<u8>, _>(formats::RawData(formats::CF_DIB)) {
                Ok(dib) => Some(dib_to_png(&dib).ok_or("the clipboard image has a format MdTiger cannot read")?),
                Err(_) => None,
            },
        };
        return match bytes {
            Some(b) => save_image(Path::new(&doc_path), &b, &stem).map(Some),
            None => Ok(None),
        };
    }
    #[cfg(not(windows))]
    {
        let _ = (doc_path, stem);
        Ok(None)
    }
}

/// Saves image bytes the page read from a paste event. The body is the raw bytes; the headers `x-doc-path` and
/// `x-stem` (percent-encoded) name the document and the file-name stem. Returns the relative link.
#[tauri::command]
pub fn save_pasted_image(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the image bytes as the request body".to_owned());
    };
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).map(percent_decode);
    let doc = header("x-doc-path").ok_or("missing x-doc-path")?;
    let stem = header("x-stem").unwrap_or_default();
    save_image(Path::new(&doc), bytes, &stem).inspect_err(|e| logging::warn(&format!("pasted image not saved: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cf_html(fragment: &str) -> Vec<u8> {
        let pre = "<html><body><!--StartFragment-->";
        let post = "<!--EndFragment--></body></html>";
        let header_len = "Version:0.9\r\nStartHTML:0000000000\r\nEndHTML:0000000000\r\nStartFragment:0000000000\r\nEndFragment:0000000000\r\n".len();
        let sh = header_len;
        let sf = sh + pre.len();
        let ef = sf + fragment.len();
        let eh = ef + post.len();
        format!("Version:0.9\r\nStartHTML:{sh:010}\r\nEndHTML:{eh:010}\r\nStartFragment:{sf:010}\r\nEndFragment:{ef:010}\r\n{pre}{fragment}{post}\0").into_bytes()
    }

    #[test]
    fn cf_html_gives_the_html_with_its_context() {
        let raw = cf_html("<b>bold</b> é");
        assert_eq!(cf_html_body(&raw), "<html><body><!--StartFragment--><b>bold</b> é<!--EndFragment--></body></html>");
    }

    #[test]
    fn cf_html_without_start_html_uses_the_fragment() {
        let raw = b"Version:1.0\r\nStartHTML:-1\r\nEndHTML:-1\r\nStartFragment:0000000081\r\nEndFragment:0000000092\r\n<p>x</p><i>fragment</i>";
        let s = String::from_utf8_lossy(raw);
        let sf = s.find("<i>").unwrap();
        let fixed = s.replace("0000000081", &format!("{sf:010}")).replace("0000000092", &format!("{:010}", sf + "<i>fragment</i>".len()));
        assert_eq!(cf_html_body(fixed.as_bytes()), "<i>fragment</i>");
        // Broken offsets: everything from the first tag.
        assert_eq!(cf_html_body(b"Version:0.9\r\nStartHTML:9999\r\nEndHTML:99999\r\n<p>x</p>"), "<p>x</p>");
    }

    #[test]
    fn image_types_by_magic_number() {
        assert_eq!(image_ext(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0]), Some("png"));
        assert_eq!(image_ext(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("jpg"));
        assert_eq!(image_ext(b"GIF89a...."), Some("gif"));
        assert_eq!(image_ext(b"RIFF\0\0\0\0WEBPVP8 "), Some("webp"));
        assert_eq!(image_ext(b"<html>"), None);
        assert_eq!(image_ext(b""), None);
    }

    fn png_bytes() -> Vec<u8> {
        // 2x1 pixels, 24-bit, bottom-up: blue then red (BGR in the file).
        let mut dib = vec![0u8; 40];
        dib[0] = 40;
        dib[4] = 2;
        dib[8] = 1;
        dib[12] = 1;
        dib[14] = 24;
        dib.extend_from_slice(&[255, 0, 0, 0, 0, 255, 0, 0]);
        dib_to_png(&dib).expect("png")
    }

    #[test]
    fn dib_converts_to_png() {
        let png = png_bytes();
        assert_eq!(image_ext(&png), Some("png"));
        let decoder = png::Decoder::new(std::io::Cursor::new(png));
        let mut reader = decoder.read_info().unwrap();
        let mut buf = vec![0; reader.output_buffer_size().unwrap()];
        let info = reader.next_frame(&mut buf).unwrap();
        assert_eq!((info.width, info.height), (2, 1));
        assert_eq!(&buf[..8], &[0, 0, 255, 255, 255, 0, 0, 255]);
        // Not a bitmap, an unsupported depth, a short buffer.
        assert!(dib_to_png(b"short").is_none());
        let mut dib8 = vec![0u8; 60];
        dib8[0] = 40;
        dib8[4] = 1;
        dib8[8] = 1;
        dib8[14] = 8;
        assert!(dib_to_png(&dib8).is_none());
    }

    #[test]
    fn a_32_bit_dib_without_alpha_is_opaque() {
        let mut dib = vec![0u8; 40];
        dib[0] = 40;
        dib[4] = 1;
        dib[8] = 0xFF; // height -1: top-down
        dib[9] = 0xFF;
        dib[10] = 0xFF;
        dib[11] = 0xFF;
        dib[14] = 32;
        dib.extend_from_slice(&[10, 20, 30, 0]);
        let png = dib_to_png(&dib).unwrap();
        let mut reader = png::Decoder::new(std::io::Cursor::new(png)).read_info().unwrap();
        let mut buf = vec![0; reader.output_buffer_size().unwrap()];
        reader.next_frame(&mut buf).unwrap();
        assert_eq!(&buf[..4], &[30, 20, 10, 255]);
    }

    #[test]
    fn images_are_saved_next_to_the_document_with_unique_names() {
        let dir = tempfile::tempdir().unwrap();
        let doc = dir.path().join("notes.md");
        let png = png_bytes();
        assert_eq!(save_image(&doc, &png, "pasted-20261220-120000").unwrap(), "images/pasted-20261220-120000.png");
        assert_eq!(save_image(&doc, &png, "pasted-20261220-120000").unwrap(), "images/pasted-20261220-120000-2.png");
        assert_eq!(std::fs::read(dir.path().join("images").join("pasted-20261220-120000.png")).unwrap(), png);
        // The stem is cleaned of path characters.
        assert_eq!(save_image(&doc, &png, "../../evil name").unwrap(), "images/evilname.png");
        assert_eq!(save_image(&doc, &png, "").unwrap(), "images/pasted.png");
        // Not an image: nothing is written.
        assert!(save_image(&doc, b"<html>", "x").is_err());
        assert!(!dir.path().join("images").join("x.png").exists());
    }

    #[test]
    fn percent_decoding() {
        assert_eq!(percent_decode("C%3A%5CUsers%5Cme%5Cn%C3%A9v.md"), "C:\\Users\\me\\név.md");
        assert_eq!(percent_decode("plain%2"), "plain%2");
        assert_eq!(percent_decode("%41"), "A");
    }
}
