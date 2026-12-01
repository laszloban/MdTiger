// Formatting commands (FR-EDIT-07, FR-EDIT-11). Each one is a pure function
// `(state) => TransactionSpec | null`: null means "nothing to do". Every
// command is one transaction with its own undo step, and applying it again
// restores the text (a toggle).
//
// Line-based commands (headings, lists, quote, task) leave lines inside code
// blocks and front matter alone. Inline commands (bold, italic, ...) apply to
// every selection range.

import { isolateHistory } from "@codemirror/commands";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorSelection, type ChangeSet, type EditorState, type Line, type SelectionRange, type TransactionSpec } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
import type { TaskMemory } from "../render/tasks";
import { insertBlock } from "./tables";

export type FormatCommand = (state: EditorState) => TransactionSpec | null;

interface Edit {
  from: number;
  to: number;
  insert: string;
}

const blank = (s: string) => /^[ \t]*$/.test(s);

function tree(state: EditorState) {
  return ensureSyntaxTree(state, state.doc.length, 1000) ?? syntaxTree(state);
}

function base(extra: Partial<TransactionSpec>): TransactionSpec {
  return { userEvent: "input.format", annotations: isolateHistory.of("full"), scrollIntoView: true, ...extra };
}

// ------------------------------------------------------------------ code context (S07-11)

/** Where a selection sits relative to code, decided from the syntax tree:
 *  - "block": both ends inside the same fenced or indented code block;
 *  - "inline": both ends strictly inside the same inline code span;
 *  - "partial": an end inside code and the other outside, or in a different code;
 *  - "none": neither end in code (a code block wholly inside the range does not count). */
export type CodeContext = "none" | "block" | "inline" | "partial";

function codeNodeAt(t: ReturnType<typeof tree>, pos: number): SyntaxNode | null {
  for (const side of [-1, 1] as const) {
    for (let n: SyntaxNode | null = t.resolveInner(pos, side); n; n = n.parent) if (n.name === "FencedCode" || n.name === "CodeBlock") return n;
  }
  // An inline span counts only strictly inside: a cursor right after the closing backtick is outside.
  for (let n: SyntaxNode | null = t.resolveInner(pos, 0); n; n = n.parent) if (n.name === "InlineCode") return n;
  return null;
}

function parsedTree(state: EditorState, upTo: number) {
  return ensureSyntaxTree(state, Math.min(state.doc.length, upTo + 1), 20) ?? syntaxTree(state);
}

export function codeContext(state: EditorState, r: SelectionRange = state.selection.main): CodeContext {
  const t = parsedTree(state, r.to);
  // A range that ends at a line start does not include that line (as for line commands).
  const end = r.to > r.from && r.to === state.doc.lineAt(r.to).from ? r.to - 1 : r.to;
  const a = codeNodeAt(t, r.from);
  const b = end === r.from ? a : codeNodeAt(t, end);
  if (!a && !b) return "none";
  if (a && b && a.from === b.from && a.to === b.to && a.name === b.name) return a.name === "InlineCode" ? "inline" : "block";
  return "partial";
}

export const IN_CODE = "Not available inside code";

/** For the main selection: a function that tells why a command is unavailable
 *  (null: available). Inside code only the matching code toggle stays: *Code
 *  block* in a block, *Inline code* in a span; a selection that only partly
 *  overlaps code gets *Code block* when its cursor end is in a fenced block
 *  (it removes the fences), else nothing. */
export function codeBlocker(state: EditorState): (commandId: string) => string | null {
  const ctx = codeContext(state);
  if (ctx === "none") return () => null;
  const head = state.selection.main.head;
  const headNode = ctx === "partial" ? codeNodeAt(parsedTree(state, head), head) : null;
  const headInFence = headNode?.name === "FencedCode";
  return (id) => {
    if (ctx === "block" && id === "format.codeBlock") return null;
    if (ctx === "inline" && id === "format.code") return null;
    if (headInFence && id === "format.codeBlock") return null;
    return IN_CODE;
  };
}

