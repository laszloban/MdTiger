// The one place where the editor's extensions are assembled.

import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { bracketMatching, HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, keymap, lineNumbers, rectangularSelection } from "@codemirror/view";
import { classHighlighter, tags as t } from "@lezer/highlight";
import type { LineSeparator } from "../core/doc";
import { fenceLanguageSupport } from "./fenceLanguages";
import { findExtension } from "./find";
import { foldingExtensions } from "./folding";
import { listShiftTab, listTab } from "./lists";
import type { LiveDeps } from "./livePreview";
import { markdownSupport } from "./markdownSupport";

export interface EditorOptions {
  /** `editor.lineNumbers` */
  lineNumbers: boolean;
}

/** Spell checking (S17): filled by spelling.ts, which loads only when it is switched on. */
export const spellSlot = new Compartment();

/** Line numbers can be switched on and off in a live editor (the settings panel does). */
const lineNumberSlot = new Compartment();

export function setLineNumbers(view: EditorView, on: boolean): void {
  view.dispatch({ effects: lineNumberSlot.reconfigure(on ? lineNumbers() : []) });
}

export const DEFAULT_EDITOR_OPTIONS: EditorOptions = { lineNumbers: false };

/** Live preview (S18): the decorations of the Live mode. Empty in every other mode; filled by `setLivePreview`. */
const liveSlot = new Compartment();
let liveModule: Promise<typeof import("./livePreview")> | null = null;
/** What each editor should show, so that a slow first load does not switch on an editor that left Live meanwhile. */
const liveWanted = new WeakMap<EditorView, boolean>();

/** The live-preview module, if it was loaded (for the theme hook). */
export function loadedLiveModule(): Promise<typeof import("./livePreview")> | null {
  return liveModule;
}

/** Whether an editor shows live preview now. */
export function isLivePreview(view: EditorView): boolean {
  const cur = liveSlot.get(view.state);
  return !!cur && !(Array.isArray(cur) && cur.length === 0);
}

/** Switches live preview on or off in an editor. Idempotent (a replaced editor state starts without it, so callers re-apply
 *  it after any change). The module loads with the first editor that goes live (NFR-01). */
export async function setLivePreview(view: EditorView, on: boolean, deps: () => LiveDeps): Promise<void> {
  liveWanted.set(view, on);
  if (!on) {
    if (isLivePreview(view)) view.dispatch({ effects: liveSlot.reconfigure([]) });
    return;
  }
  if (isLivePreview(view)) return;
  liveModule ??= import("./livePreview");
  const m = await liveModule;
  if (!liveWanted.get(view) || isLivePreview(view)) return;
  view.dispatch({ effects: liveSlot.reconfigure(m.livePreview(deps())) });
}

/** A key name with its modifiers sorted and lower-cased ("Shift-Mod-k" and "Mod-Shift-K" are the same key). */
export function normalizeKeyName(k: string): string {
  const parts = k.split("-");
  const last = parts.pop() || "-";
  return [...parts.map((p) => p.toLowerCase()).sort(), last.toLowerCase()].join("-");
}

/** CodeMirror's default keys minus the ones the formatting shortcuts own: Ctrl+I (select parent
 *  syntax), Ctrl+Enter (insert blank line), Ctrl+Shift+K (delete line), and Alt+Left / Alt+Right (move by
 *  syntax node; they are Back and Forward, FR-LINK-03). */
const FORMATTING_KEYS = new Set(["mod-i", "mod-enter", "mod-shift-k", "alt-arrowleft", "alt-arrowright"].map(normalizeKeyName));
export const editorKeymap = defaultKeymap.filter((b) => ![b.key, b.win].some((k) => k && FORMATTING_KEYS.has(normalizeKeyName(k))));

/** Heading levels get their own class so the source can size them (subtly). */
const headingLevels = HighlightStyle.define([
  { tag: t.heading1, class: "tok-h1" },
  { tag: t.heading2, class: "tok-h2" },
  { tag: t.heading3, class: "tok-h3" },
  { tag: t.heading4, class: "tok-h4" },
  { tag: t.heading5, class: "tok-h5" },
  { tag: t.heading6, class: "tok-h6" },
]);

/** A state whose lines are split on `lineSeparator` only. A lone CR or LF
 *  inside a file with the other separator stays in the line, so such a file
 *  round-trips byte for byte. `extra` carries per-document extensions such as
 *  the update listener. */
export function createEditorState(
  text: string,
  lineSeparator: LineSeparator,
  extra: Extension[] = [],
  options: EditorOptions = DEFAULT_EDITOR_OPTIONS,
): EditorState {
  return EditorState.create({
    doc: text,
    extensions: [
      EditorState.lineSeparator.of(lineSeparator),
      EditorState.allowMultipleSelections.of(true),
      history(),
      // Tab never moves focus out of the editor; the Markdown keymap (Enter,
      // Backspace) comes with markdownSupport() at high precedence.
      keymap.of([
        { key: "Tab", run: listTab, shift: listShiftTab },
        ...editorKeymap,
        ...historyKeymap,
      ]),
      markdownSupport(),
      syntaxHighlighting(classHighlighter),
      syntaxHighlighting(headingLevels),
      EditorView.lineWrapping,
      EditorView.clickAddsSelectionRange.of((e) => e.altKey && !e.shiftKey),
      drawSelection(),
      rectangularSelection({ eventFilter: (e) => e.altKey && e.shiftKey }),
      highlightActiveLine(),
      bracketMatching(),
      findExtension(),
      foldingExtensions(),
      fenceLanguageSupport(),
      lineNumberSlot.of(options.lineNumbers ? lineNumbers() : []),
      liveSlot.of([]),
      spellSlot.of([]),
      ...extra,
    ],
  });
}

export function createEditorView(state: EditorState): EditorView {
  return new EditorView({ state });
}
