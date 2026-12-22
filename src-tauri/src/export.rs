//! Export of one Mermaid diagram as an SVG or PNG file (S14, FR-MERMAID-05): the Save dialog, and an atomic write of the
//! bytes the page made. The HTML export (S16, FR-EXPORT-02) uses the same dialog and reads local images as `data:` URIs. The bytes come as the raw invoke body (no JSON array of numbers); the target path comes in the
//! `x-path` header, percent-encoded, because header values are ASCII and paths need not be.

use std::fs;
use std::io::Write;
use std::path::Path;

use crate::logging;

/// The dialog's filter for an extension the page asks for.
fn filter_for(ext: &str) -> (&'static str, &'static str) {
    match ext {
        "png" => ("PNG image", "png"),
        "html" => ("HTML", "html"),
        _ => ("SVG image", "svg"),
    }
}

/// Native Save dialog for an exported diagram: `default_name` in `dir` (the document's folder, else Documents).
#[tauri::command]
pub async fn pick_export_path(app: tauri::AppHandle, window: tauri::WebviewWindow, default_name: String, ext: String, dir: Option<String>) -> Option<String> {
    use tauri::Manager;
    use tauri_plugin_dialog::DialogExt;
    let (label, ext) = filter_for(&ext);
    let start = dir
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_dir())
        .or_else(|| app.path().document_dir().ok());
    let mut dialog = app.dialog().file().set_parent(&window).set_file_name(default_name).add_filter(label, &[ext]);
    if let Some(d) = start {
        dialog = dialog.set_directory(d);
    }
    dialog.blocking_save_file().and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned())
}

/// Decodes `%XX` escapes (as `encodeURIComponent` writes them) into a UTF-8 string.
pub fn percent_decode(s: &str) -> Result<String, String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = s.get(i + 1..i + 3).ok_or("bad escape in path")?;
            out.push(u8::from_str_radix(hex, 16).map_err(|_| "bad escape in path")?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "path is not UTF-8".to_owned())
}

/// Writes through a temp file in the same folder and renames it over the target, so a failed write never leaves half a file.
pub fn write_bytes_atomic(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let name = target.file_name().ok_or("path has no file name")?.to_string_lossy().into_owned();
    let tmp = target.with_file_name(format!("{name}.mdtiger-tmp"));
    let result = (|| -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        fs::rename(&tmp, target)
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    Ok(())
}

/// Writes the raw body of the request to the path in its `x-path` header.
#[tauri::command]
pub fn write_bytes(request: tauri::ipc::Request) -> Result<(), String> {
    let raw = request.headers().get("x-path").and_then(|v| v.to_str().ok()).ok_or("no path")?;
    let path = percent_decode(raw)?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    logging::info(&format!("export diagram: {path} ({} bytes)", bytes.len()));
    write_bytes_atomic(Path::new(&path), bytes)
}

/// Images bigger than this are not embedded (the export keeps their placeholder text).
pub const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;

/// A local image as a `data:` URI. Errors are a short message for the log.
#[tauri::command]
pub fn image_data_url(path: String) -> Result<String, String> {
    data_url(std::path::Path::new(&path))
}

pub fn data_url(path: &std::path::Path) -> Result<String, String> {
    let mime = mime_for(path).ok_or_else(|| "not an image type".to_owned())?;
    let size = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    if size > MAX_IMAGE_BYTES {
        return Err(format!("too big to embed ({size} bytes)"));
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    Ok(format!("data:{mime};base64,{}", base64(&bytes)))
}

/// The MIME type of an image file, from its extension.
pub fn mime_for(path: &std::path::Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        _ => return None,
    })
}

/// Standard base64 with padding (RFC 4648), so no crate is needed for this one use.
pub fn base64(data: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        out.push(ABC[(n >> 18) as usize & 63] as char);
        out.push(ABC[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { ABC[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { ABC[n as usize & 63] as char } else { '=' });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_encoded_paths() {
        assert_eq!(percent_decode("C%3A%5CUsers%5Cb%C3%A1n%5Cdiagram%201.svg").unwrap(), "C:\\Users\\b\u{e1}n\\diagram 1.svg");
        assert_eq!(percent_decode("/tmp/a.png").unwrap(), "/tmp/a.png");
        assert!(percent_decode("bad%2").is_err());
        assert!(percent_decode("bad%zz").is_err());
        assert!(percent_decode("%ff").is_err());
    }

    #[test]
    fn writes_bytes_and_leaves_no_temp_file() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("d.png");
        write_bytes_atomic(&p, &[0x89, b'P', b'N', b'G']).unwrap();
        write_bytes_atomic(&p, &[1, 2, 3]).unwrap();
        assert_eq!(fs::read(&p).unwrap(), vec![1, 2, 3]);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn a_failed_write_reports_an_error() {
        let dir = tempfile::tempdir().unwrap();
        assert!(write_bytes_atomic(&dir.path().join("missing").join("d.svg"), b"<svg/>").is_err());
    }

    #[test]
    fn filters_follow_the_extension() {
        assert_eq!(filter_for("png"), ("PNG image", "png"));
        assert_eq!(filter_for("svg"), ("SVG image", "svg"));
        assert_eq!(filter_for("html"), ("HTML", "html"));
    }

    #[test]
    fn base64_matches_rfc_4648_vectors() {
        let cases = [("", ""), ("f", "Zg=="), ("fo", "Zm8="), ("foo", "Zm9v"), ("foob", "Zm9vYg=="), ("fooba", "Zm9vYmE="), ("foobar", "Zm9vYmFy")];
        for (plain, encoded) in cases {
            assert_eq!(base64(plain.as_bytes()), encoded, "{plain}");
        }
        assert_eq!(base64(&[0xff, 0xfe, 0xfd]), "//79");
    }

    #[test]
    fn mime_types_come_from_the_extension() {
        assert_eq!(mime_for(std::path::Path::new("a/b.PNG")), Some("image/png"));
        assert_eq!(mime_for(std::path::Path::new("x.jpeg")), Some("image/jpeg"));
        assert_eq!(mime_for(std::path::Path::new("x.svg")), Some("image/svg+xml"));
        assert_eq!(mime_for(std::path::Path::new("x.md")), None);
        assert_eq!(mime_for(std::path::Path::new("noext")), None);
    }

    #[test]
    fn data_url_reads_the_file_and_refuses_what_it_cannot_embed() {
        let dir = tempfile::tempdir().unwrap();
        let png = dir.path().join("dot.png");
        std::fs::write(&png, [0x89, b'P', b'N', b'G']).unwrap();
        assert_eq!(data_url(&png).unwrap(), "data:image/png;base64,iVBORw==");
        assert!(data_url(&dir.path().join("missing.png")).is_err());
        let txt = dir.path().join("notes.txt");
        std::fs::write(&txt, "x").unwrap();
        assert!(data_url(&txt).is_err());
        let big = dir.path().join("big.gif");
        std::fs::File::create(&big).unwrap().set_len(MAX_IMAGE_BYTES + 1).unwrap();
        assert!(data_url(&big).unwrap_err().contains("too big"));
    }
}
