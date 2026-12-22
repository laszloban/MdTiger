// MdTiger: thin Tauri 2 shell around the TypeScript front end.
// Everything here implements the front end's Host interface (src/host/host.ts).

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod clipboard;
mod drafts;
mod export;
mod files;
mod folders;
mod logging;
mod pdf;
mod profile;
mod recovery;
mod settings;
mod state;
mod styles;
mod system;
mod theme;
mod watcher;
mod window;

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

/// If the front end never reports "ready", the window is shown anyway after this.
const SHOW_FALLBACK: Duration = Duration::from_secs(2);

pub struct AppState {
    started: Instant,
    /// Paths from the command line, resolved. Same list on every call.
    pub initial: Vec<String>,
    shown: AtomicBool,
    /// A window close is waiting for the front end (it may be showing a dialog).
    close_pending: AtomicBool,
    /// The front end has acknowledged the close request (it is alive).
    close_acked: AtomicBool,
    /// `host-event`s wait here while the page is not ready (S10-05).
    host_queue: Mutex<HostQueue>,
}

/// Events for the page (second launch, file drop) and whether the page can take them. A page that is still
/// loading, or reloading after a renderer failure, has no listener yet: an event emitted then is lost.
#[derive(Default)]
pub struct HostQueue {
    ready: bool,
    pending: Vec<serde_json::Value>,
}

impl HostQueue {
    /// The event to send right now (page ready), or None when it was kept for later.
    fn offer(&mut self, payload: serde_json::Value) -> Option<serde_json::Value> {
        if self.ready {
            Some(payload)
        } else {
            self.pending.push(payload);
            None
        }
    }

    fn loading(&mut self) {
        self.ready = false;
    }

    /// The page reports ready: the events kept so far, in order.
    fn become_ready(&mut self) -> Vec<serde_json::Value> {
        self.ready = true;
        std::mem::take(&mut self.pending)
    }
}

/// Sends a `host-event` to the page now if it is ready, otherwise when it reports ready.
pub fn emit_host_event(app: &AppHandle, payload: serde_json::Value) {
    let now = {
        let state = app.state::<AppState>();
        let mut q = state.host_queue.lock().unwrap_or_else(|e| e.into_inner());
        q.offer(payload)
    };
    match now {
        Some(payload) => {
            let _ = app.emit("host-event", payload);
        }
        None => logging::info("page not ready: host event queued"),
    }
}

/// The page is loading again (renderer failure): events wait until it reports ready.
pub fn page_loading(app: &AppHandle) {
    app.state::<AppState>().host_queue.lock().unwrap_or_else(|e| e.into_inner()).loading();
}

fn page_ready(app: &AppHandle) {
    let pending = {
        let state = app.state::<AppState>();
        let mut q = state.host_queue.lock().unwrap_or_else(|e| e.into_inner());
        q.become_ready()
    };
    for payload in pending {
        logging::info("page ready: queued host event delivered");
        let _ = app.emit("host-event", payload);
    }
}

/// If the front end doesn't acknowledge a close request within this time, the
/// page is considered dead and the window closes anyway (drafts keep the text).
const CLOSE_ACK_TIMEOUT: Duration = Duration::from_secs(3);

