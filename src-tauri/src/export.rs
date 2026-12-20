//! Export to HTML (FR-EXPORT-02, S16): the Save dialog, and local images as `data:` URIs so the file stands alone. The
//! file itself is written with `files::write_file`.

/// Images bigger than this are not embedded (the export keeps their placeholder text).
pub const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;

/// Native Save dialog for the HTML file: `default_name` in `dir` (the document's folder, the last export folder, else Documents).
#[tauri::command]
pub async fn pick_html_path(app: tauri::AppHandle, window: tauri::WebviewWindow, default_name: String, dir: Option<String>) -> Option<String> {
    use tauri::Manager;
    use tauri_plugin_dialog::DialogExt;
    let start = dir
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_dir())
        .or_else(|| app.path().document_dir().ok());
    let mut dialog = app.dialog().file().set_parent(&window).set_file_name(default_name).add_filter("HTML", &["html", "htm"]);
    if let Some(d) = start {
        dialog = dialog.set_directory(d);
    }
    dialog.blocking_save_file().and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned())
}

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
