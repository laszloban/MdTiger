// Types shared by the startup side (clipboard.ts) and the lazily loaded side (actions.ts) of S15.

import type { EditorView } from "@codemirror/view";
import type { Host } from "../host/host";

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

/** What a paste event carried, read while the event was live. */
export interface PasteData {
  text: string;
  html: string;
  file: File | null;
}

/** Renders Markdown with the app's renderer; the startup side provides it (the lazy chunk must not import the editor). */
export type RenderMarkdown = (markdown: string) => HTMLElement;
