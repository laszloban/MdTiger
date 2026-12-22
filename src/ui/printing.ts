// Print and PDF export (S11, FR-EXPORT-01, FR-EXPORT-04). Both print the rendered document of the shown tab through the
// print stylesheet (src/styles/print.css), from any mode. The export flows themselves (PDF and, since S16, HTML) are in
// exportFile.ts, loaded on first use. `prepare` makes sure everything lazy is in the page first:
// the rest of a big document, all code highlighting, all diagrams, all images.

import type { Doc } from "../core/doc";
import { log } from "../core/log";
import type { SettingsStore } from "../core/settings";
import type { AppStateStore } from "../core/state";
import type { Workspace } from "../core/workspace";
import type { Host } from "../host/host";
import type { Layout } from "./layout";
import { PRINT_DONE_EVENT } from "./theme";

export interface PrintDeps {
  ws: Workspace;
  settings: Pick<SettingsStore, "get">;
  state: Pick<AppStateStore, "pdfDir" | "setPdfDir">;
  host: Pick<Host, "pickPdfPath" | "exportPdf" | "print" | "name" | "writeFile" | "fileUrl" | "pickExportPath">;
  layout: Pick<Layout, "setStatus" | "notify">;
  /** Whether the app is in the dark theme (diagrams get a light copy for print). */
  isDark(): boolean;
  /** Opens a file or folder with the OS (a recorder in test mode). */
  openPath(path: string): Promise<void>;
  /** Shows a file in the file manager, selected (a recorder in test mode; S17, S11-02). */
  revealPath(path: string): Promise<void>;
  /** Test hook: the path the save dialog would have returned. */
  overrides?: { nextPdfPath: string | null; nextHtmlPath?: string | null };
}

export interface Printing {
  /** Prints the rendered document of the shown tab (Ctrl+P). */
  print(): Promise<void>;
  /** Saves it as a PDF, without the print dialog. */
  exportPdf(): Promise<void>;
  /** Saves it as one self-contained HTML file (S16; htmlExport.ts, loaded on first use). */
  exportHtml(): Promise<void>;
  /** Puts everything lazy of the document into the page (tests call it too). */
  prepare(doc: Doc): Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Waits for `n` frames, at most half a second: a covered window gets no frames on macOS, and must still print. */
const frames = (n: number) =>
  Promise.race([new Promise<void>((r) => (function tick(i: number) { i <= 0 ? r() : requestAnimationFrame(() => tick(i - 1)); })(n)), sleep(500)]);

/** The folder part of a path (Windows or POSIX separators). */
export function dirName(path: string): string {
  const i = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return i > 0 ? path.slice(0, i) : "";
}

/** Puts the light colours on the page for as long as the printout is made, whatever the theme (FR-EXPORT-01, -04): the
 *  document is printed with the light token set itself, so nothing depends on how the print engine evaluates `@media print`.
 *  Returns the function that puts the theme back; it is safe to call more than once. */
export function forceLightTheme(root: HTMLElement = document.documentElement): () => void {
  // `data-printing` holds the theme controller back while the print engine reports a light colour scheme (#13).
  root.dataset.printing = "";
  const printed = () => {
    delete root.dataset.printing;
    root.ownerDocument.defaultView?.dispatchEvent(new Event(PRINT_DONE_EVENT));
  };
  const before = root.dataset.theme;
  if (before === "light") {
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      printed();
    };
  }
  root.dataset.theme = "light";
  // Printing changes what `prefers-color-scheme` reports (paper is light), which makes the theme code apply a fixed Dark
  // again: whoever sets the attribute while the printout is made is put back at once, before the next layout.
  const guard =
    typeof MutationObserver === "function"
      ? new MutationObserver(() => {
          if (root.dataset.theme !== "light") root.dataset.theme = "light";
        })
      : null;
  guard?.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  let done = false;
  return () => {
    if (done) return;
    done = true;
    guard?.disconnect();
    if (root.dataset.theme === "light" && before !== undefined) root.dataset.theme = before;
    printed();
  };
}

export function mountPrinting(d: PrintDeps): Printing {
  async function prepare(doc: Doc): Promise<void> {
    const v = doc.rendered;
    // Render what the editor has now, even if the pane is not shown (Source mode); the parse may need a moment.
    for (let i = 0; i < 100 && !v.renderNow(); i++) await sleep(50);
    v.ensureComplete();
    await doc.rich?.prepareForPrint(d.isDark());
    await frames(2); // layout settles
  }

  async function print(): Promise<void> {
    const doc = d.ws.active;
    if (!doc) return;
    try {
      await prepare(doc);
      // The print preview lays the page out again whenever its settings change: the light colours stay until the
      // dialog is closed (`afterprint`), or until the reader touches the window again.
      const restore = forceLightTheme();
      const end = () => {
        window.removeEventListener("afterprint", end);
        document.removeEventListener("pointerdown", end, true);
        document.removeEventListener("keydown", end, true);
        restore();
      };
      window.addEventListener("afterprint", end);
      try {
        await d.host.print(d.settings.get("pdf.margins"));
      } catch (e) {
        end();
        throw e;
      }
      // `print()` may return before the dialog is closed: arm the touch fallback a little later.
      setTimeout(() => {
        document.addEventListener("pointerdown", end, true);
        document.addEventListener("keydown", end, true);
      }, 1500);
    } catch (e) {
      log.warn(`print failed: ${e instanceof Error ? e.message : String(e)}`);
      d.layout.setStatus("Cannot print this document");
    }
  }

  // Export to PDF and HTML share one flow (Save dialog, status, notification), loaded on first use (exportFile.ts, S16).
  const exportTo = (kind: "pdf" | "html") => import("./exportFile").then((m) => m.exportFile(kind, d, prepare));
  return { print, exportPdf: () => exportTo("pdf"), exportHtml: () => exportTo("html"), prepare };
}
