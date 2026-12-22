//! Folder browsing (FR-FILE-08, S20): one level of a folder for the Files tree, the Open folder dialog, and which of the
//! paths named on the command line or dropped on the window are folders. Read only: nothing here changes the disk.

use std::fs;
use std::path::Path;

use serde::Serialize;
use tauri::State;

use crate::AppState;

#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct DirEntry {
    pub name: String,
    pub dir: bool,
}

/// The file types MdTiger opens (the same as `isMarkdownPath` in src/core/paths.ts).
fn is_markdown(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown")
}

/// Hidden by the file system: the attribute on Windows, the Finder flag on macOS. Dot names are checked by the caller.
#[cfg(windows)]
fn has_hidden_flag(entry: &fs::DirEntry) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
    entry.metadata().map(|m| m.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0).unwrap_or(false)
}

#[cfg(target_os = "macos")]
fn has_hidden_flag(entry: &fs::DirEntry) -> bool {
    use std::os::macos::fs::MetadataExt;
    const UF_HIDDEN: u32 = 0x8000;
    entry.metadata().map(|m| m.st_flags() & UF_HIDDEN != 0).unwrap_or(false)
}

#[cfg(not(any(windows, target_os = "macos")))]
fn has_hidden_flag(_entry: &fs::DirEntry) -> bool {
    false
}

/// The folders and Markdown files directly in `path`, without hidden ones, in no particular order (the front end sorts).
/// A symlink counts as what it points to; entries that cannot be read are left out.
pub fn list(path: &Path) -> Result<Vec<DirEntry>, String> {
    let mut out = Vec::new();
    for entry in fs::read_dir(path).map_err(|e| e.to_string())? {
        let Ok(entry) = entry else { continue };
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let Ok(kind) = entry.file_type() else { continue };
        let dir = if kind.is_symlink() {
            match fs::metadata(entry.path()) {
                Ok(m) => m.is_dir(),
                Err(_) => continue, // a broken link
            }
        } else {
            kind.is_dir()
        };
        if (dir || is_markdown(&name)) && !has_hidden_flag(&entry) {
            out.push(DirEntry { name, dir });
        }
    }
    Ok(out)
}

/// Off the main thread: a slow network folder must not freeze the window.
#[tauri::command(async)]
pub fn list_dir(path: String) -> Result<Vec<DirEntry>, String> {
    list(Path::new(&path))
}

/// The folder named on the command line at startup (the last one, if there are several).
#[tauri::command]
pub fn initial_folder(state: State<AppState>) -> Option<String> {
    state.initial.iter().rev().find(|p| Path::new(p).is_dir()).cloned()
}

/// Native Open folder dialog. None if cancelled.
#[tauri::command]
pub async fn pick_folder(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    app.dialog()
        .file()
        .set_parent(&window)
        .blocking_pick_folder()
        .and_then(|p| p.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
}

/// The type of the `host-event` for a path from a second launch or a drop: a folder is `folder`, anything else is `file_type`.
pub fn event_type(path: &str, file_type: &'static str) -> &'static str {
    if Path::new(path).is_dir() {
        "folder"
    } else {
        file_type
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(path: &Path) -> Vec<(String, bool)> {
        let mut v: Vec<_> = list(path).unwrap().into_iter().map(|e| (e.name, e.dir)).collect();
        v.sort();
        v
    }

    #[test]
    fn lists_folders_and_markdown_files_of_one_level() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("sub/deep")).unwrap();
        fs::create_dir(dir.path().join("folder.md")).unwrap();
        for f in ["a.md", "B.MARKDOWN", "notes.txt", "md", "sub/inner.md"] {
            fs::write(dir.path().join(f), "").unwrap();
        }
        let want = [("B.MARKDOWN", false), ("a.md", false), ("folder.md", true), ("sub", true)];
        assert_eq!(names(dir.path()), want.map(|(n, d)| (n.to_string(), d)));
    }

    #[test]
    fn leaves_out_hidden_entries() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join(".git")).unwrap();
        fs::write(dir.path().join(".hidden.md"), "").unwrap();
        fs::write(dir.path().join("flagged.md"), "").unwrap();
        fs::write(dir.path().join("seen.md"), "").unwrap();
        #[cfg(target_os = "macos")]
        std::process::Command::new("chflags").arg("hidden").arg(dir.path().join("flagged.md")).status().unwrap();
        #[cfg(windows)]
        std::process::Command::new("attrib").arg("+h").arg(dir.path().join("flagged.md")).status().unwrap();
        #[cfg(not(any(windows, target_os = "macos")))]
        fs::remove_file(dir.path().join("flagged.md")).unwrap();
        assert_eq!(names(dir.path()), [("seen.md".to_string(), false)]);
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_counts_as_its_target_and_a_broken_one_is_left_out() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("real")).unwrap();
        symlink(dir.path().join("real"), dir.path().join("link")).unwrap();
        symlink(dir.path().join("gone.md"), dir.path().join("broken.md")).unwrap();
        assert_eq!(names(dir.path()), [("link".to_string(), true), ("real".to_string(), true)]);
    }

    #[test]
    fn a_missing_folder_or_a_file_is_an_error_string() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.md"), "").unwrap();
        assert!(list(&dir.path().join("nope")).is_err());
        assert!(list(&dir.path().join("a.md")).is_err());
    }

    #[test]
    fn a_folder_gets_its_own_event_type() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.md");
        fs::write(&file, "").unwrap();
        assert_eq!(event_type(&dir.path().to_string_lossy(), "drop"), "folder");
        assert_eq!(event_type(&file.to_string_lossy(), "drop"), "drop");
        assert_eq!(event_type("/no/such/file.md", "open"), "open");
    }
}
