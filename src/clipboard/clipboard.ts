// The clipboard features of S15 wired to the app (main.ts mounts it once). This file is in the startup chunk and only
// does what must happen at once: reading a paste event while it is live. The work is in the lazily loaded impl.ts.

import type { EditorView } from "@codemirror/view";
import { log } from "../core/log";
import { createEditorState } from "../editor/createEditor";
import { RenderedView } from "../render/view";
import { imageFileOf } from "./detect";
import { clipboardImpl, loadClipboardImpl } from "./lazy";
import type { ClipboardDeps, PasteData } from "./types";

export type { ClipboardDeps } from "./types";

/** Renders Markdown with the app's renderer (for Copy as rich text). */
export function renderMarkdown(markdown: string): HTMLElement {
  const state = createEditorState(markdown, "\n");
  const view = new RenderedView(() => state);
  view.renderNow();
  return view.doc;
}

export function mountClipboard(d: ClipboardDeps) {
  // Ctrl+V: the paste event is the one place the page gets the clipboard's HTML and images without a permission
  // prompt. Capture phase, so CodeMirror's own handler only runs when we leave the paste to it.
  const onPaste = (e: ClipboardEvent) => {
    const view = d.editor();
    const data = e.clipboardData;
    if (!view || !data || !(e.target instanceof Node) || !view.contentDOM.contains(e.target)) return;
    const p: PasteData = { text: data.getData("text/plain"), html: data.getData("text/html"), file: imageFileOf(data) };
    // Plain text without HTML, and not an image alone: CodeMirror's own paste, nothing to load.
    if (!p.html.trim() && !(p.file && !p.text.trim())) return;
    const c = clipboardImpl();
    // Not loaded yet: cancel now (the data is read), decide once the module is there.
    if (!c || c.applyPaste(d, view, p, false)) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!c)
      loadClipboardImpl().then(
        (m) => m.applyPaste(d, view, p, true),
        (err) => {
          log.warn(`paste: clipboard code failed to load: ${err}`);
          if (p.text) view.dispatch({ ...view.state.replaceSelection(p.text), userEvent: "input.paste" });
        },
      );
  };
  document.addEventListener("paste", onPaste, true);
  // Load it once the app is idle, so the first copy from the Rendered view is already rich.
  const timer = setTimeout(() => void loadClipboardImpl().catch(() => {}), 2500);

  const withImpl = async <T>(what: string, fallback: T, f: (c: Awaited<ReturnType<typeof loadClipboardImpl>>) => Promise<T>): Promise<T> => {
    try {
      return await f(await loadClipboardImpl());
    } catch (e) {
      log.warn(`${what}: ${e}`);
      return fallback;
    }
  };
  return {
    /** The context menu's Paste into the editor: an image or rich HTML from the shell. False leaves it to plain text. */
    pasteRich: (view: EditorView): Promise<boolean> => withImpl("paste", false, (c) => c.pasteRich(d, view)),
    /** Copy as rich text (the command). */
    copyRich: (): Promise<void> => withImpl("copy as rich text", undefined, (c) => c.copyRich(d, renderMarkdown)),
    dispose(): void {
      clearTimeout(timer);
      document.removeEventListener("paste", onPaste, true);
    },
  };
}
