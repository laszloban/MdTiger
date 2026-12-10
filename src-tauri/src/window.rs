//! Window position, size and maximised state (FR-APP-04).
//!
//! Saved in `window.json` next to `settings.json` when the window moves or resizes (debounced) and when
//! it closes; restored before the window is shown. A saved position that no monitor shows any more
//! (a second monitor was unplugged) is replaced by the centre of the primary monitor. About 100 lines
//! of our own code instead of `tauri-plugin-window-state`, which has no such rule and would restore
//! the window after it is shown.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

use crate::{logging, profile};

pub const MIN_WIDTH: u32 = 640;
pub const MIN_HEIGHT: u32 = 400;
/// How long after the last move or resize the state is written.
const SAVE_DELAY: Duration = Duration::from_millis(500);
/// A window counts as visible if this much of its title bar lies on a monitor.
const VISIBLE_W: i64 = 120;
const VISIBLE_H: i64 = 30;
const TITLE_BAR: i64 = 40;

/// The window's normal (not maximised) bounds in physical pixels: the outer position and the inner size.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Saved {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

fn overlap_1d(a0: i64, a1: i64, b0: i64, b1: i64) -> i64 {
    (a1.min(b1) - a0.max(b0)).max(0)
}

/// Whether enough of the window's title bar is on one monitor to grab it.
fn visible_on(saved: &Saved, m: &Rect) -> bool {
    let (x, y) = (saved.x as i64, saved.y as i64);
    let w = overlap_1d(x, x + saved.width as i64, m.x as i64, m.x as i64 + m.w as i64);
    let h = overlap_1d(y, y + TITLE_BAR, m.y as i64, m.y as i64 + m.h as i64);
    w >= VISIBLE_W.min(saved.width as i64) && h >= VISIBLE_H
}

/// Where the window goes: its saved bounds, or centred on the primary monitor if no monitor shows it.
/// Returns `(x, y, width, height)`. With no monitor information the saved bounds are used as they are.
pub fn place(saved: &Saved, monitors: &[Rect], primary: Option<Rect>) -> (i32, i32, u32, u32) {
    let (mut w, mut h) = (saved.width.max(MIN_WIDTH), saved.height.max(MIN_HEIGHT));
    if monitors.is_empty() || monitors.iter().any(|m| visible_on(saved, m)) {
        return (saved.x, saved.y, w, h);
    }
    let p = primary.or_else(|| monitors.first().copied()).unwrap_or(Rect { x: 0, y: 0, w: 1920, h: 1080 });
    w = w.min(p.w.max(MIN_WIDTH));
    h = h.min(p.h.max(MIN_HEIGHT));
    let x = p.x as i64 + (p.w as i64 - w as i64) / 2;
    let y = p.y as i64 + (p.h as i64 - h as i64) / 2;
    (x as i32, y as i32, w, h)
}

fn file() -> PathBuf {
    profile::settings_dir().join("window.json")
}

pub fn read_from(path: &Path) -> Option<Saved> {
    let text = fs::read_to_string(path).ok()?;
    match serde_json::from_str::<Saved>(&text) {
        Ok(s) => Some(s),
        Err(e) => {
            logging::warn(&format!("window state unusable ({e}), using the default size"));
            None
        }
    }
}

pub fn write_to(path: &Path, saved: &Saved) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(saved).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

// ------------------------------------------------------------------ tracking

struct Tracker {
    saved: Option<Saved>,
    changed_at: Option<Instant>,
}

static TRACKER: Mutex<Tracker> = Mutex::new(Tracker { saved: None, changed_at: None });
/// Set once the saved state is applied: the events of building the window must not overwrite it.
static ACTIVE: AtomicBool = AtomicBool::new(false);

fn monitor_rect(m: &tauri::Monitor) -> Rect {
    Rect { x: m.position().x, y: m.position().y, w: m.size().width, h: m.size().height }
}

/// Applies the saved state to the (still hidden) window.
pub fn restore(window: &WebviewWindow) {
    if let Some(saved) = read_from(&file()) {
        let monitors: Vec<Rect> = window.available_monitors().unwrap_or_default().iter().map(monitor_rect).collect();
        let primary = window.primary_monitor().ok().flatten().map(|m| monitor_rect(&m));
        let (x, y, w, h) = place(&saved, &monitors, primary);
        let _ = window.set_size(PhysicalSize::new(w, h));
        let _ = window.set_position(PhysicalPosition::new(x, y));
        if saved.maximized {
            let _ = window.maximize();
        }
        logging::info(&format!("window restored: {w}x{h} at {x},{y} maximized={}", saved.maximized));
        TRACKER.lock().unwrap().saved = Some(Saved { x, y, width: w, height: h, maximized: saved.maximized });
    }
    ACTIVE.store(true, Ordering::SeqCst);
}

