// Section folding (FR-NAV-09). A heading's section runs to the next heading of
// the same or a higher level (or the end of the document). CodeMirror's fold
// state is the single truth: the source editor shows it with a gutter and a `…`
// placeholder, and the rendered view reads the same ranges (view.ts), so a
// section folded in one view is folded in the other, and the ranges follow
// edits by themselves.
//
// No `foldKeymap`: its Ctrl+Shift+[ and Ctrl+Alt+[ don't work on a Hungarian
// layout. The commands have no default shortcuts (S09 lets users bind them).

import { codeFolding, foldEffect, foldedRanges, foldGutter, foldService, syntaxTree, unfoldEffect } from "@codemirror/language";
import { StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, scrollPastEnd } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

const HEADING = /^(?:ATX|Setext)Heading([1-6])$/;

/** A foldable section: `from` to `to` is the range that gets hidden (after the heading, before the next one). */
export interface Section {
  /** Start of the heading. */
  start: number;
  level: number;
  /** The folded range: from the end of the heading to the end of the section's last line. */
  from: number;
  to: number;
}

function headingLevel(n: SyntaxNode): number {
  const m = HEADING.exec(n.name);
  return m ? +m[1] : 0;
}

/** The section of a top-level heading node, or null if it is empty (nothing to fold). */
function sectionOfNode(state: EditorState, n: SyntaxNode): Section | null {
  const level = headingLevel(n);
  if (!level || n.parent?.name !== "Document") return null;
  let end = state.doc.length;
  for (let s = n.nextSibling; s; s = s.nextSibling) {
    const l = headingLevel(s);
    if (l && l <= level) {
      end = s.from;
      break;
    }
  }
  // Leave out the blank lines in front of the next heading: they stay visible.
  let to = end;
  while (to > n.to && /\s/.test(state.doc.sliceString(to - 1, to))) to--;
  return to > n.to ? { start: n.from, level, from: n.to, to } : null;
}

/** All foldable sections of the document, in order. */
export function sectionsOf(state: EditorState): Section[] {
  const out: Section[] = [];
  for (let n = syntaxTree(state).topNode.firstChild; n; n = n.nextSibling) {
    const s = sectionOfNode(state, n);
    if (s) out.push(s);
  }
  return out;
}

/** The section whose heading starts on this line (what the fold gutter asks for). */
function sectionOnLine(state: EditorState, lineStart: number, lineEnd: number): Section | null {
  let n: SyntaxNode | null = syntaxTree(state).resolveInner(lineEnd, -1);
  while (n && !headingLevel(n)) n = n.parent;
  if (!n || state.doc.lineAt(n.from).from !== lineStart) return null;
  return sectionOfNode(state, n);
}

// ------------------------------------------------------------- flash (jump highlight)

const flashEffect = StateEffect.define<number | null>();
const flashLine = Decoration.line({ class: "cm-flash-line" });
const flashField = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(flashEffect)) continue;
      value = e.value === null ? Decoration.none : Decoration.set([flashLine.range(tr.state.doc.lineAt(Math.min(e.value, tr.state.doc.length)).from)]);
    }
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const FLASH_MS = 1500;
const flashTimers = new WeakMap<EditorView, ReturnType<typeof setTimeout>>();

/** Briefly highlights the line holding `pos` (the outline's jump, FR-NAV-04). */
export function flashPosition(view: EditorView, pos: number): void {
  view.dispatch({ effects: flashEffect.of(pos) });
  const old = flashTimers.get(view);
  if (old) clearTimeout(old);
  flashTimers.set(
    view,
    setTimeout(() => {
      try {
        view.dispatch({ effects: flashEffect.of(null) });
      } catch {
        /* the view is gone */
      }
    }, FLASH_MS),
  );
}

// ------------------------------------------------------------------ the extension

