// The only boundary between the front end and its shell (Tauri, or a plain
// browser for development). Everything platform-specific goes through this
// interface, so the shell can be swapped without touching the editor.
//
// Later steps add methods here as they need them (watching files: S10, file
// dialog: S02, external links: S05, default app: S09).

export interface FileData {
  /** Decoded text, without the BOM. Line endings are kept as they are. */
  text: string;
  /** True if the file started with a UTF-8 BOM. */
  bom: boolean;
  /** True if the file was not valid UTF-8: invalid bytes became U+FFFD. */
  lossy: boolean;
  /** Last write time, milliseconds since epoch. */
  mtime: number;
}

export type HostEvent =
  /** Another launch (single instance) asked to open a file. */
  | { type: "open"; path: string }
  /** A file was dropped on the window (one event per file). */
  | { type: "drop"; path: string }
  /** Another launch named a folder, or one was dropped on the window (S20). */
  | { type: "folder"; path: string };

/** An entry of a folder in the Files tree (S20): a folder or a Markdown file. */
export interface DirEntry {
  name: string;
  dir: boolean;
}

/** A watched file changed or went away (S10). `mtime` is the file's modification time now (`changed` only). */
export type FileEvent = { type: "changed"; path: string; mtime: number } | { type: "removed"; path: string };

export interface PdfOptions {
  pageSize: "A4" | "Letter";
  /** All four margins in millimetres. */
  marginsMm: number;
  orientation: "portrait" | "landscape";
}

export type LogLevel = "info" | "warn" | "error";

