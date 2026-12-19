//! The theme at startup and the native title bar (FR-STYLE-01).
//!
//! The window is created hidden and shown after the first frame, but its own
//! background (what WebView2 paints before the page does, and while resizing)
//! and the title bar must already match the chosen theme, so the setting is
//! read here, before the window exists. For "system" the Windows
//! `AppsUseLightTheme` registry value decides (macOS: `AppleInterfaceStyle`;
//! Linux: the GNOME `color-scheme` setting or the GTK theme's name).

use tauri::Theme;

use crate::{profile, settings};

/// `"light"` / `"dark"` select a theme; anything else (also a missing value) follows the system.
pub fn parse(value: Option<&str>) -> Option<Theme> {
    match value {
        Some("light") => Some(Theme::Light),
        Some("dark") => Some(Theme::Dark),
        _ => None,
    }
}

/// The `theme` key of settings.json: `Some(theme)` when fixed, `None` for "system" or no setting.
pub fn stored_theme() -> Option<Theme> {
    let v = settings::read_from(&profile::settings_dir())?;
    parse(v.get("theme").and_then(|t| t.as_str()))
}

/// Dark or light after applying the system preference to a "system" (None) setting.
pub fn is_dark(setting: Option<Theme>, system_dark: bool) -> bool {
    match setting {
        Some(Theme::Dark) => true,
        Some(_) => false,
        None => system_dark,
    }
}

/// The page background of the theme as RGBA: `--bg` in src/styles/tokens.css.
pub fn background(dark: bool) -> (u8, u8, u8, u8) {
    if dark {
        (0x1b, 0x1d, 0x21, 255)
    } else {
        (0xff, 0xff, 0xff, 255)
    }
}

/// Windows "apps" colour mode. False (light) when it cannot be read.
#[cfg(windows)]
pub fn system_is_dark() -> bool {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let out = std::process::Command::new("reg")
        .args(["query", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "/v", "AppsUseLightTheme"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    match out {
        Ok(o) => parse_reg_light_theme(&String::from_utf8_lossy(&o.stdout)) == Some(false),
        Err(_) => false,
    }
}

/// macOS: `AppleInterfaceStyle` is "Dark" in dark mode (also while Auto is dark) and missing in light mode.
#[cfg(target_os = "macos")]
pub fn system_is_dark() -> bool {
    use objc2_foundation::{ns_string, NSUserDefaults};
    let style = NSUserDefaults::standardUserDefaults().stringForKey(ns_string!("AppleInterfaceStyle"));
    style.is_some_and(|s| s.to_string().eq_ignore_ascii_case("dark"))
}

/// Linux: the desktop's colour scheme (GNOME 42+ and others that follow `org.gnome.desktop.interface`), else a GTK theme
/// whose name says dark. False (light) when neither can be read.
#[cfg(all(unix, not(target_os = "macos")))]
pub fn system_is_dark() -> bool {
    let get = |key: &str| {
        std::process::Command::new("gsettings")
            .args(["get", "org.gnome.desktop.interface", key])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
    };
    parse_gsettings_dark(get("color-scheme").as_deref(), || get("gtk-theme"))
}

/// `color-scheme` decides when it says dark or light; "default" (or no value) falls back to the GTK theme's name.
pub fn parse_gsettings_dark(color_scheme: Option<&str>, gtk_theme: impl FnOnce() -> Option<String>) -> bool {
    match color_scheme.map(|s| s.trim().trim_matches('\'')) {
        Some("prefer-dark") => true,
        Some("prefer-light") => false,
        _ => gtk_theme().is_some_and(|t| t.to_ascii_lowercase().contains("dark")),
    }
}

/// `Some(true)` when the `reg query` output says AppsUseLightTheme is 1, `Some(false)` for 0.
pub fn parse_reg_light_theme(output: &str) -> Option<bool> {
    let line = output.lines().find(|l| l.contains("AppsUseLightTheme"))?;
    let value = line.split_whitespace().last()?;
    match value {
        "0x1" => Some(true),
        "0x0" => Some(false),
        _ => None,
    }
}

/// The front end changed the theme setting: null follows the system.
#[tauri::command]
pub fn set_window_theme(window: tauri::WebviewWindow, theme: Option<String>) {
    let _ = window.set_theme(parse(theme.as_deref()));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn setting_maps_to_a_theme_and_everything_else_follows_the_system() {
        assert_eq!(parse(Some("light")), Some(Theme::Light));
        assert_eq!(parse(Some("dark")), Some(Theme::Dark));
        assert_eq!(parse(Some("system")), None);
        assert_eq!(parse(Some("blue")), None);
        assert_eq!(parse(None), None);
    }

    #[test]
    fn dark_follows_the_setting_then_the_system() {
        assert!(is_dark(Some(Theme::Dark), false));
        assert!(!is_dark(Some(Theme::Light), true));
        assert!(is_dark(None, true));
        assert!(!is_dark(None, false));
    }

    #[test]
    fn gsettings_output_is_read() {
        let none = || None;
        assert!(parse_gsettings_dark(Some("'prefer-dark'\n"), none));
        assert!(!parse_gsettings_dark(Some("'prefer-light'\n"), || Some("'Adwaita-dark'".into())));
        assert!(parse_gsettings_dark(Some("'default'\n"), || Some("'Yaru-dark'\n".into())));
        assert!(!parse_gsettings_dark(Some("'default'\n"), || Some("'Adwaita'\n".into())));
        assert!(!parse_gsettings_dark(None, none));
    }

    #[test]
    fn registry_output_is_read() {
        let dark = "\nHKEY_CURRENT_USER\\...\\Personalize\n    AppsUseLightTheme    REG_DWORD    0x0\n\n";
        let light = "    AppsUseLightTheme    REG_DWORD    0x1\n";
        assert_eq!(parse_reg_light_theme(dark), Some(false));
        assert_eq!(parse_reg_light_theme(light), Some(true));
        assert_eq!(parse_reg_light_theme("ERROR: not found"), None);
    }

    #[test]
    fn backgrounds_differ() {
        assert_ne!(background(true), background(false));
    }
}
