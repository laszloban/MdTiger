// One Doc per tab: path, encoding flags, the text at last save, and the
// CodeMirror view that owns the live text, undo history and scroll position.
// The editor's document is the single source of truth (plan §3).

import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { RenderedView } from "../render/view";
import { TaskMemory } from "../render/tasks";
import { fileName } from "./paths";

/** How a tab shows its document (FR-EDIT-05). Live (S18, FR-EDIT-04) is the source editor drawn rendered in place. */
export type Mode = "rendered" | "source" | "split" | "live";

/** Every mode, in the order of the mode switch. */
export const MODES: readonly Mode[] = ["rendered", "source", "split", "live"];

/** Whether a value read from a file is a mode. */
export function isMode(v: unknown): v is Mode {
  return typeof v === "string" && (MODES as readonly string[]).includes(v);
}

/** Whether the rendered pane is shown in this mode (Rendered and Split). */
export function showsRendered(mode: Mode | null | undefined): boolean {
  return mode === "rendered" || mode === "split";
}

/** Whether the source editor is shown in this mode (Source, Split and Live). */
export function showsEditor(mode: Mode | null | undefined): boolean {
  return !!mode && mode !== "rendered";
}

export type LineSeparator = "\n" | "\r\n";

/** The file's own line separator: the first line break decides. LF if there is none. */
export function detectLineSeparator(text: string): LineSeparator {
  const i = text.indexOf("\n");
  return i > 0 && text[i - 1] === "\r" ? "\r\n" : "\n";
}

export interface DocFold {
  outline: Set<string>;
}

/** A button on a banner (the changed-on-disk and deleted-on-disk banners carry their own). */
export interface BannerAction {
  id: string;
  label: string;
  run(): void;
}

export interface BannerState {
  kind: "restored" | "stale" | "changed" | "deleted";
  text: string;
  actions?: BannerAction[];
  /** `changed`: the file's modification time when the change was noticed. */
  diskMtime?: number;
}

export interface DocInit {
  path: string | null;
  bom: boolean;
  lineSeparator: LineSeparator;
  savedDoc: Text;
  mtime: number;
  lossy: boolean;
  untitledNo: number;
}

export class Doc {
  path: string | null;
  bom: boolean;
  lineSeparator: LineSeparator;
  /** The editor's document at the last save or read. */
  savedDoc: Text;
  /** The file's modification time at the last read or save. */
  mtime: number;
  /** The file had invalid UTF-8: saving replaces those bytes for good. */
  lossy: boolean;
  readonly untitledNo: number;
  /** Set by the workspace right after creation. */
  view!: EditorView;
  scrollTop = 0;
  /** Source offset at the top of the view when the tab was left (S04). */
  topPos = 0;
  banner: BannerState | null = null;
  draftTimer: ReturnType<typeof setTimeout> | null = null;
  /** The tab's view mode (per tab, FR-FILE-06). */
  mode: Mode = "rendered";
  /** The rendered pane; created with the editor, kept while the tab is open. */
  rendered!: RenderedView;
  /** Which case ticked task boxes had before they were unticked (until the next save). */
  readonly tasks = new TaskMemory();
  /** The rendered pane's interactive side (code blocks, images, links); set by the app. */
  rich: import("../render/rich").RichContent | null = null;
  /** The outline's fold state: keys of the folded nodes (S06). The document's own section folds live in the editor state. */
  readonly fold: DocFold = { outline: new Set<string>() };

  constructor(
    readonly id: string,
    init: DocInit,
  ) {
    this.path = init.path;
    this.bom = init.bom;
    this.lineSeparator = init.lineSeparator;
    this.savedDoc = init.savedDoc;
    this.mtime = init.mtime;
    this.lossy = init.lossy;
    this.untitledNo = init.untitledNo;
  }

  /** The file was deleted or moved away while the tab is open: the text stays, the tab counts as unsaved until it is saved again (S10). */
  missing = false;

  /** The text differs from what was last read or saved. */
  get edited(): boolean {
    return !this.view.state.doc.eq(this.savedDoc);
  }

  get isDirty(): boolean {
    return this.missing || this.edited;
  }

  /** The text as it goes to disk: lines joined with the file's own separator. */
  get text(): string {
    return this.view.state.sliceDoc();
  }

  get title(): string {
    return this.path ? fileName(this.path) : this.untitledNo > 1 ? `Untitled ${this.untitledNo}` : "Untitled";
  }
}