/// Called for every move, resize and close of the window: remembers the bounds and schedules a save.
pub fn capture(window: &tauri::Window, now: bool) {
    if !ACTIVE.load(Ordering::SeqCst) {
        return;
    }
    if window.is_minimized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    let mut t = TRACKER.lock().unwrap();
    let mut next = t.saved.unwrap_or(Saved { x: 0, y: 0, width: 1280, height: 860, maximized });
    next.maximized = maximized;
    // The normal bounds are kept while maximised: restoring brings them back.
    if !maximized {
        if let (Ok(p), Ok(s)) = (window.outer_position(), window.inner_size()) {
            next.x = p.x;
            next.y = p.y;
            next.width = s.width;
            next.height = s.height;
        }
    }
    t.saved = Some(next);
    if now {
        t.changed_at = None;
        let _ = write_to(&file(), &next);
    } else {
        t.changed_at = Some(Instant::now());
    }
}

/// Writes pending changes once they are `SAVE_DELAY` old. Runs on its own thread for the life of the app.
pub fn start_saver() {
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_millis(250));
        let mut t = TRACKER.lock().unwrap();
        if let (Some(at), Some(saved)) = (t.changed_at, t.saved) {
            if at.elapsed() >= SAVE_DELAY {
                t.changed_at = None;
                if let Err(e) = write_to(&file(), &saved) {
                    logging::warn(&format!("window state not saved: {e}"));
                }
            }
        }
    });
}

// ------------------------------------------------------------------ test hooks

/// Test mode only: moves and resizes the main window like the user would.
#[tauri::command]
pub fn test_set_window(app: tauri::AppHandle, x: i32, y: i32, width: u32, height: u32, maximized: bool) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unmaximize();
        let _ = w.set_size(PhysicalSize::new(width, height));
        let _ = w.set_position(PhysicalPosition::new(x, y));
        if maximized {
            let _ = w.maximize();
        }
    }
}

/// Test mode only: the main window's bounds as the user sees them.
#[tauri::command]
pub fn test_get_window(app: tauri::AppHandle) -> Option<Saved> {
    let w = app.get_webview_window("main")?;
    let p = w.outer_position().ok()?;
    let s = w.inner_size().ok()?;
    Some(Saved { x: p.x, y: p.y, width: s.width, height: s.height, maximized: w.is_maximized().unwrap_or(false) })
}

#[cfg(test)]
mod tests {
    use super::*;

    const PRIMARY: Rect = Rect { x: 0, y: 0, w: 1920, h: 1080 };
    const SECOND: Rect = Rect { x: 1920, y: 0, w: 2560, h: 1440 };

    fn at(x: i32, y: i32, w: u32, h: u32) -> Saved {
        Saved { x, y, width: w, height: h, maximized: false }
    }

    #[test]
    fn a_window_on_a_monitor_stays_where_it_was() {
        assert_eq!(place(&at(100, 80, 1280, 860), &[PRIMARY], Some(PRIMARY)), (100, 80, 1280, 860));
    }

    #[test]
    fn a_window_on_a_second_monitor_stays_while_that_monitor_is_there() {
        let s = at(2200, 100, 1280, 860);
        assert_eq!(place(&s, &[PRIMARY, SECOND], Some(PRIMARY)), (2200, 100, 1280, 860));
    }

    #[test]
    fn a_window_on_an_unplugged_monitor_is_centred_on_the_primary_one() {
        let s = at(2200, 100, 1280, 860);
        assert_eq!(place(&s, &[PRIMARY], Some(PRIMARY)), (320, 110, 1280, 860));
    }

    #[test]
    fn a_window_far_off_screen_is_centred() {
        let s = at(-5000, -3000, 1000, 700);
        assert_eq!(place(&s, &[PRIMARY], Some(PRIMARY)), (460, 190, 1000, 700));
    }

    #[test]
    fn a_window_whose_title_bar_is_above_the_screen_is_centred() {
        let s = at(100, -300, 1000, 700);
        assert_eq!(place(&s, &[PRIMARY], Some(PRIMARY)), (460, 190, 1000, 700));
    }

    #[test]
    fn a_window_that_only_just_touches_a_monitor_is_not_visible() {
        let s = at(1900, 100, 1000, 700); // 20 px on the primary monitor
        assert_eq!(place(&s, &[PRIMARY], Some(PRIMARY)), (460, 190, 1000, 700));
    }

    #[test]
    fn a_window_bigger_than_the_primary_monitor_is_cut_down_when_it_is_moved() {
        let s = at(5000, 0, 3000, 2000);
        assert_eq!(place(&s, &[PRIMARY], Some(PRIMARY)), (0, 0, 1920, 1080));
    }

    #[test]
    fn tiny_sizes_are_raised_to_the_minimum() {
        assert_eq!(place(&at(100, 100, 100, 100), &[PRIMARY], Some(PRIMARY)), (100, 100, MIN_WIDTH, MIN_HEIGHT));
    }

    #[test]
    fn without_monitor_information_the_saved_bounds_are_used() {
        assert_eq!(place(&at(9000, 9000, 800, 600), &[], None), (9000, 9000, 800, 600));
    }

    #[test]
    fn the_state_file_round_trips_and_a_broken_one_is_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("window.json");
        assert_eq!(read_from(&path), None);
        let s = Saved { x: -10, y: 20, width: 900, height: 700, maximized: true };
        write_to(&path, &s).unwrap();
        assert_eq!(read_from(&path), Some(s));
        fs::write(&path, "{ nope").unwrap();
        assert_eq!(read_from(&path), None);
    }
}