export function foldingExtensions(): Extension {
  const fold = foldService.of((state, lineStart, lineEnd) => {
    const s = sectionOnLine(state, lineStart, lineEnd);
    return s ? { from: s.from, to: s.to } : null;
  });
  return [
    fold,
    codeFolding({ placeholderText: "..." }),
    // The marker is an empty span drawn by CSS (a chevron shape): no glyph the font could lack.
    foldGutter({
      markerDOM(open) {
        const el = document.createElement("span");
        el.className = open ? "fold-chev fold-open" : "fold-chev fold-closed";
        el.title = open ? "Fold" : "Unfold";
        return el;
      },
    }),
    // Room under the last line, so a jump to the last headings can put them at the top.
    scrollPastEnd(),
    flashField,
  ];
}

// ------------------------------------------------------------------ commands

/** The folded ranges of a state as `[from, to]` pairs. */
export function foldedList(state: EditorState): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  foldedRanges(state).between(0, state.doc.length, (from, to) => void out.push({ from, to }));
  return out;
}

export function isFolded(state: EditorState, s: Section): boolean {
  return foldedList(state).some((r) => r.from === s.from);
}

/** The innermost section that contains `pos` (its heading line included). */
export function sectionAt(state: EditorState, pos: number): Section | null {
  let best: Section | null = null;
  for (const s of sectionsOf(state)) {
    if (s.start > pos) break;
    if (pos <= s.to) best = s;
  }
  return best;
}

/** Folds the section holding `pos`. Returns false if there is none or it is folded already. */
export function foldSectionAt(view: EditorView, pos: number): boolean {
  const s = sectionAt(view.state, pos);
  if (!s || isFolded(view.state, s)) return false;
  view.dispatch({ effects: foldEffect.of({ from: s.from, to: s.to }) });
  return true;
}

/** Unfolds the folded section at `pos`: the outermost one that holds it (that is the one hiding it). */
export function unfoldSectionAt(view: EditorView, pos: number): boolean {
  const folded = foldedList(view.state);
  const hit = sectionsOf(view.state).filter((s) => s.start <= pos && pos <= s.to && folded.some((r) => r.from === s.from));
  if (!hit.length) return false;
  const s = hit[0]; // sections are ordered by start: the first one is the outermost
  view.dispatch({ effects: unfoldEffect.of({ from: s.from, to: s.to }) });
  return true;
}

/** Folds or unfolds the section of the heading that starts at `start` (the chevron next to a rendered heading). */
export function toggleSectionOfHeading(view: EditorView, start: number): boolean {
  const s = sectionsOf(view.state).find((x) => x.start === start);
  if (!s) return false;
  const effect = isFolded(view.state, s) ? unfoldEffect : foldEffect;
  view.dispatch({ effects: effect.of({ from: s.from, to: s.to }) });
  return true;
}

export function foldAllSections(view: EditorView): boolean {
  const folded = foldedList(view.state);
  const effects = sectionsOf(view.state)
    .filter((s) => !folded.some((r) => r.from === s.from))
    .map((s) => foldEffect.of({ from: s.from, to: s.to }) as StateEffect<unknown>);
  if (!effects.length) return false;
  view.dispatch({ effects });
  return true;
}

export function unfoldAllSections(view: EditorView): boolean {
  const folded = foldedList(view.state);
  if (!folded.length) return false;
  view.dispatch({ effects: folded.map((r) => unfoldEffect.of(r) as StateEffect<unknown>) });
  return true;
}

/** Unfolds every fold that hides `pos` (before a jump into it). Returns true if something opened. */
export function revealPosition(view: EditorView, pos: number): boolean {
  const hiding = foldedList(view.state).filter((r) => r.from < pos && pos <= r.to);
  if (!hiding.length) return false;
  view.dispatch({ effects: hiding.map((r) => unfoldEffect.of(r) as StateEffect<unknown>) });
  return true;
}

/** True if a transaction of this update changed folds. */
export function foldsChanged(update: { transactions: readonly { effects: readonly StateEffect<unknown>[] }[] }): boolean {
  return update.transactions.some((tr) => tr.effects.some((e) => e.is(foldEffect) || e.is(unfoldEffect)));
}
