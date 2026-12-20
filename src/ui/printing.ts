// Print and PDF export (S11, FR-EXPORT-01, FR-EXPORT-04). Both print the rendered document of the shown tab through the
// print stylesheet (src/styles/print.css), from any mode. `prepare` makes sure everything lazy is in the page first:
// the rest of a big document, all code highlighting, all diagrams, all images.

import type { Doc } from "../core/doc";
import { log } from "../core/log";
import { fileName } from "../core/paths";
import type { SettingsStore } from "../core/settings";
import type { AppStateStore } from "../core/state";
import type { Workspace } from "../core/workspace";
import type { Host } from "../host/host";
import type { Layout } from "./layout";

export interface PrintDeps {
  ws: Workspace;
  settings: Pick<SettingsStore, "get">;
  state: Pick<AppStateStore, "pdfDir" | "setPdfDir">;
  host: Pick<Host, "pickPdfPath" | "exportPdf">;
  layout: Pick<Layout, "setStatus" | "notify">;
  /** Whether the app is in the dark theme (diagrams get a light copy for print). */
  isDark(): boolean;
  /** Opens a file or folder with the OS (a recorder in test mode). */
  openPath(path: string): Promise<void>;
  /** Shows a file in the file manager, selected (a recorder in test mode; S17, S11-02). */
  revealPath(path: string): Promise<void>;
  /** Test hook: the path the save dialog would have returned. */
  overrides?: { nextPdfPath: string | null };
}

export interface Printing {
  /** Prints the rendered document of the shown tab (Ctrl+P). */
  print(): Promise<void>;
  /** Saves it as a PDF, without the print dialog. */
  exportPdf(): Promise<void>;
  /** Puts everything lazy of the document into the page (tests call it too). */
  prepare(doc: Doc): Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const frames = (n: number) => new Promise<void>((r) => (function tick(i: number) { i <= 0 ? r() : requestAnimationFrame(() => tick(i - 1)); })(n));

/** The folder part of a path (Windows or POSIX separators). */
export function dirName(path: string): string {
  const i = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return i > 0 ? path.slice(0, i) : "";
}

/** `name.md` -> `name.pdf`; an untitled document gets its title. */
export function pdfNameFor(doc: { path: string | null; title: string }): string {
  const base = doc.path ? fileName(doc.path) : doc.title;
  return base.replace(/\.(md|markdown)$/i, "") + ".pdf";
}

/** Puts the light colours on the page for as long as the printout is made, whatever the theme (FR-EXPORT-01, -04): the
 *  document is printed with the light token set itself, so nothing depends on how the print engine evaluates `@media print`.
 *  Returns the function that puts the theme back; it is safe to call more than once. */
export function forceLightTheme(root: HTMLElement = document.documentElement): () => void {
  const before = root.dataset.theme;
  if (before === "light") return () => {};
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
        window.print();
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

  async function exportPdf(): Promise<void> {
    const doc = d.ws.active;
    if (!doc) return;
    let target: string | null;
    const o = d.overrides;
    if (o?.nextPdfPath) {
      target = o.nextPdfPath;
      o.nextPdfPath = null;
    } else {
      try {
        // A saved document offers its own folder; an untitled one the folder of the last export (else Documents).
        target = await d.host.pickPdfPath(pdfNameFor(doc), doc.path ? dirName(doc.path) : d.state.pdfDir);
      } catch (e) {
        log.error(`pdf save dialog failed: ${e}`);
        d.layout.setStatus("Cannot show the Save dialog");
        return;
      }
    }
    if (!target) return;
    if (!/\.pdf$/i.test(target)) target += ".pdf";
    const name = fileName(target);
    d.layout.setStatus(`Exporting ${name}...`);
    let restore = () => {};
    try {
      await prepare(doc);
      restore = forceLightTheme();
      await d.host.exportPdf(target, {
        pageSize: d.settings.get("pdf.pageSize"),
        marginsMm: d.settings.get("pdf.margins"),
        orientation: d.settings.get("pdf.orientation"),
      });
      restore();
    } catch (e) {
      restore();
      const reason = e instanceof Error ? e.message : String(e);
      log.warn(`pdf export failed: ${target}: ${reason}`);
      d.layout.setStatus(`Cannot export ${name}: ${reason}`);
      return;
    }
    const dir = dirName(target);
    if (dir) d.state.setPdfDir(dir);
    log.info(`exported ${target}`);
    d.layout.setStatus(`Exported to ${name}`);
    const path = target;
    d.layout.notify(`Exported to ${name}`, [
      { label: "Open", run: () => void d.openPath(path).catch((e) => log.warn(`cannot open ${path}: ${e}`)) },
      ...(dir ? [{ label: "Show in folder", run: () => void d.revealPath(path).catch((e) => log.warn(`cannot show ${path} in its folder: ${e}`)) }] : []),
    ]);
  }

  return { print, exportPdf, prepare };
}