// ------------------------------------------------------------------ inline

/** The result for one selection range: its edits and its selection afterwards
 *  (positions in the document with only this range's edits applied). */
interface Piece {
  edits: Edit[];
  sel: [number, number];
}

/** A piece that knows whether it removed markup (`unwrap`) or added it. */
interface Seg extends Piece {
  unwrap: boolean;
}

/** Ranges in code are left alone (S07-11), except inline-code ranges when `allowInline`. */
function perRange(state: EditorState, fn: (r: SelectionRange) => Piece | null, allowInline = false): TransactionSpec | null {
  const pieces = state.selection.ranges.map((r) => {
    const ctx = codeContext(state, r);
    return ctx === "none" || (allowInline && ctx === "inline") ? fn(r) : null;
  });
  if (pieces.every((p) => !p)) return null;
  const edits: Edit[] = [];
  const ranges: SelectionRange[] = [];
  let delta = 0;
  state.selection.ranges.forEach((r, i) => {
    const p = pieces[i];
    if (!p) {
      ranges.push(EditorSelection.range(r.anchor + delta, r.head + delta));
      return;
    }
    edits.push(...p.edits);
    ranges.push(EditorSelection.range(p.sel[0] + delta, p.sel[1] + delta));
    for (const e of p.edits) delta += e.insert.length - (e.to - e.from);
  });
  return base({ changes: edits, selection: EditorSelection.create(ranges, state.selection.mainIndex) });
}

const isWordChar = (ch: string) => /[\p{L}\p{N}]/u.test(ch);

/** The word around `pos` (letters and digits), or an empty range. */
function wordAt(state: EditorState, pos: number): [number, number] {
  const line = state.doc.lineAt(pos);
  let a = pos;
  let b = pos;
  while (a > line.from && isWordChar(state.sliceDoc(a - 1, a))) a--;
  while (b < line.to && isWordChar(state.sliceDoc(b, b + 1))) b++;
  return [a, b];
}

function runBefore(state: EditorState, pos: number, ch: string): number {
  let n = 0;
  while (pos - n > 0 && state.sliceDoc(pos - n - 1, pos - n) === ch) n++;
  return n;
}
function runAfter(state: EditorState, pos: number, ch: string): number {
  let n = 0;
  while (pos + n < state.doc.length && state.sliceDoc(pos + n, pos + n + 1) === ch) n++;
  return n;
}

/** What an emphasis-like marker looks like: bold `**`/`__`, italic `*`/`_`,
 *  strikethrough `~~`. `odd`: a run of this length counts as the marker only
 *  when odd (so `**x**` is not italic but `***x***` is). */
interface Marker {
  chars: string[];
  n: number;
  odd: boolean;
}
export const BOLD: Marker = { chars: ["*", "_"], n: 2, odd: false };
export const ITALIC: Marker = { chars: ["*", "_"], n: 1, odd: true };
export const STRIKE: Marker = { chars: ["~"], n: 2, odd: false };

function runCounts(a: number, b: number, m: Marker): boolean {
  const k = Math.min(a, b);
  return m.odd ? k % 2 === 1 : k >= m.n;
}

/** Finds the marker around or just inside [from, to]; returns the edits that remove it. */
function findWrap(state: EditorState, from: number, to: number, m: Marker): { edits: Edit[]; shift: number; shrink: number } | null {
  const text = state.sliceDoc(from, to);
  for (const c of m.chars) {
    // Just inside the selection: `**word**` selected.
    if (text.length > 0) {
      let l = 0;
      while (l < text.length && text[l] === c) l++;
      if (l < text.length) {
        let r = 0;
        while (r < text.length && text[text.length - 1 - r] === c) r++;
        if (runCounts(l, r, m)) {
          return {
            edits: [
              { from, to: from + m.n, insert: "" },
              { from: to - m.n, to, insert: "" },
            ],
            shift: 0,
            shrink: 2 * m.n,
          };
        }
      }
    }
    // Just outside: the markers sit around the selection.
    if (runCounts(runBefore(state, from, c), runAfter(state, to, c), m)) {
      return {
        edits: [
          { from: from - m.n, to: from, insert: "" },
          { from: to, to: to + m.n, insert: "" },
        ],
        shift: -m.n,
        shrink: 0,
      };
    }
  }
  return null;
}