export interface Host {
  readonly name: "tauri" | "browser";
  /** Files passed on the command line at startup. Same list on every call. */
  initialFiles(): Promise<string[]>;
  /** The folder passed on the command line at startup, or null (S20). */
  initialFolder(): Promise<string | null>;
  /** The folders and Markdown files directly in a folder, without hidden ones, in no particular order (S20). Rejects with a
   *  message string if the folder can't be read. */
  listDir(path: string): Promise<DirEntry[]>;
  /** Native Open folder dialog. Null if cancelled. */
  pickFolder(): Promise<string | null>;
  /** Watches exactly these folders for entries that appear, go away or are renamed (S20); an empty list stops it. */
  watchDirs(paths: string[]): Promise<void>;
  /** Registers a handler for changes in the watched folders; it gets the path of the folder as it was named. */
  onDirEvent(handler: (path: string) => void): void;
  /** Rejects with a message string if the file can't be read. */
  readFile(path: string): Promise<FileData>;
  /** Atomic write; returns the new modification time. */
  writeFile(path: string, text: string, bom: boolean): Promise<{ mtime: number }>;
  /** Returns null if the file no longer exists. */
  stat(path: string): Promise<{ mtime: number } | null>;
  /** Native Open dialog (Markdown filter, multi-select). Empty if cancelled. */
  pickFiles(): Promise<string[]>;
  /** Native Save As dialog. Null if cancelled. */
  pickSavePath(defaultName: string): Promise<string | null>;
  /** Native Save dialog for a PDF (S11). `dir` is where it opens (default: the user's Documents folder). Null if cancelled. */
  pickPdfPath(defaultName: string, dir: string | null): Promise<string | null>;
  /** Writes the shown page as a PDF with WebView2's PrintToPdf, using the print stylesheet (S11, FR-EXPORT-04). Rejects with a message. */
  exportPdf(path: string, options: PdfOptions): Promise<void>;
  /** Opens the print dialog for the shown page. The margins count on macOS only; elsewhere the dialog has its own. Rejects with a message. */
  print(marginsMm: number): Promise<void>;
  /** Native Save dialog for an exported diagram (S14) or HTML file (S16): a filter for `ext`; `dir` as for `pickPdfPath`. Null if cancelled. */
  pickExportPath(defaultName: string, ext: "svg" | "png" | "html", dir: string | null): Promise<string | null>;
  /** Writes bytes to a file (atomic, like `writeFile`). Rejects with a message. */
  writeBytes(path: string, bytes: Uint8Array): Promise<void>;
  /** Sets the native window title. */
  setTitle(title: string): void;
  /** True when the shell runs in test mode (MDTIGER_TEST=1). */
  testMode(): Promise<boolean>;
  /** The user (or the OS) asked to close the window. The handler resolves true
   *  to let it close, false to keep it open. Must answer promptly that it is
   *  alive; the dialog may take as long as the user needs. */
  onCloseRequest(handler: () => Promise<boolean>): void;
  /** Draft store (files in the profile folder). Keys are opaque strings. */
  draftGet(key: string): Promise<string | null>;
  draftSet(key: string, value: string): Promise<void>;
  draftRemove(key: string): Promise<void>;
  onEvent(handler: (e: HostEvent) => void): void;
  /** The stored settings object, or null if there is none (or it was unusable). */
  settingsRead(opts?: { reload?: boolean }): Promise<Record<string, unknown> | null>;
  settingsWrite(settings: Record<string, unknown>): Promise<void>;
  /** Modification time (ms) of settings.json, or null if there is no file. Polled to notice edits on disk. */
  settingsMtime(): Promise<number | null>;
  /** Watches a file (its folder, so a save by temp file + rename is seen) and reports it through `onFileEvent`. Rejects if
   *  the folder cannot be watched. Idempotent. */
  watchFile(path: string): Promise<void>;
  unwatchFile(path: string): Promise<void>;
  /** Re-creates the watchers (after resume). */
  watchRearm(): Promise<void>;
  /** Registers a handler for file events (one event per path, 200 ms after the last change). */
  onFileEvent(handler: (e: FileEvent) => void): void;
  /** The path of settings.json (the file is created if it is missing). */
  settingsPath(): Promise<string>;
  /** What the app remembers between runs (recent files, last session, last mode); null if there is nothing yet. */
  stateRead(): Promise<Record<string, unknown> | null>;
  stateWrite(state: Record<string, unknown>): Promise<void>;
  /** The text on the clipboard (WebView2 would ask the user before a page may read it). */
  clipboardText(): Promise<string>;
  /** The HTML on the clipboard, "" if there is none (S15, the context menu's Paste; Ctrl+V reads the paste event). */
  clipboardHtml(): Promise<string>;
  /** Saves the clipboard's image as `images/<stem>.<ext>` next to the document and resolves to that relative link; null
   *  when the clipboard holds no image. Windows only: elsewhere always null (Ctrl+V pastes images there). */
  clipboardSaveImage(docPath: string, stem: string): Promise<string | null>;
  /** Saves image bytes (from a paste event) as `images/<stem>.<ext>` next to the document, never overwriting a file;
   *  resolves to the relative link. Rejects with a message if the bytes are not an image or cannot be written. */
  saveImage(docPath: string, bytes: Uint8Array, stem: string): Promise<string>;
  /** True in a debug build of the shell (Shift+right-click keeps the built-in menu there, for Inspect). */
  isDebugBuild(): Promise<boolean>;
  /** The folder of the log files. */
  logDir(): Promise<string>;
  /** Whether MdTiger is the default app for .md files (FR-APP-05). */
  defaultAppStatus(): Promise<{ isDefault: boolean; currentProgId: string | null }>;
  /** Opens Windows' Default apps page. */
  openDefaultAppsSettings(): Promise<void>;
  /** Called once the first frame is painted: the shell shows its window. */
  ready(info: { msSinceNavigation: number }): void;
  log(level: LogLevel, message: string): void;
  /** A URL the page can load for a local file (images). */
  fileUrl(path: string): string;
  /** Opens a web or mail link in the default browser / mail app. */
  openUrl(url: string): Promise<void>;
  /** Opens a local file with its default application. */
  openPath(path: string): Promise<void>;
  /** Shows a file in the system file manager with the file selected (S17, S11-02). */
  revealPath(path: string): Promise<void>;
  /** Sets the native window (title bar) theme; null follows the system (FR-STYLE-01). */
  setWindowTheme(theme: "light" | "dark" | null): void;
  /** The folder of custom rendering styles (created if missing), for "Open styles folder" (FR-STYLE-04). */
  stylesDir(): Promise<string>;
  /** The custom style files (*.css) with their modification times, sorted by name. */
  stylesList(): Promise<{ name: string; mtime: number }[]>;
  /** The text of one custom style file, or null if it is gone. `name` is the file name without `.css`. */
  styleRead(name: string): Promise<{ css: string; mtime: number } | null>;
}

/** Resolves a path relative to a document, for images and .md links. */
export function resolvePath(docPath: string, rel: string): string {
  if (/^[a-zA-Z]:[\\/]/.test(rel) || rel.startsWith("\\\\") || rel.startsWith("/")) return rel;
  const sep = docPath.includes("\\") ? "\\" : "/";
  const parts = docPath.split(/[\\/]/);
  parts.pop();
  for (const seg of rel.split(/[\\/]/)) {
    if (seg === "..") parts.pop();
    else if (seg !== "." && seg !== "") parts.push(seg);
  }
  return parts.join(sep);
}
