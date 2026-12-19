//! Where MdTiger keeps its data.
//!
//! Normally settings live in `%APPDATA%\MdTiger\` and logs plus WebView data in
//! `%LOCALAPPDATA%\MdTiger\`. If `MDTIGER_PROFILE_DIR` is set, everything goes
//! under that single folder instead (the end-to-end tests rely on this to stay
//! away from the user's real profile). A `portable.flag` file next to the exe does the same with a
//! `data\` folder next to the exe (the portable zip, S12).

use std::env;
use std::path::PathBuf;

pub const PROFILE_ENV: &str = "MDTIGER_PROFILE_DIR";

fn override_dir() -> Option<PathBuf> {
    env::var_os(PROFILE_ENV).filter(|v| !v.is_empty()).map(PathBuf::from)
}

/// Portable mode: a file named `portable.flag` next to the exe moves everything into `data\` next to it.
pub const PORTABLE_FLAG: &str = "portable.flag";

fn portable_dir() -> Option<PathBuf> {
    let dir = env::current_exe().ok()?.parent()?.to_path_buf();
    dir.join(PORTABLE_FLAG).is_file().then(|| dir.join("data"))
}

/// The single folder holding everything, when one is forced: the test override first, then portable mode.
fn forced_dir() -> Option<PathBuf> {
    override_dir().or_else(portable_dir)
}

fn base(var: &str, fallback: &str) -> PathBuf {
    if let Some(v) = env::var_os(var).filter(|v| !v.is_empty()) {
        return PathBuf::from(v);
    }
    // Non-Windows fallback (development only).
    if let Some(home) = env::var_os("HOME").filter(|v| !v.is_empty()) {
        return PathBuf::from(home).join(fallback);
    }
    env::temp_dir()
}

/// Folder holding `settings.json`.
pub fn settings_dir() -> PathBuf {
    forced_dir().unwrap_or_else(|| base("APPDATA", ".config").join("MdTiger"))
}

/// Folder holding the logs (`logs\`) and the WebView2 user data (`webview\`).
pub fn local_dir() -> PathBuf {
    forced_dir().unwrap_or_else(|| base("LOCALAPPDATA", ".local/share").join("MdTiger"))
}

pub fn log_dir() -> PathBuf {
    local_dir().join("logs")
}

pub fn webview_dir() -> PathBuf {
    local_dir().join("webview")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portable_flag_name_is_the_documented_one() {
        // README, the portable README.txt and tools/package.ps1 all say `portable.flag`.
        assert_eq!(PORTABLE_FLAG, "portable.flag");
        assert!(include_str!("../../tools/package.ps1").contains("portable.flag"));
    }
}