// ---- a selection over several blocks (S07-10)

const PREFIX = /^((?: {0,3}>[ \t]?)*)([ \t]*)((?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?|#{1,6}[ \t]+)?/;
const RULE_LINE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$|^ {0,3}=+[ \t]*$/;
const BARE_MARKER = /^(?:[-*+]|\d{1,9}[.)])$/;

/** Lines that inline markup must not touch: code, front matter, comments, tables, HTML. */
function inlineSkipped(state: EditorState, pos: number): boolean {
  for (let n: SyntaxNode | null = tree(state).resolveInner(pos, 1); n; n = n.parent) {
    if (/^(?:FencedCode|CodeBlock|FrontMatter|CommentBlock|Table|HTMLBlock)$/.test(n.name)) return true;
  }
  return false;
}

/** The pieces of text that inline markup goes around when a selection spans
 *  several lines: one per paragraph (soft-wrapped lines stay together), list
 *  item, quote paragraph or heading, without the `- ` / `> ` / `1. ` / `# `
 *  prefix, without surrounding blanks, skipping blank lines and code. */
function blockSegments(state: EditorState, r: SelectionRange): [number, number][] {
  const { doc } = state;
  const out: [number, number][] = [];
  let group: { a: number; b: number; depth: number; heading: boolean } | null = null;
  const flush = () => {
    if (!group) return;
    const text = doc.sliceString(group.a, group.b);
    const lead = /^\s*/.exec(text)![0].length;
    const trail = /\s*$/.exec(text)![0].length;
    if (lead < text.length) out.push([group.a + lead, group.b - trail]);
    group = null;
  };
  for (let n = doc.lineAt(r.from).number; n <= doc.lineAt(r.to).number; n++) {
    const line = doc.line(n);
    const m = PREFIX.exec(line.text)!;
    const plen = m[0].length;
    const content = line.text.slice(plen);
    const rest = line.text.slice(m[1].length);
    const a = Math.max(r.from, line.from + plen);
    const b = Math.min(r.to, line.to);
    if (blank(content) || BARE_MARKER.test(content.trim()) || RULE_LINE.test(rest) || a >= b || inlineSkipped(state, line.from + plen)) {
      flush();
      continue;
    }
    const depth = (m[1].match(/>/g) ?? []).length;
    const heading = !!m[3] && m[3].startsWith("#");
    if (group && !m[3] && depth === group.depth && !group.heading) group.b = b;
    else {
      flush();
      group = { a, b, depth, heading };
    }
  }
  flush();
  return out;
}

/** Applies `one` to each block of a multi-line range: when every piece already
 *  carries the markup it is removed everywhere, else it is added to the pieces
 *  without it. Returns undefined for a single-line range (the caller's own
 *  path), null when there is nothing to format. */
function multiBlock(state: EditorState, r: SelectionRange, one: (from: number, to: number) => Seg, selection: "span" | "first"): Piece | null | undefined {
  if (state.doc.lineAt(r.from).number === state.doc.lineAt(r.to).number) return undefined;
  const segs = blockSegments(state, r);
  if (!segs.length) return null;
  const all = segs.map(([a, b]) => one(a, b));
  const removing = all.every((s) => s.unwrap);
  const chosen = all.filter((s) => s.unwrap === removing);
  const edits = chosen.flatMap((s) => s.edits);
  const before = chosen.slice(0, -1).flatMap((s) => s.edits).reduce((d, e) => d + e.insert.length - (e.to - e.from), 0);
  const first = chosen[0];
  const last = chosen[chosen.length - 1];
  let sel: [number, number];
  if (removing) sel = [first.sel[0], last.sel[1] + before];
  else if (selection === "first") sel = first.sel;
  else {
    // Added markup: the selection takes in the first opening and the last closing marker, so the
    // same command toggles it off again (every piece then has its markers inside the range).
    const cs = state.changes(edits);
    sel = [cs.mapPos(first.edits[0].from, -1), cs.mapPos(last.edits[last.edits.length - 1].to, 1)];
  }
  return { edits, sel };
}

/** One piece of text: take its marker off if it has it, else put it on. */
function markerSeg(state: EditorState, from: number, to: number, m: Marker, mark: string): Seg {
  const found = findWrap(state, from, to, m);
  if (found) return { edits: found.edits, sel: [from + found.shift, to + found.shift - found.shrink], unwrap: true };
  return {
    edits: [
      { from, to: from, insert: mark },
      { from: to, to, insert: mark },
    ],
    sel: [from + m.n, to + m.n],
    unwrap: false,
  };
}

function toggleMarker(state: EditorState, m: Marker): TransactionSpec | null {
  const mark = m.chars[0].repeat(m.n);
  return perRange(state, (r) => {
    const multi = multiBlock(state, r, (a, b) => markerSeg(state, a, b, m, mark), "span");
    if (multi !== undefined) return multi;
    let { from, to } = r;
    // Wrapping leading or trailing blanks breaks the markup: leave them outside.
    if (from !== to) {
      const text = state.sliceDoc(from, to);
      const lead = /^\s*/.exec(text)![0].length;
      const trail = /\s*$/.exec(text)![0].length;
      if (lead === text.length) to = from;
      else {
        from += lead;
        to -= trail;
      }
    }
    if (from === to) {
      const found = findWrap(state, from, to, m);
      if (found) return { edits: found.edits, sel: [from + found.shift, from + found.shift] };
      const [wa, wb] = wordAt(state, from);
      if (wa < wb) {
        const wf = findWrap(state, wa, wb, m);
        if (wf) return { edits: wf.edits, sel: [from - m.n, from - m.n] };
      }
      return { edits: [{ from, to, insert: mark + mark }], sel: [from + m.n, from + m.n] };
    }
    return markerSeg(state, from, to, m, mark);
  });
}

export const toggleBold: FormatCommand = (s) => toggleMarker(s, BOLD);
export const toggleItalic: FormatCommand = (s) => toggleMarker(s, ITALIC);
export const toggleStrike: FormatCommand = (s) => toggleMarker(s, STRIKE);

/** Inline code: a fence one backtick longer than the longest run inside. */
export const toggleInlineCode: FormatCommand = (state) =>
  perRange(
    state,
    (r) => {
      const multi = multiBlock(state, r, (a, b) => codeSeg(state, a, b), "span");
      return multi !== undefined ? multi : codeSeg(state, r.from, r.to);
    },
    true,
  );

/** Inline code for one piece of text (or a cursor). */
function codeSeg(state: EditorState, from: number, to: number): Seg {
  {
    const text = state.sliceDoc(from, to);
    const padOf = (inner: string) => (inner.length >= 2 && inner.startsWith(" ") && inner.endsWith(" ") && /^`|`$/.test(inner.trim()) ? 1 : 0);
    // Strictly inside a code span (found by the syntax tree): the span's own fences come off.
    for (let n: SyntaxNode | null = tree(state).resolveInner(from, 0); n; n = n.parent) {
      if (n.name !== "InlineCode") continue;
      const marks = n.getChildren("CodeMark");
      if (marks.length >= 2 && to < n.to) {
        const open = marks[0];
        const close = marks[marks.length - 1];
        const p = padOf(state.sliceDoc(open.to, close.from));
        const edits = [
          { from: open.from, to: open.to + p, insert: "" },
          { from: close.from - p, to: close.to, insert: "" },
        ];
        const cs = state.changes(edits);
        return { edits, sel: [cs.mapPos(from, 1), cs.mapPos(to, -1)], unwrap: true };
      }
      break;
    }
    const unwrap = (a: number, b: number, n: number, offset: number): Seg => {
      // The fence runs [a, a + n) and [b - n, b); the content between may be padded by one blank.
      const p = padOf(state.sliceDoc(a + n, b - n));
      return {
        edits: [
          { from: a, to: a + n + p, insert: "" },
          { from: b - n - p, to: b, insert: "" },
        ],
        sel: from === to ? [from + offset, from + offset] : [a, b - 2 * n - 2 * p],
        unwrap: true,
      };
    };
    if (from !== to) {
      let l = 0;
      while (l < text.length && text[l] === "`") l++;
      let rr = 0;
      while (rr < text.length && text[text.length - 1 - rr] === "`") rr++;
      if (l > 0 && l === rr && text.length > 2 * l) return unwrap(from, to, l, 0);
    }
    const lb = runBefore(state, from, "`");
    const ra = runAfter(state, to, "`");
    if (lb > 0 && lb === ra) return unwrap(from - lb, to + ra, lb, -lb);
    // A padded fence: `` `a `` selected as `a (a blank on each side, fences beyond).
    if (from !== to && state.sliceDoc(from - 1, from) === " " && state.sliceDoc(to, to + 1) === " " && /^`|`$/.test(text)) {
      const lp = runBefore(state, from - 1, "`");
      if (lp > 0 && lp === runAfter(state, to + 1, "`")) return unwrap(from - 1 - lp, to + 1 + lp, lp, -lp);
    }
    if (from === to) {
      const [wa, wb] = wordAt(state, from);
      if (wa < wb) {
        const l2 = runBefore(state, wa, "`");
        if (l2 > 0 && l2 === runAfter(state, wb, "`")) return unwrap(wa - l2, wb + l2, l2, -l2);
      }
    }
    let longest = 0;
    for (const m of text.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
    const fence = "`".repeat(longest + 1);
    const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
    return {
      edits: [{ from, to, insert: fence + pad + text + pad + fence }],
      sel: from === to ? [from + fence.length, from + fence.length] : [from + fence.length + pad.length, from + fence.length + pad.length + text.length],
      unwrap: false,
    };
  }
}

// ------------------------------------------------------------------ links

const URL_LIKE = /^(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:)\S+$/i;

function enclosingLink(state: EditorState, from: number, to: number): SyntaxNode | null {
  let n: SyntaxNode | null = tree(state).resolveInner(from, 1);
  while (n && !(n.name === "Link" && n.from <= from && n.to >= to)) n = n.parent;
  return n;
}

/** `[selection](url)` with `url` selected; a selected URL becomes `[](url)`
 *  with the cursor in the brackets; inside a link, the link is removed. */
export const insertLink: FormatCommand = (state) =>
  perRange(state, (r) => {
    const multi = multiBlock(state, r, (a, b) => linkSeg(state, a, b), "first");
    return multi !== undefined ? multi : linkSeg(state, r.from, r.to);
  });

function linkSeg(state: EditorState, from: number, to: number): Seg {
  const link = enclosingLink(state, from, to);
  if (link) {
    const marks = link.getChildren("LinkMark");
    const label = marks.length >= 2 ? state.sliceDoc(marks[0].to, marks[1].from) : "";
    const urlNode = link.getChild("URL");
    const plain = label || (urlNode ? state.sliceDoc(urlNode.from, urlNode.to) : "");
    return { edits: [{ from: link.from, to: link.to, insert: plain }], sel: [link.from, link.from + plain.length], unwrap: true };
  }
  const text = state.sliceDoc(from, to);
  if (text && URL_LIKE.test(text)) {
    return { edits: [{ from, to, insert: `[](${text})` }], sel: [from + 1, from + 1], unwrap: false };
  }
  const start = from + 1 + text.length + 2;
  return { edits: [{ from, to, insert: `[${text}](url)` }], sel: [start, start + 3], unwrap: false };
}

// ------------------------------------------------------------------ code block

/** Wraps the selected lines in a fence (cursor after the opening fence, to
 *  type a language), or removes the fence when the cursor is inside a block. */
export const toggleCodeBlock: FormatCommand = (state) => {
  const { doc } = state;
  const main = state.selection.main;
  let n: SyntaxNode | null = tree(state).resolveInner(main.head, -1);
  while (n && n.name !== "FencedCode") n = n.parent;
  if (n) {
    const marks = n.getChildren("CodeMark");
    const open = doc.lineAt(n.from);
    const edits: Edit[] = [];
    const lastLine = doc.lineAt(n.to);
    const hasClose = marks.length >= 2 && lastLine.number !== open.number;
    // Remove the opening line (with its line break) and the closing fence line.
    edits.push({ from: open.from, to: Math.min(doc.length, open.to + 1), insert: "" });
    if (hasClose) edits.push({ from: lastLine.from > open.to + 1 ? lastLine.from - 1 : lastLine.from, to: lastLine.to, insert: "" });
    return base({ changes: edits });
  }
  // An indented code block turns back into text by losing its indent.
  let ib: SyntaxNode | null = null;
  for (const side of [-1, 1] as const) {
    for (let q: SyntaxNode | null = tree(state).resolveInner(main.head, side); q && !ib; q = q.parent) if (q.name === "CodeBlock") ib = q;
  }
  if (ib) {
    const edits: Edit[] = [];
    for (let k = doc.lineAt(ib.from).number; k <= doc.lineAt(ib.to).number; k++) {
      const line = doc.line(k);
      const m = /^(?: {1,4}|\t)/.exec(line.text);
      if (m) edits.push({ from: line.from, to: line.from + m[0].length, insert: "" });
    }
    return edits.length ? base({ changes: edits }) : null;
  }
  const first = doc.lineAt(main.from);
  const lastPos = main.to > main.from && main.to === doc.lineAt(main.to).from ? main.to - 1 : main.to;
  const last = doc.lineAt(Math.max(main.from, lastPos));
  // Protected lines (front matter, other blocks) are not wrapped.
  let p: SyntaxNode | null = tree(state).resolveInner(first.from, 1);
  while (p) {
    if (p.name === "FrontMatter" || p.name === "CodeBlock") return null;
    p = p.parent;
  }
  const body = doc.sliceString(first.from, last.to);
  let longest = 0;
  for (const m of body.matchAll(/^[ \t]*(`{3,})/gm)) longest = Math.max(longest, m[1].length);
  const fence = "`".repeat(Math.max(3, longest + 1));
  const nl = state.lineBreak;
  const insert = fence + nl + body + nl + fence;
  return base({
    changes: { from: first.from, to: last.to, insert },
    selection: EditorSelection.cursor(first.from + fence.length),
  });
};

// ------------------------------------------------------------------ line-based

function isProtected(state: EditorState, line: Line): boolean {
  let n: SyntaxNode | null = tree(state).resolveInner(line.from, 1);
  while (n) {
    if (n.name === "FencedCode" || n.name === "CodeBlock" || n.name === "FrontMatter" || n.name === "CommentBlock") return true;
    n = n.parent;
  }
  return false;
}

/** The lines the selection touches (a range that ends at a line start does not
 *  include that line), without protected ones. */
function selectedLines(state: EditorState): Line[] {
  const seen = new Set<number>();
  const out: Line[] = [];
  for (const r of state.selection.ranges) {
    const end = r.to > r.from && r.to === state.doc.lineAt(r.to).from ? r.to - 1 : r.to;
    for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(end).number; n++) {
      if (seen.has(n)) continue;
      seen.add(n);
      const line = state.doc.line(n);
      if (!isProtected(state, line)) out.push(line);
    }
  }
  return out;
}

/** The selection after line edits: each end follows the text it was in front of. */
function mappedSelection(state: EditorState, cs: ChangeSet): EditorSelection {
  return EditorSelection.create(
    state.selection.ranges.map((r) => {
      // A cursor ends up after a marker inserted at its position; a selection keeps it inside.
      const a = cs.mapPos(r.from, r.empty ? 1 : -1);
      const b = r.empty ? a : Math.max(a, cs.mapPos(r.to, -1));
      return r.anchor <= r.head ? EditorSelection.range(a, b) : EditorSelection.range(b, a);
    }),
    state.selection.mainIndex,
  );
}

/** Replaces whole lines through `fn` (null keeps a line). */
function mapLines(state: EditorState, lines: Line[], fn: (line: Line, index: number) => string | null): TransactionSpec | null {
  const edits: Edit[] = [];
  lines.forEach((line, i) => {
    const t = fn(line, i);
    if (t === null || t === line.text) return;
    // Only the front of a line changes: keep the text after it untouched, so a cursor inside the line stays put.
    let keep = 0;
    while (keep < t.length && keep < line.text.length && t[t.length - 1 - keep] === line.text[line.text.length - 1 - keep]) keep++;
    edits.push({ from: line.from, to: line.to - keep, insert: t.slice(0, t.length - keep) });
  });
  if (!edits.length) return null;
  const cs = state.changes(edits);
  return base({ changes: cs, selection: mappedSelection(state, cs) });
}

/** Lines without content are skipped when several lines are selected. */
function contentLines(lines: Line[]): Line[] {
  const some = lines.filter((l) => !blank(l.text));
  return lines.length > 1 && some.length ? some : lines;
}

const HEADING = /^ {0,3}(#{1,6})(?=[ \t]|$)[ \t]*/;

export function setHeading(level: number): FormatCommand {
  return (state) => {
    const lines = contentLines(selectedLines(state));
    if (!lines.length) return null;
    const level0 = (l: Line) => HEADING.exec(l.text)?.[1].length ?? 0;
    const remove = level > 0 && lines.every((l) => level0(l) === level);
    return mapLines(state, lines, (line) => {
      const rest = line.text.replace(HEADING, "");
      return remove || level === 0 ? rest : "#".repeat(level) + " " + rest;
    });
  };
}

const LIST = /^([ \t]*)((?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$))(\[[ xX]\](?:[ \t]+|$))?/;

type ListKind = "bullet" | "numbered" | "task" | "none";
function listKindOf(text: string): ListKind {
  const m = LIST.exec(text);
  if (!m) return "none";
  if (m[3]) return "task";
  return /^\d/.test(m[2]) ? "numbered" : "bullet";
}

/** Toggles a list type on the selected lines (Ctrl+Shift+8, 7, 9). */
export function toggleList(kind: Exclude<ListKind, "none">): FormatCommand {
  return (state) => {
    const lines = contentLines(selectedLines(state));
    if (!lines.length) return null;
    const remove = lines.filter((l) => !blank(l.text)).every((l) => listKindOf(l.text) === kind) && lines.some((l) => !blank(l.text));
    const counters = new Map<number, number>();
    return mapLines(state, lines, (line) => {
      if (blank(line.text) && lines.length > 1) return null;
      const m = LIST.exec(line.text);
      const indent = m ? m[1] : /^[ \t]*/.exec(line.text)![0];
      const content = m ? line.text.slice(m[0].length) : line.text.slice(indent.length);
      if (remove) return indent + content;
      if (kind === "bullet") return listKindOf(line.text) === "bullet" ? null : `${indent}- ${content}`;
      if (kind === "task") return `${indent}- ${m?.[3] ?? "[ ] "}${content}`;
      // Numbered: counts per indent level, restarting below a shallower line.
      const w = indent.length;
      for (const k of [...counters.keys()]) if (k > w) counters.delete(k);
      const num = (counters.get(w) ?? 0) + 1;
      counters.set(w, num);
      return `${indent}${num}. ${content}`;
    });
  };
}

const QUOTE = /^ {0,3}> ?/;

/** Toggles `> ` on the selected lines. */
export const toggleQuote: FormatCommand = (state) => {
  const lines = selectedLines(state);
  if (!lines.length) return null;
  const remove = lines.every((l) => QUOTE.test(l.text));
  return mapLines(state, lines, (line) => {
    if (remove) return line.text.replace(QUOTE, "");
    // A blank line inside a multi-line quote keeps the quote going with a bare `>`.
    if (blank(line.text)) return lines.length > 1 ? ">" : "> ";
    return "> " + line.text;
  });
};

/** Ctrl+Enter (FR-EDIT-11): ticks or unticks task lines, turns plain list items
 *  into tasks, ignores other lines. With several lines: if any task is unticked,
 *  all get ticked, else all get unticked. `memory` brings back an `X` that was
 *  unticked. */
export function toggleTask(state: EditorState, memory?: TaskMemory): TransactionSpec | null {
  const lines = selectedLines(state).filter((l) => LIST.test(l.text));
  if (!lines.length) return null;
  const tick = lines.length === 1 ? null : lines.some((l) => /^\s*\S+\s+\[ \]/.test(l.text));
  const edits: Edit[] = [];
  for (const line of lines) {
    const m = LIST.exec(line.text)!;
    if (!m[3]) {
      edits.push({ from: line.from + m[0].length, to: line.from + m[0].length, insert: "[ ] " });
      continue;
    }
    const at = line.from + m[1].length + m[2].length; // the `[`
    const cur = state.sliceDoc(at + 1, at + 2);
    const ticked = cur !== " ";
    if (tick === true && ticked) continue;
    if (tick === false && !ticked) continue;
    if (ticked) {
      memory?.remember(at, cur);
      edits.push({ from: at + 1, to: at + 2, insert: " " });
    } else {
      edits.push({ from: at + 1, to: at + 2, insert: memory?.recall(at) ?? "x" });
    }
  }
  if (!edits.length) return null;
  const cs = state.changes(edits);
  return base({ changes: cs, selection: mappedSelection(state, cs) });
}

/** A horizontal rule as its own paragraph. */
export const insertRule: FormatCommand = (state) => insertBlock(state, "---", 3);

// ------------------------------------------------------------------ state of the cursor

export interface FormatState {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  /** Inside a fenced or indented code block. */
  codeBlock: boolean;
  link: boolean;
  /** 0 = not a heading */
  heading: number;
  list: "bullet" | "numbered" | "task" | null;
  quote: boolean;
}

/** What formatting surrounds the main cursor (for the pressed look of the buttons). */
export function formatStateAt(state: EditorState): FormatState {
  const out: FormatState = { bold: false, italic: false, strike: false, code: false, codeBlock: false, link: false, heading: 0, list: null, quote: false };
  const pos = state.selection.main.head;
  let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, -1);
  let inList = false;
  for (; n; n = n.parent) {
    switch (n.name) {
      case "StrongEmphasis":
        out.bold = true;
        break;
      case "Emphasis":
        out.italic = true;
        break;
      case "Strikethrough":
        out.strike = true;
        break;
      case "InlineCode":
        out.code = true;
        break;
      case "FencedCode":
      case "CodeBlock":
        out.codeBlock = true;
        break;
      case "Link":
        out.link = true;
        break;
      case "Blockquote":
        out.quote = true;
        break;
      case "ListItem":
        if (!inList) {
          inList = true;
          const parent = n.parent?.name;
          out.list = n.getChild("Task") ? "task" : parent === "OrderedList" ? "numbered" : "bullet";
        }
        break;
      default: {
        const h = /^(?:ATXHeading|SetextHeading)([1-6])$/.exec(n.name);
        if (h && !out.heading) out.heading = Number(h[1]);
      }
    }
  }
  return out;
}
