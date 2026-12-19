//! Custom rendering styles (FR-STYLE-04): `*.css` files in `<settings dir>\styles\`.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;

use crate::profile;

fn dir() -> PathBuf {
    profile::settings_dir().join("styles")
}

fn mtime_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Serialize, Debug, PartialEq)]
pub struct StyleFile {
    pub name: String,
    pub mtime: u64,
}

#[derive(Serialize)]
pub struct StyleText {
    pub css: String,
    pub mtime: u64,
}

/// A style name is a bare file name without extension: no separators, no dots at the start.
pub fn safe_name(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('.') && !name.contains(['/', '\\', ':', '\0'])
}

pub fn list_in(dir: &Path) -> Vec<StyleFile> {
    let mut out: Vec<StyleFile> = match fs::read_dir(dir) {
        Ok(rd) => rd
            .filter_map(|e| e.ok())
            .filter_map(|e| {
                let path = e.path();
                let ext_ok = path.extension().map(|x| x.eq_ignore_ascii_case("css")).unwrap_or(false);
                let name = path.file_stem()?.to_string_lossy().into_owned();
                (ext_ok && path.is_file() && safe_name(&name)).then(|| StyleFile { mtime: mtime_ms(&path), name })
            })
            .collect(),
        Err(_) => Vec::new(),
    };
    out.sort_by_key(|f| f.name.to_lowercase());
    out
}

pub fn read_in(dir: &Path, name: &str) -> Option<StyleText> {
    if !safe_name(name) {
        return None;
    }
    // The list accepts any case of `.css`; on a case-sensitive file system (Linux) `A.CSS` is not `A.css`.
    let path = [dir.join(format!("{name}.css"))]
        .into_iter()
        .chain(fs::read_dir(dir).ok()?.filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| {
            p.file_stem().is_some_and(|s| s == name) && p.extension().is_some_and(|x| x.eq_ignore_ascii_case("css"))
        }))
        .find(|p| p.is_file())?;
    let bytes = fs::read(&path).ok()?;
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF][..]).unwrap_or(&bytes);
    Some(StyleText { css: String::from_utf8_lossy(bytes).into_owned(), mtime: mtime_ms(&path) })
}

/// The styles folder, created if it is missing.
#[tauri::command]
pub fn styles_dir() -> Result<String, String> {
    let d = dir();
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn styles_list() -> Vec<StyleFile> {
    list_in(&dir())
}

#[tauri::command]
pub fn style_read(name: String) -> Option<StyleText> {
    read_in(&dir(), &name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_cannot_leave_the_folder() {
        assert!(safe_name("big-headings"));
        assert!(!safe_name("..\\x"));
        assert!(!safe_name("a/b"));
        assert!(!safe_name(".hidden"));
        assert!(!safe_name(""));
    }

    #[test]
    fn lists_only_css_files_sorted_and_reads_them() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("b.css"), "h1{}").unwrap();
        fs::write(d.path().join("A.CSS"), "\u{feff}/* base: document */").unwrap();
        fs::write(d.path().join("notes.txt"), "x").unwrap();
        let names: Vec<String> = list_in(d.path()).into_iter().map(|f| f.name).collect();
        assert_eq!(names, vec!["A", "b"]);
        assert_eq!(read_in(d.path(), "b").unwrap().css, "h1{}");
        assert_eq!(read_in(d.path(), "A").unwrap().css, "/* base: document */");
        assert!(read_in(d.path(), "missing").is_none());
        assert!(read_in(d.path(), "..\\b").is_none());
    }

    #[test]
    fn a_missing_folder_lists_nothing() {
        let d = tempfile::tempdir().unwrap();
        assert!(list_in(&d.path().join("nope")).is_empty());
    }
}