/// Shows the main window once (idempotent).
fn show_main(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.shown.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// The user opened something from outside: the window comes up, also when it is minimised.
fn bring_to_front(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// macOS hands over files and folders (double-click, Open With, a drop on the Dock icon) in an open-documents event, not on the
/// command line. On a cold start it comes before the page is ready: the events wait in the queue, and the page takes
/// them after the last session is restored, so the opened file ends up as the active tab
/// and an opened folder replaces the remembered one.
#[cfg(target_os = "macos")]
fn on_opened(app: &AppHandle, urls: &[tauri::Url]) {
    for path in files::paths_from_urls(urls) {
        logging::info(&format!("open event: {path}"));
        emit_host_event(app, json!({ "type": folders::event_type(&path, "open"), "path": path }));
    }
    // A window that is still loading stays hidden until its first frame.
    if app.state::<AppState>().shown.load(Ordering::SeqCst) {
        bring_to_front(app);
    }
}

/// The front end calls this once the first frame is painted: logs the timings
/// and shows the window (it is created hidden to avoid a white flash).
#[tauri::command]
fn app_ready(app: AppHandle, state: State<AppState>, ms_since_navigation: f64) {
    let process_ms = state.started.elapsed().as_secs_f64() * 1000.0;
    logging::info(&format!("ready ProcessMs={process_ms:.0} FrontMs={ms_since_navigation:.0}"));
    show_main(&app);
    page_ready(&app);
}

#[tauri::command]
fn log_msg(level: String, message: String) {
    logging::log(&level, &message);
}

#[tauri::command]
fn set_title(window: tauri::WebviewWindow, title: String) {
    let _ = window.set_title(&title);
}

#[tauri::command]
fn is_test_mode() -> bool {
    std::env::var("MDTIGER_TEST").map(|v| v == "1").unwrap_or(false)
}

/// The front end is alive and handling the close request (sent once a second).
#[tauri::command]
fn close_ack(state: State<AppState>) {
    state.close_acked.store(true, Ordering::SeqCst);
}

/// The front end's answer: close the window, or keep it open.
#[tauri::command]
fn close_response(window: tauri::WebviewWindow, state: State<AppState>, allow: bool) {
    state.close_pending.store(false, Ordering::SeqCst);
    if allow {
        logging::info("window close confirmed by the front end");
        let _ = window.destroy();
    } else {
        logging::info("window close cancelled by the user");
    }
}

fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    use tauri::{DragDropEvent, WindowEvent};
    match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => window::capture(window, false),
        WindowEvent::CloseRequested { api, .. } => {
            window::capture(window, true);
            let app = window.app_handle();
            let state = app.state::<AppState>();
            // Before the front end is up there is nothing to ask.
            if !state.shown.load(Ordering::SeqCst) {
                return;
            }
            api.prevent_close();
            if state.close_pending.swap(true, Ordering::SeqCst) {
                logging::info("close requested again while the front end is still deciding");
                return; // already asking
            }
            logging::info("close requested, asking the front end");
            state.close_acked.store(false, Ordering::SeqCst);
            let _ = app.emit("close-requested", ());
            let window = window.clone();
            // The page may show a dialog for as long as the user needs, but it
            // must keep saying it is alive (close_ack, once a second). Three
            // silent seconds mean a dead or frozen page: close anyway.
            std::thread::spawn(move || loop {
                std::thread::sleep(CLOSE_ACK_TIMEOUT);
                let state = window.app_handle().state::<AppState>();
                if !state.close_pending.load(Ordering::SeqCst) {
                    return;
                }
                if !state.close_acked.swap(false, Ordering::SeqCst) {
                    logging::warn("front end did not answer the close request in 3 s, closing anyway");
                    let _ = window.destroy();
                    return;
                }
            });
        }
        WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => {
            for p in paths {
                let path = p.to_string_lossy().into_owned();
                logging::info(&format!("drop event: {path}"));
                emit_host_event(window.app_handle(), json!({ "type": folders::event_type(&path, "drop"), "path": path }));
            }
        }
        _ => {}
    }
}

/// Only registered when MDTIGER_TEST=1: lets the tests check the panic hook.
#[tauri::command]
fn test_panic() {
    std::thread::spawn(|| panic!("e2e-test-panic"));
}

