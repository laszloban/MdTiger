//! Small Windows integrations the front end asks for: whether MdTiger is the default Markdown app, the
//! Default apps page, and the paths of the settings file and the log folder (FR-APP-05, FR-APP-02, About).

use serde::Serialize;

use crate::{logging, profile};

/// The ProgId the S12 installer registers for `.md` and `.markdown`. One constant: S12 uses the same value.
pub const PROG_ID: &str = "MdTiger.md";

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DefaultAppStatus {
    pub is_default: bool,
    /// The ProgId Windows has chosen for `.md` (None: nothing chosen, or not Windows).
    pub current_prog_id: Option<String>,
}

/// The ProgId from the output of `reg query ... /v ProgId`: the last word of the `ProgId` line.
pub fn parse_prog_id(output: &str) -> Option<String> {
    let line = output.lines().find(|l| l.trim_start().starts_with("ProgId"))?;
    line.split_whitespace().last().filter(|v| *v != "REG_SZ" && *v != "ProgId").map(str::to_owned)
}

/// Whether a ProgId is MdTiger's (the registered one, or any ProgId that names MdTiger, such as a per-user one).
pub fn is_mdtiger_prog_id(prog_id: &str) -> bool {
    prog_id.eq_ignore_ascii_case(PROG_ID) || prog_id.to_ascii_lowercase().contains("mdtiger")
}

#[cfg(windows)]
fn user_choice(ext: &str) -> Option<String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let key = format!(r"HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\{ext}\UserChoice");
    let out = std::process::Command::new("reg").args(["query", &key, "/v", "ProgId"]).creation_flags(CREATE_NO_WINDOW).output().ok()?;
    parse_prog_id(&String::from_utf8_lossy(&out.stdout))
}

#[cfg(not(windows))]
fn user_choice(_ext: &str) -> Option<String> {
    None
}

/// In test mode `MDTIGER_TEST_DEFAULT_APP=0|1` decides, so the banner can be tested on any machine.
fn forced() -> Option<bool> {
    if std::env::var("MDTIGER_TEST").map(|v| v == "1").unwrap_or(false) {
        match std::env::var("MDTIGER_TEST_DEFAULT_APP").as_deref() {
            Ok("1") => return Some(true),
            Ok("0") => return Some(false),
            _ => {}
        }
    }
    None
}

#[tauri::command]
pub fn default_app_status() -> DefaultAppStatus {
    if let Some(is_default) = forced() {
        return DefaultAppStatus { is_default, current_prog_id: None };
    }
    if !cfg!(windows) {
        return DefaultAppStatus { is_default: true, current_prog_id: None };
    }
    // `.md` decides; `.markdown` is checked too, so a half-registered state still asks.
    let md = user_choice(".md");
    let markdown = user_choice(".markdown");
    let is_default = md.as_deref().is_some_and(is_mdtiger_prog_id) && markdown.as_deref().map_or(true, is_mdtiger_prog_id);
    DefaultAppStatus { is_default, current_prog_id: md }
}

/// Windows does not let an app make itself the default: open the Settings app on its Default apps page, for MdTiger
/// if the installer registered it (S12). `explorer.exe <uri>` would open an Explorer window instead, so the URI goes
/// through `cmd /c start`, which hands it to the protocol handler (the Settings app).
#[tauri::command]
pub fn open_default_apps_settings() -> Result<(), String> {
    if std::env::var("MDTIGER_TEST").map(|v| v == "1").unwrap_or(false) {
        logging::info("test mode: the Default apps page is not opened");
        return Ok(());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        // Settings ignores a registeredAppUser it does not know and shows the general page.
        return std::process::Command::new("cmd")
            .args(["/c", "start", "", "ms-settings:defaultapps?registeredAppUser=MdTiger"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string());
    }
    #[allow(unreachable_code)]
    Ok(())
}

/// The path of `settings.json`; the file is created (empty object) if it does not exist yet, so an editor can open it.
#[tauri::command]
pub fn settings_path() -> Result<String, String> {
    let dir = profile::settings_dir();
    let path = dir.join("settings.json");
    if !path.exists() {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        std::fs::write(&path, "{}\n").map_err(|e| e.to_string())?;
    }
    Ok(path.to_string_lossy().into_owned())
}

/// Modification time of `settings.json` in ms since the epoch (None: no file). The front end polls this.
#[tauri::command]
pub fn settings_mtime() -> Option<f64> {
    let t = std::fs::metadata(profile::settings_dir().join("settings.json")).ok()?.modified().ok()?;
    Some(t.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs_f64() * 1000.0)
}

/// The text on the clipboard ("" if there is none or it is not text). WebView2 asks the user for permission before a page
/// may read the clipboard (and the call hangs until answered), so the menu's Paste reads it here, directly.
#[tauri::command]
pub fn clipboard_text() -> String {
    #[cfg(windows)]
    {
        use clipboard_win::{formats, get_clipboard};
        match get_clipboard::<String, _>(formats::Unicode) {
            Ok(text) => return text,
            Err(e) => logging::info(&format!("clipboard: no text to paste ({e})")),
        }
    }
    // macOS and Linux (X11 and Wayland).
    #[cfg(not(windows))]
    {
        match arboard::Clipboard::new().and_then(|mut c| c.get_text()) {
            Ok(text) => return text,
            Err(e) => logging::info(&format!("clipboard: no text to paste ({e})")),
        }
    }
    #[allow(unreachable_code)]
    String::new()
}

/// Whether this is a debug build of the shell.
#[tauri::command]
pub fn is_debug_build() -> bool {
    cfg!(debug_assertions)
}

/// The folder of the log files (created if missing).
#[tauri::command]
pub fn log_dir() -> Result<String, String> {
    let dir = profile::log_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prog_id_is_read_from_reg_output() {
        let out = "\r\nHKEY_CURRENT_USER\\Software\\...\\.md\\UserChoice\r\n    ProgId    REG_SZ    MdTiger.md\r\n\r\n";
        assert_eq!(parse_prog_id(out), Some("MdTiger.md".to_string()));
        assert_eq!(parse_prog_id("ERROR: The system was unable to find the specified registry key or value."), None);
        assert_eq!(parse_prog_id("    Hash    REG_SZ    abc"), None);
    }

    #[test]
    fn mdtiger_prog_ids_are_recognised() {
        assert!(is_mdtiger_prog_id("MdTiger.md"));
        assert!(is_mdtiger_prog_id("mdtiger.md"));
        assert!(is_mdtiger_prog_id("Applications\\mdtiger.exe"));
        assert!(!is_mdtiger_prog_id("VSCode.md"));
        assert!(!is_mdtiger_prog_id("txtfile"));
    }
}
