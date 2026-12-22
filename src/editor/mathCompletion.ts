// Autocomplete for TeX math (S13, FR-MD-08). A completion source next to the fence-language one
// (fenceLanguages.ts): it answers only inside math (`InlineMath`, `BlockMath` or a ```math block, from the
// syntax tree, or after an unclosed `$` on the cursor's line while the formula is being typed) and only
// when `\` and letters stand before the cursor. Ctrl+Space opens it anywhere inside math.
//
// Each option shows the command, its description and a rendered preview (typeset on demand). Commands
// with arguments are snippets whose fields Tab and Shift+Tab move between. The last row opens the math
// help, filtered to what was typed.

import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";

// The command list and its ranking are data (about 25 kB): loaded the first time the list opens, so the
// startup bundle does not grow (NFR-01).
type ListModule = typeof import("./mathCompletionList");
let listModule: Promise<ListModule> | null = null;

export type MathKind = "inline" | "display";

/** The math the cursor is in, or null. `display` math may span lines; `inline` math may not. */
export function mathContextAt(state: EditorState, pos: number): MathKind | null {
  const tree = syntaxTree(state);
  for (let n: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(pos, -1); n; n = n.parent) {
    if (n.name === "InlineMath" || n.name === "BlockMath") {
      const marks = n.getChildren(n.name === "InlineMath" ? "InlineMathMark" : "BlockMathMark");
      const open = marks[0];
      const close = marks.length > 1 ? marks[marks.length - 1] : null;
      // Inside the delimiters, not on or past them.
      if (open && pos < open.to) return null;
      if (close && pos > close.from) return null;
      if (n.name === "BlockMath") return "display";
      return open && open.to - open.from === 2 ? "display" : "inline";
    }
    if (n.name === "FencedCode") {
      const info = n.getChild("CodeInfo");
      if (!info || state.sliceDoc(info.from, info.to).trim().toLowerCase() !== "math") return null;
      const line = state.doc.lineAt(pos);
      // Not on the fence lines themselves.
      if (line.from <= n.from || (n.getChildren("CodeMark").length > 1 && line.to >= n.to)) return null;
      return "display";
    }
    if (n.name === "InlineCode" || n.name === "CodeBlock" || n.name === "HTMLBlock" || n.name === "CommentBlock") return null;
  }
  return unclosedInline(state, pos) ? "inline" : null;
}

/** A formula being typed: an opening `$` on the cursor's line, before it, with no closing one yet. */
function unclosedInline(state: EditorState, pos: number): boolean {
  const line = state.doc.lineAt(pos);
  const before = line.text.slice(0, pos - line.from);
  let open = -1;
  for (let i = 0; i < before.length; i++) {
    const c = before[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === "`") {
      // Skip a code span (its dollars are literal); an unclosed one swallows the rest.
      let n = 0;
      while (before[i + n] === "`") n++;
      const close = before.indexOf("`".repeat(n), i + n);
      if (close < 0) return false;
      i = close + n - 1;
      continue;
    }
    if (c !== "$") continue;
    if (open < 0) {
      if (before[i + 1] === "$") {
        i++;
        continue; // `$$` inside a paragraph: the tree knows when it is closed
      }
      if (i + 1 < before.length && /\s/.test(before[i + 1])) continue;
      open = i;
    } else if (!/\s/.test(before[i - 1])) {
      open = -1; // closed
    }
  }
  return open >= 0;
}

// ------------------------------------------------------------ hooks set by the app

export type Typeset = (tex: string, display: boolean) => Promise<{ svg: string } | { error: string }>;

/** What the app gives the list: its MathJax (lazily loaded, `render/math.ts`) and the help panel. */
export const mathCompletionHooks: { typeset: Typeset | null; openHelp: ((query: string) => void) | null } = { typeset: null, openHelp: null };

export function setMathCompletionHooks(hooks: { typeset?: Typeset; openHelp?: (query: string) => void }): void {
  if (hooks.typeset) mathCompletionHooks.typeset = hooks.typeset;
  if (hooks.openHelp) mathCompletionHooks.openHelp = hooks.openHelp;
}

/** Most rows the list shows; the help row comes after them. */
export const MAX_OPTIONS = 59;

export const HELP_LABEL = "Math help";

/** The completion source: inside math, after `\` and a letter (or on Ctrl+Space). */
export function mathCompletionSource(ctx: CompletionContext): Promise<CompletionResult | null> | null {
  const kind = mathContextAt(ctx.state, ctx.pos);
  if (!kind) return null;
  const word = ctx.matchBefore(/\\[A-Za-z]*$/);
  // Typing opens the list after `\` and a letter; Ctrl+Space opens it anywhere inside math.
  if ((!word || word.text.length < 2) && !ctx.explicit) return null;
  const from = word ? word.from : ctx.pos;
  const typed = word ? word.text.slice(1) : "";
  listModule ??= import("./mathCompletionList");
  return listModule.then((m) => m.mathCompletions(kind, from, ctx.pos, typed));
}