fn main() {
    let started = Instant::now();
    logging::init(profile::log_dir());

    // NFR-11: a panic is logged, never shown.
    std::panic::set_hook(Box::new(|info| logging::error(&format!("panic: {info}"))));

    let cwd = std::env::current_dir().unwrap_or_default();
    let args: Vec<String> = std::env::args().collect();
    let initial = files::files_from_args(&args, &cwd);
    logging::info(&format!("start version={} files={}", env!("CARGO_PKG_VERSION"), initial.len()));

    let builder = tauri::Builder::default()
        // Must be first: a second launch hands its files to this instance.
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let paths = files::files_from_args(&argv, Path::new(&cwd));
            logging::info(&format!("second instance forwarded {} path(s)", paths.len()));
            for path in paths {
                logging::info(&format!("open event: {path}"));
                emit_host_event(app, json!({ "type": folders::event_type(&path, "open"), "path": path }));
            }
            bring_to_front(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .on_window_event(on_window_event)
        .manage(AppState { started, initial, shown: AtomicBool::new(false), close_pending: AtomicBool::new(false), close_acked: AtomicBool::new(false), host_queue: Mutex::new(HostQueue::default()) })
        .setup(|app| {
            // Created in code (not in tauri.conf.json) so the WebView data
            // folder can be set. Hidden until the front end reports "ready".
            let mut window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("MdTiger")
                .inner_size(1280.0, 860.0)
                .min_inner_size(640.0, 400.0)
                .visible(false);
            // The theme before the page exists: title bar, and the colour WebView2 paints first (FR-STYLE-01).
            let stored = theme::stored_theme();
            let dark = theme::is_dark(stored, stored.is_none() && theme::system_is_dark());
            let (r, g, b, a) = theme::background(dark);
            window = window.theme(stored).background_color(tauri::window::Color(r, g, b, a));
            #[cfg(windows)]
            {
                window = window.data_directory(profile::webview_dir());
            }
            if let Some(icon) = app.default_window_icon() {
                window = window.icon(icon.clone())?;
            }
            let window = window.build()?;
            // Position, size and maximised state come back before the window is shown (FR-APP-04).
            window::restore(&window);
            window::start_saver();
            recovery::install(&window);

            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(SHOW_FALLBACK);
                if !handle.state::<AppState>().shown.load(Ordering::SeqCst) {
                    logging::warn("front end not ready after 2 s, showing the window anyway");
                    show_main(&handle);
                }
            });
            Ok(())
        });

    let test_mode = std::env::var("MDTIGER_TEST").map(|v| v == "1").unwrap_or(false);
    let builder = if test_mode {
        logging::info("test mode: test_panic command registered");
        builder.invoke_handler(tauri::generate_handler![
            files::initial_files,
            files::read_file,
            files::write_file,
            files::stat_file,
            drafts::draft_write,
            drafts::draft_read,
            drafts::draft_clear,
            files::pick_files,
            files::pick_save_path,
            folders::list_dir,
            folders::initial_folder,
            folders::pick_folder,
            pdf::pick_pdf_path,
            pdf::export_pdf,
            pdf::print_page,
            export::pick_export_path,
            export::write_bytes,
            export::image_data_url,
            set_title,
            is_test_mode,
            close_ack,
            close_response,
            settings::settings_read,
            settings::settings_write,
            state::state_read,
            state::state_write,
            system::default_app_status,
            system::open_default_apps_settings,
            system::settings_path,
            system::settings_mtime,
            system::log_dir,
            system::is_debug_build,
            system::clipboard_text,
            clipboard::clipboard_html,
            clipboard::clipboard_save_image,
            clipboard::save_pasted_image,
            log_msg,
            app_ready,
            theme::set_window_theme,
            styles::styles_dir,
            styles::styles_list,
            styles::style_read,
            watcher::watch_file,
            watcher::unwatch_file,
            watcher::watch_dirs,
            watcher::watch_rearm,
            window::test_set_window,
            window::test_get_window,
            watcher::test_pause_watcher,
            test_panic
        ])
    } else {
        builder.invoke_handler(tauri::generate_handler![
            files::initial_files,
            files::read_file,
            files::write_file,
            files::stat_file,
            drafts::draft_write,
            drafts::draft_read,
            drafts::draft_clear,
            files::pick_files,
            files::pick_save_path,
            folders::list_dir,
            folders::initial_folder,
            folders::pick_folder,
            pdf::pick_pdf_path,
            pdf::export_pdf,
            pdf::print_page,
            export::pick_export_path,
            export::write_bytes,
            export::image_data_url,
            set_title,
            is_test_mode,
            close_ack,
            close_response,
            settings::settings_read,
            settings::settings_write,
            state::state_read,
            state::state_write,
            system::default_app_status,
            system::open_default_apps_settings,
            system::settings_path,
            system::settings_mtime,
            system::log_dir,
            system::is_debug_build,
            system::clipboard_text,
            clipboard::clipboard_html,
            clipboard::clipboard_save_image,
            clipboard::save_pasted_image,
            log_msg,
            app_ready,
            theme::set_window_theme,
            styles::styles_dir,
            styles::styles_list,
            styles::style_read,
            watcher::watch_file,
            watcher::unwatch_file,
            watcher::watch_dirs,
            watcher::watch_rearm
        ])
    };

    match builder.build(tauri::generate_context!()) {
        Ok(app) => app.run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &_event {
                on_opened(_app, urls);
            }
        }),
        Err(e) => logging::error(&format!("tauri run failed: {e}")),
    }
}

#[cfg(test)]
mod host_queue_tests {
    use super::HostQueue;
    use serde_json::json;

