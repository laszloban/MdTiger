// The clipboard actions of S15 (lazily loaded, see lazy.ts): finishing a paste, the context menu's rich paste and
// Copy as rich text.

import type { EditorView } from "@codemirror/view";
import { log } from "../core/log";
import { cleanHtml, writeRichClipboard } from "./copyRich";
import { decidePaste, imageMarkdown, imageStem, inLiteralContext, insertPasted, insertPlain } from "./paste";
import type { ClipboardDeps, PasteData, RenderMarkdown } from "./types";

const SAVE_FIRST = "Save the document first to paste an image";

function insertImage(d: ClipboardDeps, view: EditorView, rel: string): void {
  insertPasted(view, imageMarkdown(rel));
  d.hint(`Image saved as ${rel}`);
}

async function pasteImageFile(d: ClipboardDeps, view: EditorView, file: File, path: string): Promise<void> {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    insertImage(d, view, await d.host.saveImage(path, bytes, imageStem()));
  } catch (e) {
    log.warn(`paste: image not saved: ${e}`);
    d.hint("The image could not be saved");
  }
}

/** Handles a paste. `cancelled`: the event was cancelled already, so plain text is ours to insert; otherwise false
 *  leaves the paste to CodeMirror. True when handled. */
export function applyPaste(d: ClipboardDeps, view: EditorView, p: PasteData, cancelled: boolean): boolean {
  const decision = decidePaste({ text: p.text, html: p.html, hasImage: !!p.file }, inLiteralContext(view.state, view.state.selection.main.from));
  if (decision.kind === "plain") {
    if (!cancelled) return false;
    if (p.text) insertPlain(view, p.text);
    return true;
  }
  if (decision.kind === "markdown") {
    log.info(`paste: HTML as ${decision.markdown.length} characters of Markdown`);
    insertPasted(view, decision.markdown);
    return true;
  }
  const path = d.docPath();
  if (!path) {
    d.hint(SAVE_FIRST);
    return true;
  }
  log.info(`paste: image ${p.file!.type}, ${p.file!.size} bytes`);
  void pasteImageFile(d, view, p.file!, path);
  return true;
}

/** The context menu's Paste into the editor: an image or rich HTML from the shell. False leaves it to plain text. */
export async function pasteRich(d: ClipboardDeps, view: EditorView): Promise<boolean> {
  let text = "";
  try {
    text = await d.host.clipboardText();
  } catch {
    return false;
  }
  if (!text.trim()) {
    try {
      const rel = await d.host.clipboardSaveImage(d.docPath() ?? "", imageStem());
      if (!rel) return false;
      insertImage(d, view, rel);
    } catch (e) {
      log.warn(`paste: image not saved: ${e}`);
      d.hint(/no folder/.test(String(e)) ? SAVE_FIRST : "The image could not be saved");
    }
    return true;
  }
  if (inLiteralContext(view.state, view.state.selection.main.from)) return false;
  let html = "";
  try {
    html = await d.host.clipboardHtml();
  } catch (e) {
    log.info(`paste: no HTML from the shell (${e})`);
    return false;
  }
  const decision = decidePaste({ text, html, hasImage: false }, false);
  if (decision.kind !== "markdown") return false;
  log.info(`paste (menu): HTML as ${decision.markdown.length} characters of Markdown`);
  view.focus();
  insertPasted(view, decision.markdown);
  return true;
}

/** Clean HTML for a piece of Markdown, rendered with the app's renderer. */
export const markdownToClipboardHtml = (render: RenderMarkdown, markdown: string, docPath: string | null): string => cleanHtml(render(markdown), docPath);

/** Copy as rich text: the editor's selection rendered, or the rendered view's selection (its copy handler makes the HTML). */
export async function copyRich(d: ClipboardDeps, render: RenderMarkdown): Promise<void> {
  const view = d.editor();
  const r = d.rendered();
  const sel = getSelection();
  const renderedSel = !!r && !!sel && !sel.isCollapsed && sel.rangeCount > 0 && r.contains(sel.getRangeAt(0).commonAncestorContainer);
  if (renderedSel && !view?.hasFocus) {
    document.execCommand("copy");
    return;
  }
  if (!view || view.state.selection.main.empty) return d.hint("Select text to copy it as rich text");
  const md = view.state.selection.ranges
    .filter((x) => !x.empty)
    .map((x) => view.state.sliceDoc(x.from, x.to))
    .join("\n");
  let html: string;
  try {
    html = markdownToClipboardHtml(render, md, d.docPath());
  } catch (e) {
    log.warn(`copy as rich text: ${e}`);
    return d.hint("Copy as rich text failed");
  }
  view.focus();
  const ok = await writeRichClipboard(md, html);
  d.hint(ok ? "Copied as rich text" : "Copy as rich text is not available here");
}
