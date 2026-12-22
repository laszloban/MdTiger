import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { openPath, openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { listen } from "@tauri-apps/api/event";
import type { DirEntry, FileData, FileEvent, Host, HostEvent } from "./host";

export function createTauriHost(): Host {
  const fileHandlers = new Set<(e: FileEvent) => void>();
  let fileListening = false;
  return {
    name: "tauri",
    initialFiles: () => invoke<string[]>("initial_files"),
    initialFolder: () => invoke<string | null>("initial_folder"),
    listDir: (path) => invoke<DirEntry[]>("list_dir", { path }),
    pickFolder: () => invoke<string | null>("pick_folder"),
    watchDirs: (paths) => invoke<void>("watch_dirs", { paths }),
    onDirEvent(handler) {
      void listen<{ path: string }>("dir-event", (e) => handler(e.payload.path));
    },
    readFile: (path) => invoke<FileData>("read_file", { path }),
    writeFile: (path, text, bom) => invoke<{ mtime: number }>("write_file", { path, text, bom }),
    stat: (path) => invoke<{ mtime: number } | null>("stat_file", { path }),
    pickFiles: () => invoke<string[]>("pick_files"),
    pickSavePath: (defaultName) => invoke<string | null>("pick_save_path", { defaultName }),
    pickPdfPath: (defaultName, dir) => invoke<string | null>("pick_pdf_path", { defaultName, dir }),
    exportPdf: (path, options) => invoke<void>("export_pdf", { path, options }),
    // A WKWebView has no `window.print` of its own (src-tauri/src/pdf.rs).
    print: async (marginsMm) => (/Mac/i.test(navigator.platform) ? invoke<void>("print_page", { marginsMm }) : window.print()),
    pickExportPath: (defaultName, ext, dir) => invoke<string | null>("pick_export_path", { defaultName, ext, dir }),
    // Raw body: the bytes travel as they are, not as a JSON array of numbers. Header values are ASCII: the path is encoded.
    writeBytes: (path, bytes) => invoke<void>("write_bytes", bytes, { headers: { "x-path": encodeURIComponent(path) } }),
    setTitle(title) {
      void invoke("set_title", { title }).catch(() => {});
    },
    testMode: () => invoke<boolean>("is_test_mode"),
    onCloseRequest(handler) {
      void listen("close-requested", async () => {
        // Tell the shell the page is alive, and keep telling it while the
        // user decides: silence means a frozen page and the shell closes anyway.
        void invoke("close_ack").catch(() => {});
        const beat = setInterval(() => void invoke("close_ack").catch(() => {}), 1000);
        let allow = false;
        try {
          allow = await handler();
        } catch {
          allow = true; // a broken handler must not make the window unclosable
        } finally {
          clearInterval(beat);
        }
        await invoke("close_response", { allow }).catch(() => {});
      });
    },
    draftGet: (key) => invoke<string | null>("draft_read", { key }),
    draftSet: (key, value) => invoke<void>("draft_write", { key, value }),
    draftRemove: (key) => invoke<void>("draft_clear", { key }),
    onEvent(handler) {
      void listen<HostEvent>("host-event", (e) => handler(e.payload));
    },
    watchFile: (path) => invoke<void>("watch_file", { path }),
    unwatchFile: (path) => invoke<void>("unwatch_file", { path }),
    watchRearm: () => invoke<void>("watch_rearm"),
    onFileEvent(handler) {
      fileHandlers.add(handler);
      if (fileListening) return;
      fileListening = true;
      void listen<FileEvent>("file-event", (e) => {
        for (const h of fileHandlers) h(e.payload);
      });
    },
    settingsRead: (opts) => invoke<Record<string, unknown> | null>("settings_read", { reload: opts?.reload === true }),
    settingsMtime: () => invoke<number | null>("settings_mtime"),
    settingsPath: () => invoke<string>("settings_path"),
    stateRead: () => invoke<Record<string, unknown> | null>("state_read"),
    stateWrite: (state) => invoke<void>("state_write", { json: state }),
    clipboardText: () => invoke<string>("clipboard_text"),
    clipboardHtml: () => invoke<string>("clipboard_html"),
    clipboardSaveImage: (docPath, stem) => invoke<string | null>("clipboard_save_image", { docPath, stem }),
    // The bytes go as the raw request body (no JSON array of numbers); the names as percent-encoded headers.
    saveImage: (docPath, bytes, stem) =>
      invoke<string>("save_pasted_image", bytes, { headers: { "x-doc-path": encodeURIComponent(docPath), "x-stem": encodeURIComponent(stem) } }),
    isDebugBuild: () => invoke<boolean>("is_debug_build"),
    logDir: () => invoke<string>("log_dir"),
    defaultAppStatus: () => invoke<{ isDefault: boolean; currentProgId: string | null }>("default_app_status"),
    openDefaultAppsSettings: () => invoke<void>("open_default_apps_settings"),
    settingsWrite: (settings) => invoke<void>("settings_write", { json: settings }),
    fileUrl: (path) => convertFileSrc(path),
    openUrl: (url) => openUrl(url),
    openPath: (path) => openPath(path),
    revealPath: (path) => revealItemInDir(path),
    setWindowTheme(theme) {
      void invoke("set_window_theme", { theme }).catch(() => {});
    },
    stylesDir: () => invoke<string>("styles_dir"),
    stylesList: () => invoke<{ name: string; mtime: number }[]>("styles_list"),
    styleRead: (name) => invoke<{ css: string; mtime: number } | null>("style_read", { name }),
    ready(info) {
      void invoke("app_ready", { msSinceNavigation: info.msSinceNavigation });
    },
    log(level, message) {
      void invoke("log_msg", { level, message }).catch(() => {});
    },
  };
}