    #[test]
    fn events_wait_until_the_page_is_ready_and_keep_their_order() {
        let mut q = HostQueue::default();
        assert!(q.offer(json!({ "path": "a" })).is_none(), "nothing is delivered before the first ready");
        assert!(q.offer(json!({ "path": "b" })).is_none());
        let kept = q.become_ready();
        assert_eq!(kept, vec![json!({ "path": "a" }), json!({ "path": "b" })]);
        assert_eq!(q.offer(json!({ "path": "c" })), Some(json!({ "path": "c" })), "a ready page gets events at once");
        assert!(q.become_ready().is_empty(), "delivered events are not delivered twice");
    }

    #[test]
    fn a_reloading_page_queues_again() {
        let mut q = HostQueue::default();
        q.become_ready();
        q.loading(); // renderer failure: the page is reloading
        assert!(q.offer(json!(1)).is_none());
        assert_eq!(q.become_ready(), vec![json!(1)]);
    }
}

#[cfg(test)]
mod capability_tests {
    /// Opening a link needs both the command and a URL scope: `allow-open-url` alone refuses every
    /// address ("Not allowed to open url"). The end-to-end tests replace the opener, so guard it here.
    #[test]
    fn links_may_open_web_addresses() {
        let caps: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).expect("valid JSON");
        let perms: Vec<String> = caps["permissions"]
            .as_array()
            .expect("permissions array")
            .iter()
            .filter_map(|p| p.as_str().map(str::to_owned))
            .collect();
        assert!(perms.iter().any(|p| p == "opener:allow-open-url"));
        assert!(perms.iter().any(|p| p == "opener:allow-default-urls"));
        // "Show in folder" selects the file (S17, S11-02).
        assert!(perms.iter().any(|p| p == "opener:allow-reveal-item-in-dir"));
    }

    /// The installer registers the ProgId the app compares against (system::PROG_ID) for both extensions.
    #[test]
    fn installer_registers_the_progid_constant() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).expect("valid JSON");
        let assoc = &conf["bundle"]["fileAssociations"][0];
        assert_eq!(assoc["name"], crate::system::PROG_ID);
        let exts: Vec<&str> = assoc["ext"].as_array().expect("ext list").iter().filter_map(|e| e.as_str()).collect();
        assert_eq!(exts, ["md", "markdown"]);
        let hooks = include_str!("../installer-hooks.nsh");
        assert!(hooks.contains(&format!("\"{}\"", crate::system::PROG_ID)), "the installer hooks use the same ProgId");
    }

    /// tauri.macos.conf.json replaces the whole association list, so it repeats the Markdown entry. It adds folders, for
    /// Open With and drops on the Dock icon; as an alternate handler, so that Finder stays the app that opens folders.
    #[test]
    fn macos_adds_folders_as_an_alternate_handler() {
        let base: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).expect("valid JSON");
        let mac: serde_json::Value = serde_json::from_str(include_str!("../tauri.macos.conf.json")).expect("valid JSON");
        let assoc = mac["bundle"]["fileAssociations"].as_array().expect("association list");
        assert_eq!(assoc.len(), 2);
        assert_eq!(assoc[0], base["bundle"]["fileAssociations"][0], "the Markdown entry is the same in both files");
        assert_eq!(assoc[1]["contentTypes"], serde_json::json!(["public.folder"]));
        assert_eq!(assoc[1]["rank"], "Alternate");
    }

    /// The test-mode and the normal handler lists must hold the same commands (the test one only adds `test_*`): a command
    /// missing from the normal list works in every end-to-end test and fails in the real app ("Command ... not found").
    #[test]
    fn handler_lists_match() {
        let src = include_str!("main.rs");
        let list = |after: &str| -> Vec<String> {
            let start = src.find(after).expect("handler list") + after.len();
            let body = &src[start..src[start..].find("])").map(|i| start + i).expect("end of list")];
            body.split(',').map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()).collect()
        };
        let test_list = list("if test_mode {\n        logging::info(\"test mode: test_panic command registered\");\n        builder.invoke_handler(tauri::generate_handler![");
        let normal = list("} else {\n        builder.invoke_handler(tauri::generate_handler![");
        let is_test_only = |c: &&String| c.contains("test_");
        let missing: Vec<_> = test_list.iter().filter(|c| !is_test_only(c) && !normal.contains(c)).collect();
        assert!(missing.is_empty(), "missing from the normal handler list: {missing:?}");
        let extra: Vec<_> = normal.iter().filter(|c| !test_list.contains(c)).collect();
        assert!(extra.is_empty(), "only in the normal handler list: {extra:?}");
    }
}
