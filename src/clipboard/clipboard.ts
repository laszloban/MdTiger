// The clipboard features of S15 wired to the app: the paste listener for Ctrl+V, the context menu's rich paste, and
// Copy as rich text. main.ts mounts it once.

import type { EditorView } from "@codemirror/view";
import { log } from "../core/log";
import { createEditorState } from "../editor/createEditor";
import type { Host } from "../host/host";
import { RenderedView } from "../render/view";
import { cleanHtml, writeRichClipboard } from "./copyRich";
import { decidePaste, imageFileOf, imageMarkdown, imageStem, inLiteralContext, insertPasted } from "./paste";

export interface ClipboardDeps {
  host: Pick<Host, "clipboardText" | "clipboardHtml" | "clipboardSaveImage" | "saveImage">;
  /** The active tab's editor while it is shown (Source or Split), else null. */
  editor(): EditorView | null;
  /** The active tab's rendered pane while it is shown (Rendered or Split), else null. */
  rendered(): HTMLElement | null;
  /** The active document's path; null while it is untitled. */
  docPath(): string | null;
  hint(text: string): void;
}

const SAVE_FIRST = "Save the document first to paste an image";

/** Clean HTML for a piece of Markdown, rendered with the normal renderer. */
export function markdownToClipboardHtml(markdown: string, docPath: string | null): string {
  const state = createEditorState(markdown, "\n");
  const view = new RenderedView(() => state);
  view.renderNow();
  return cleanHtml(view.doc, docPath);
}

export function mountClipboard(d: ClipboardDeps) {
  const insertImage = (view: EditorView, rel: string) => {
    insertPasted(view, imageMarkdown(rel));
    d.hint(`Image saved as ${rel}`);
  };

  const pasteImageFile = async (view: EditorView, file: File, path: string) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      insertImage(view, await d.host.saveImage(path, bytes, imageStem()));
    } catch (e) {
      log.warn(`paste: image not saved: ${e}`);
      d.hint("The image could not be saved");
    }
  };

  // Ctrl+V: the paste event is the one place the page gets the clipboard's HTML and images without a permission
  // prompt. Capture phase, so CodeMirror's own handler only runs when we leave the paste to it.
  const onPaste = (e: ClipboardEvent) => {
    const view = d.editor();
    const data = e.clipboardData;
    if (!view || !data || !(e.target instanceof Node) || !view.contentDOM.contains(e.target)) return;
    const file = imageFileOf(data);
    const decision = decidePaste({ text: data.getData("text/plain"), html: data.getData("text/html"), hasImage: !!file }, inLiteralContext(view.state, view.state.selection.main.from));
    if (decision.kind === "plain") return;
    e.preventDefault();
    e.stopPropagation();
    if (decision.kind === "markdown") {
      log.info(`paste: HTML as ${decision.markdown.length} characters of Markdown`);
      insertPasted(view, decision.markdown);
      return;
    }
    const path = d.docPath();
    if (!path) return d.hint(SAVE_FIRST);
    log.info(`paste: image ${file!.type}, ${file!.size} bytes`);
    void pasteImageFile(view, file!, path);
  };
  document.addEventListener("paste", onPaste, true);

  return {
    /** The context menu's Paste into the editor: an image or rich HTML from the shell. False leaves it to plain text. */
    async pasteRich(view: EditorView): Promise<boolean> {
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
          insertImage(view, rel);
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
    },

    /** Copy as rich text: the editor's selection rendered, or the rendered view's selection (its copy handler makes the HTML). */
    async copyRich(): Promise<void> {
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
        html = markdownToClipboardHtml(md, d.docPath());
      } catch (e) {
        log.warn(`copy as rich text: ${e}`);
        return d.hint("Copy as rich text failed");
      }
      view.focus();
      const ok = await writeRichClipboard(md, html);
      d.hint(ok ? "Copied as rich text" : "Copy as rich text is not available here");
    },

    dispose(): void {
      document.removeEventListener("paste", onPaste, true);
    },
  };
}
