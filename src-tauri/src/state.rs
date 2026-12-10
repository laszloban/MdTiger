//! `state.json`: what the app remembers between runs that is not a setting: the recent files, the tabs of
//! the last session and the last used view mode (FR-FILE-07, FR-APP-04). Kept apart from `settings.json`
//! so that file stays what the user wrote. The front end owns the content; this only stores it safely.

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::{logging, profile};

const FILE_NAME: &str = "state.json";

fn file_in(dir: &Path) -> PathBuf {
    dir.join(FILE_NAME)
}

/// The stored state, or `None` if there is none or it is unusable (then it is ignored, never repaired).
pub fn read_from(dir: &Path) -> Option<Value> {
    let bytes = fs::read(file_in(dir)).ok()?;
    match serde_json::from_slice::<Value>(&bytes) {
        Ok(v) if v.is_object() => Some(v),
        _ => {
            logging::warn("state.json is unusable, starting with an empty state");
            None
        }
    }
}

pub fn write_to(dir: &Path, value: &Value) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = file_in(dir);
    let tmp = dir.join(format!("{FILE_NAME}.tmp"));
    let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

#[tauri::command]
pub fn state_read() -> Option<Value> {
    read_from(&profile::settings_dir())
}

#[tauri::command]
pub fn state_write(json: Value) -> Result<(), String> {
    write_to(&profile::settings_dir(), &json)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn round_trip_and_garbage() {
        let dir = tempfile::tempdir().unwrap();
        assert!(read_from(dir.path()).is_none());
        let v = json!({ "recent": ["C:\\a.md"], "lastMode": "split" });
        write_to(dir.path(), &v).unwrap();
        assert_eq!(read_from(dir.path()), Some(v));
        fs::write(dir.path().join("state.json"), "[1]").unwrap();
        assert!(read_from(dir.path()).is_none());
    }
}
