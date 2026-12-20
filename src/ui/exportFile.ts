// Export to PDF (S11, FR-EXPORT-04) and to HTML (S16, FR-EXPORT-02): one flow for both. A Save dialog suggests the
// document's name in its folder (an untitled document: the last export folder, else Documents), the document is prepared
// as for print (`Printing.prepare`), the file is written, and a status hint with Open and Show in folder follows. Failures
// give a status hint and a log line, never a dialog. Loaded on first use (printing.ts), so it costs nothing at startup.

import type { Doc } from "../core/doc";
import { log } from "../core/log";
import { fileName } from "../core/paths";
import { exportHost, type ExportHost } from "../host/exportHost";
import { forceLightTheme, type PrintDeps } from "./printing";

export type ExportKind = "pdf" | "html";

/** The folder part of a path (Windows or POSIX separators). */
export function dirName(path: string): string {
  const i = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return i > 0 ? path.slice(0, i) : "";
}

/** `name.md` -> `name.<ext>`; an untitled document gets its title. */
export function exportNameFor(doc: { path: string | null; title: string }, ext: string): string {
  const base = doc.path ? fileName(doc.path) : doc.title;
  return base.replace(/\.(md|markdown)$/i, "") + "." + ext;
}

/** `name.md` -> `name.pdf`. */
export const pdfNameFor = (doc: { path: string | null; title: string }): string => exportNameFor(doc, "pdf");

/** Runs one export of the active document. `shell` replaces the HTML export's shell calls in unit tests. */
export async function exportFile(kind: ExportKind, d: PrintDeps, prepare: (doc: Doc) => Promise<void>, shell?: ExportHost): Promise<void> {
  const doc = d.ws.active;
  if (!doc) return;
  const html = kind === "html";
  const sh = html ? (shell ?? exportHost(d.host)) : null;
  let target: string | null = null;
  const o = d.overrides;
  const hook = html ? o?.nextHtmlPath : o?.nextPdfPath;
  if (o && hook) {
    target = hook;
    if (html) o.nextHtmlPath = null;
    else o.nextPdfPath = null;
  } else {
    try {
      const name = exportNameFor(doc, kind);
      const dir = doc.path ? dirName(doc.path) : d.state.pdfDir;
      target = sh ? await sh.pickHtmlPath(name, dir) : await d.host.pickPdfPath(name, dir);
    } catch (e) {
      log.error(`${kind} save dialog failed: ${e}`);
      d.layout.setStatus("Cannot show the Save dialog");
      return;
    }
  }
  if (!target) return;
  if (html ? !/\.html?$/i.test(target) : !/\.pdf$/i.test(target)) target += `.${kind}`;
  const name = fileName(target);
  d.layout.setStatus(`Exporting ${name}...`);
  let note = "";
  let restore = () => {};
  try {
    await prepare(doc);
    if (sh) {
      const { buildHtml, imageNote } = await import("./htmlExport");
      const built = await buildHtml(doc, d.settings, sh);
      await sh.writeHtml(target, built.html);
      note = imageNote(built.images);
    } else {
      restore = forceLightTheme();
      await d.host.exportPdf(target, {
        pageSize: d.settings.get("pdf.pageSize"),
        marginsMm: d.settings.get("pdf.margins"),
        orientation: d.settings.get("pdf.orientation"),
      });
      restore();
    }
  } catch (e) {
    restore();
    const reason = e instanceof Error ? e.message : String(e);
    log.warn(`${kind} export failed: ${target}: ${reason}`);
    d.layout.setStatus(`Cannot export ${name}: ${reason}`);
    return;
  }
  const dir = dirName(target);
  if (dir) d.state.setPdfDir(dir);
  log.info(`exported ${target}${note ? ` (${note})` : ""}`);
  const msg = `Exported to ${name}${note ? ` (${note})` : ""}`;
  d.layout.setStatus(msg);
  const path = target;
  d.layout.notify(msg, [
    { label: "Open", run: () => void d.openPath(path).catch((e) => log.warn(`cannot open ${path}: ${e}`)) },
    ...(dir ? [{ label: "Show in folder", run: () => void d.openPath(dir).catch((e) => log.warn(`cannot open ${dir}: ${e}`)) }] : []),
  ]);
}
