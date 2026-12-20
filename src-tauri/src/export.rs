//! Export of one Mermaid diagram as an SVG or PNG file (S14, FR-MERMAID-05): the Save dialog, and an atomic write of the
//! bytes the page made. The bytes come as the raw invoke body (no JSON array of numbers); the target path comes in the
//! `x-path` header, percent-encoded, because header values are ASCII and paths need not be.

use std::fs;
use std::io::Write;
use std::path::Path;

use crate::logging;

/// The dialog's filter for an extension the page asks for.
fn filter_for(ext: &str) -> (&'static str, &'static str) {
    match ext {
        "png" => ("PNG image", "png"),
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
    }
}
